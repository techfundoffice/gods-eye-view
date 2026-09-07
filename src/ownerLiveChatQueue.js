/**
 * Server-side queue for finalized Cloudy bubbles destined for the owner's
 * verified YouTube live chat.
 *
 * The queue deliberately owns pacing and chunking. The poster owns OAuth and
 * the YouTube Data API call; this module never handles credentials.
 */

import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_RATE_MS = 10_000;
const MAX_CHUNK = 200;
const OFF_VALUES = new Set(['0', 'false', 'off']);

export function ownerLiveChatPostingEnabled(env = process.env) {
  return !OFF_VALUES.has(String(env?.GEV_OWNER_CHAT_POST ?? 'on').trim().toLowerCase());
}

export function chunkOwnerLiveChatText(value, max = MAX_CHUNK) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const size = Math.max(1, Math.min(MAX_CHUNK, Number(max) || MAX_CHUNK));
  const chunks = [];
  for (let offset = 0; offset < text.length; offset += size) chunks.push(text.slice(offset, offset + size));
  return chunks;
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

function readJson(req, maxBytes = 8_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Request is too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('Request must be JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function bounded(value, max = 160) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function isQuotaError(error, result) {
  const status = Number(error?.status || error?.code || result?.status);
  return status === 403 || status === 429 || /quota|rate.?limit|forbidden/i.test(String(error?.message || result?.reason || ''));
}

export function createOwnerLiveChatQueue({
  poster = null,
  getBinding = () => ({}),
  now = Date.now,
  rateMs = DEFAULT_RATE_MS,
  enabled = ownerLiveChatPostingEnabled(),
  filePath = '',
} = {}) {
  const pacing = Math.max(1_000, Number(rateMs) || DEFAULT_RATE_MS);
  let currentPoster = poster;
  let bindingProvider = getBinding;
  let rows = [];
  let timer = null;
  let posting = false;
  let lastPostAt = 0;
  let lastError = '';
  let lastPostedAt = 0;
  let status = enabled ? 'ready' : 'off';
  let sequence = 0;
  let delivered = new Set();
  let discarded = 0;

  if (filePath) {
    try {
      const stored = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const storedRows = Array.isArray(stored?.rows) ? stored.rows.filter((row) => row?.id && row?.text) : [];
      rows = storedRows.filter((row) => row?.videoId);
      discarded = Math.max(0, Number(stored?.discarded) || 0) + (storedRows.length - rows.length);
      delivered = new Set(Array.isArray(stored?.delivered) ? stored.delivered.slice(-2_000) : []);
      lastError = bounded(stored?.lastError, 240);
      lastPostedAt = Math.max(0, Number(stored?.lastPostedAt) || 0);
    } catch {
      // First run or unreadable state starts with an empty queue.
    }
  }

  function persist() {
    if (!filePath) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporary = `${filePath}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify({
      version: 2,
      rows,
      delivered: [...delivered].slice(-2_000),
      discarded,
      lastError,
      lastPostedAt,
    }, null, 2)}\n`, { mode: 0o600 });
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, filePath);
  }

  if (discarded > 0) persist();

  function binding() {
    try { return bindingProvider?.() || {}; } catch { return {}; }
  }

  function liveBinding() {
    const current = binding();
    const liveChatId = bounded(current.liveChatId, 100);
    return {
      videoId: bounded(current.videoId, 100),
      generation: Number(current.generation) || 0,
      commandsEnabled: current.commandsEnabled === true,
      liveChatId: liveChatId === 'innertube' ? '' : liveChatId,
    };
  }

  function snapshot() {
    return {
      status,
      enabled: Boolean(enabled),
      queued: rows.length,
      discarded,
      lastError,
      lastPostedAt,
      liveChatId: liveBinding().liveChatId,
    };
  }

  function clearTimer() {
    if (timer != null) clearTimeout(timer);
    timer = null;
  }

  function schedule(delay = 0) {
    if (timer != null || !rows.length || !enabled) return;
    timer = setTimeout(() => {
      timer = null;
      void pump();
    }, Math.max(0, Number(delay) || 0));
  }

  async function pump() {
    if (posting || !rows.length) return snapshot();
    if (!enabled) {
      status = 'off';
      clearTimer();
      return snapshot();
    }
    const target = liveBinding();
    if (!target.commandsEnabled || !target.videoId || !target.liveChatId) {
      status = 'no-live';
      schedule(pacing);
      return snapshot();
    }
    if (typeof currentPoster?.post !== 'function') {
      status = 'error';
      lastError = 'YouTube write path is not configured';
      schedule(pacing);
      return snapshot();
    }

    posting = true;
    status = 'posting';
    const row = rows[0];
    if (row.videoId !== target.videoId) {
      rows.shift();
      delivered.add(row.id);
      discarded += 1;
      lastError = 'Discarded a queued reply from an older broadcast';
      status = 'stale';
      persist();
      posting = false;
      if (rows.length) schedule(0);
      return snapshot();
    }
    try {
      const result = await currentPoster.post({
        commandId: `${row.id}-${row.index}`,
        videoId: target.videoId,
        liveChatId: target.liveChatId,
        text: row.text,
        expectedVideoId: target.videoId,
      });
      if (!result?.ok) {
        status = isQuotaError(null, result) ? 'quota' : 'error';
        lastError = bounded(result?.reason || result?.status || 'YouTube write failed', 240);
        if (status !== 'quota') {
          rows.shift();
          delivered.add(row.id);
          lastError = `Delivery uncertain; not retried: ${lastError}`;
        }
      } else {
        rows.shift();
        if (!rows.some((candidate) => candidate.id === row.id)) delivered.add(row.id);
        lastPostAt = now();
        lastPostedAt = lastPostAt;
        lastError = '';
        status = 'posted';
      }
    } catch (error) {
      status = isQuotaError(error) ? 'quota' : 'error';
      lastError = bounded(error?.message || 'YouTube write failed', 240);
      if (status !== 'quota') {
        rows.shift();
        delivered.add(row.id);
        lastError = `Delivery uncertain; not retried: ${lastError}`;
      }
    } finally {
      persist();
      posting = false;
      if (rows.length) schedule(Math.max(0, lastPostAt + pacing - now()));
    }
    return snapshot();
  }

  function enqueue({ text, source = 'cloudy', messageId = '' } = {}) {
    if (!enabled) {
      status = 'off';
      return { ok: false, status, queued: rows.length };
    }
    const chunks = chunkOwnerLiveChatText(text);
    if (!chunks.length) return { ok: false, status: 'invalid', queued: rows.length };
    const stableId = bounded(messageId, 80);
    if (stableId && (delivered.has(stableId) || rows.some((row) => row.id === stableId))) {
      return { ok: true, status: 'duplicate', queued: rows.length, id: stableId };
    }
    const id = stableId || `cloudy-${now()}-${sequence++}`;
    const target = liveBinding();
    if (!target.videoId) {
      status = 'no-live';
      return { ok: false, status, queued: rows.length };
    }
    chunks.forEach((chunk, index) => rows.push({
      id,
      index,
      text: chunk,
      source: bounded(source, 80),
      videoId: target.videoId,
    }));
    persist();
    status = target.commandsEnabled && target.videoId && target.liveChatId ? 'ready' : 'no-live';
    schedule(Math.max(0, lastPostAt + pacing - now()));
    return { ok: true, status, queued: rows.length, id };
  }

  function setPoster(next) {
    currentPoster = next || null;
    schedule(0);
    return snapshot();
  }

  function setBindingProvider(next) {
    bindingProvider = typeof next === 'function' ? next : () => ({});
    schedule(0);
    return snapshot();
  }

  async function handle(req, res) {
    const route = String(req.url || '').split('?')[0];
    if (req.method === 'GET' && (route === '/owner-live-chat' || route === '/owner-live-chat/status')) {
      sendJson(res, 200, { ok: true, ...snapshot() });
      return true;
    }
    if (route !== '/owner-live-chat') return false;
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: { kind: 'method', message: 'POST only' } });
      return true;
    }
    try {
      const body = await readJson(req);
      const result = enqueue({ text: body?.text, source: body?.source, messageId: body?.messageId });
      sendJson(res, result.ok ? 200 : 400, result);
    } catch (error) {
      sendJson(res, error?.status || 400, { ok: false, error: { kind: 'invalid', message: error?.message || 'Invalid JSON body' } });
    }
    return true;
  }

  return {
    enqueue,
    pump,
    snapshot,
    handle,
    setPoster,
    setBindingProvider,
    stop() { clearTimer(); },
  };
}
