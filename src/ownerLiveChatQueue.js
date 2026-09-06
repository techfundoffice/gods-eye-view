/**
 * GEV_OWNER_LIVECHAT_V1 — rate-limited owner posts to YouTube Live Chat.
 *
 * Every finalized Cloudy / public-command answer is queued, chunked to the
 * Data API 200-char cap, and inserted as the channel via the existing
 * `createYoutubeLiveChatPoster`. Restarts reuse persisted ids so the same
 * bubble is not double-posted.
 *
 * @module ownerLiveChatQueue
 */

export const OWNER_LIVECHAT_TAG = 'GEV_OWNER_LIVECHAT_V1';
export const OWNER_CHAT_MAX = 200;
export const OWNER_CHAT_GAP_MS = 10_000;
export const OWNER_CHAT_SENT_STORAGE_KEY = 'gev:owner-livechat:sent:v1';
export const OWNER_CHAT_FLAG_KEY = 'GEV_OWNER_CHAT_POST';
export const OWNER_CHAT_STATUSES = Object.freeze([
  'off',
  'ready',
  'posting',
  'posted',
  'quota',
  'no-live',
  'error',
]);

const INTERPRETING_CHROME = new Set([
  'interpreting request…',
  'interpreting request...',
  'interpreting…',
  'interpreting...',
]);

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function parseOwnerChatFlag(value) {
  if (value == null || value === '') return true;
  const raw = String(value).trim().toLowerCase();
  if (['0', 'false', 'off', 'no'].includes(raw)) return false;
  return true;
}

/**
 * Env default is ON. `localStorage.GEV_OWNER_CHAT_POST` can kill instantly.
 *
 * @param {{env?: Record<string, string|undefined>, storage?: {getItem?: Function}|null}} [options]
 * @returns {boolean}
 */
export function isOwnerChatPostEnabled({ env = typeof process !== 'undefined' ? process.env : {}, storage = null } = {}) {
  let stored = null;
  try {
    stored = storage?.getItem?.(OWNER_CHAT_FLAG_KEY);
  } catch {
    stored = null;
  }
  if (stored != null && stored !== '') return parseOwnerChatFlag(stored);
  return parseOwnerChatFlag(env?.[OWNER_CHAT_FLAG_KEY]);
}

/**
 * @param {unknown} text
 * @returns {string}
 */
export function sanitizeOwnerChatText(text) {
  return String(text || '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/**
 * Unfinished UI chrome — empty starters and a lone Interpreting line.
 *
 * @param {unknown} text
 * @returns {boolean}
 */
export function isOwnerChatChrome(text) {
  const cleaned = sanitizeOwnerChatText(text);
  if (!cleaned) return true;
  return INTERPRETING_CHROME.has(cleaned.toLowerCase());
}

/**
 * Split long bubbles so every insert is ≤200 chars, including `(1/3)` suffixes.
 * Full content is preserved across chunks.
 *
 * @param {unknown} text
 * @param {number} [max]
 * @returns {string[]}
 */
export function chunkOwnerChatText(text, max = OWNER_CHAT_MAX) {
  const cleaned = sanitizeOwnerChatText(text);
  const cap = Math.max(16, Number(max) || OWNER_CHAT_MAX);
  if (!cleaned) return [];
  if (cleaned.length <= cap) return [cleaned];

  let n = 2;
  while (n < 100) {
    const suffixLen = ` (${n}/${n})`.length;
    const bodyMax = cap - suffixLen;
    if (bodyMax < 8) break;
    const parts = [];
    for (let i = 0; i < cleaned.length; i += bodyMax) {
      parts.push(cleaned.slice(i, i + bodyMax));
    }
    if (parts.length === n) {
      return parts.map((body, index) => `${body} (${index + 1}/${n})`);
    }
    if (parts.length < n) {
      n = Math.max(2, parts.length);
      continue;
    }
    n = parts.length;
  }
  return [cleaned.slice(0, cap)];
}

/**
 * @param {string} baseId
 * @param {number} index
 * @param {number} total
 * @returns {string}
 */
export function ownerChatItemId(baseId, index, total) {
  const id = String(baseId || '').trim();
  if (!id) return '';
  return total > 1 ? `${id}:${index + 1}/${total}` : id;
}

/**
 * @param {unknown} text
 * @returns {string}
 */
export function ownerChatFingerprint(text) {
  return sanitizeOwnerChatText(text).replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Classify a poster/YouTube failure for the status chip.
 *
 * @param {object|null|undefined} error
 * @returns {'quota'|'no-live'|'error'}
 */
export function classifyOwnerChatError(error) {
  const kind = String(error?.kind || error?.status || '').toLowerCase();
  const code = Number(error?.code || error?.httpStatus || 0);
  const reason = String(error?.reason || error?.message || '').toLowerCase();
  const blob = `${kind} ${reason}`;
  if (kind === 'quota' || kind === 'rate-limit' || code === 403 && /quot|rate.?limit|exceeded/.test(blob)) {
    return 'quota';
  }
  if (
    kind === 'no-live'
    || kind === 'ended'
    || code === 404
    || /live.?chat|ended|disabled|not live|no active/.test(blob)
  ) {
    return 'no-live';
  }
  return 'error';
}

function bounded(value, max) {
  return String(value || '').trim().slice(0, max);
}

/**
 * @param {object} [options]
 * @param {{post: Function, forget?: Function}|null} [options.poster]
 * @param {() => boolean} [options.isEnabled]
 * @param {() => number} [options.now]
 * @param {{setTimeout: Function, clearTimeout?: Function}} [options.clock]
 * @param {number} [options.gapMs]
 * @param {{has: Function, add: Function}} [options.sent]
 * @param {(job: object, result: object) => void} [options.onPosted]
 * @returns {object}
 */
export function createOwnerLiveChatQueue({
  poster = null,
  isEnabled = () => isOwnerChatPostEnabled(),
  now = Date.now,
  clock = globalThis,
  gapMs = OWNER_CHAT_GAP_MS,
  sent = null,
  onPosted = null,
} = {}) {
  let youtubePoster = poster;
  let postedHandler = onPosted;
  const remembered = sent || new Set();
  const pending = [];
  const pendingIds = new Set();
  const fingerprints = new Set();
  const youtubeIds = new Set();
  const recentPosted = [];
  let binding = { videoId: '', liveChatId: '', generation: 0, commandsEnabled: false, status: '' };
  let status = 'ready';
  let reason = '';
  let busy = false;
  let timer = null;
  let lastInsertAt = 0;
  let ended = false;

  function enabled() {
    try {
      return isEnabled() !== false;
    } catch {
      return true;
    }
  }

  function setStatus(next, detail = '') {
    status = OWNER_CHAT_STATUSES.includes(next) ? next : 'error';
    reason = bounded(detail, 160);
  }

  function snapshot() {
    if (!enabled()) {
      return {
        tag: OWNER_LIVECHAT_TAG,
        status: 'off',
        reason: '',
        queued: pending.length,
        posted: recentPosted.slice(-8),
      };
    }
    return {
      tag: OWNER_LIVECHAT_TAG,
      status,
      reason,
      queued: pending.length,
      posted: recentPosted.slice(-8),
    };
  }

  function rememberSent(id, text, youtubeId) {
    if (id) remembered.add(id);
    const print = ownerChatFingerprint(text);
    if (print) fingerprints.add(print);
    if (youtubeId) youtubeIds.add(String(youtubeId));
    if (text) {
      recentPosted.push({
        id: String(id || ''),
        text: sanitizeOwnerChatText(text).slice(0, OWNER_CHAT_MAX),
        youtubeId: String(youtubeId || ''),
        at: now(),
      });
      while (recentPosted.length > 24) recentPosted.shift();
    }
  }

  function wasPosted(idOrText) {
    const raw = String(idOrText || '').trim();
    if (!raw) return false;
    if (remembered.has(raw) || youtubeIds.has(raw)) return true;
    return fingerprints.has(ownerChatFingerprint(raw));
  }

  function dropBacklog(detail) {
    pending.length = 0;
    pendingIds.clear();
    ended = true;
    setStatus('no-live', detail || 'Live chat is gone');
  }

  function delayMs() {
    if (!lastInsertAt) return 0;
    const gap = Math.max(8_000, Math.min(12_000, Number(gapMs) || OWNER_CHAT_GAP_MS));
    const wait = lastInsertAt + gap - now();
    return wait > 0 ? wait : 0;
  }

  function schedule(ms) {
    if (timer != null) return;
    timer = clock.setTimeout(() => {
      timer = null;
      void pump();
    }, Math.max(0, Number(ms) || 0));
  }

  /**
   * @param {object} job
   * @returns {Promise<object>}
   */
  async function insertJob(job) {
    if (remembered.has(job.id)) return { ok: true, status: 'duplicate' };
    if (typeof youtubePoster?.post !== 'function') {
      setStatus('error', 'YouTube write path is not configured');
      return { ok: false, status: 'error', reason: 'YouTube write path is not configured' };
    }
    setStatus('posting');
    const result = await youtubePoster.post({
      commandId: job.id,
      videoId: job.videoId || binding.videoId,
      liveChatId: job.liveChatId || binding.liveChatId,
      text: job.text,
      expectedVideoId: job.expectedVideoId || binding.videoId,
    });
    if (result?.ok) {
      lastInsertAt = now();
      rememberSent(job.id, job.text, result.messageId || result.youtubeId);
      setStatus('posted');
      if (typeof postedHandler === 'function') {
        try { postedHandler(job, result); } catch { /* UI must not break posting */ }
      }
      return result;
    }
    const classified = classifyOwnerChatError(result || {});
    setStatus(classified, result?.reason || result?.status || 'YouTube write failed');
    return result || { ok: false, status: classified };
  }

  async function pump() {
    if (busy) return;
    if (!enabled()) {
      setStatus('off');
      return;
    }
    if (ended) {
      setStatus('no-live', reason || 'Live chat is gone');
      return;
    }
    if (status === 'quota') return;
    const liveChatId = bounded(binding.liveChatId, 80);
    if (!liveChatId || liveChatId === 'innertube') {
      setStatus(pending.length ? 'no-live' : (status === 'posted' ? 'posted' : 'ready'), 'No active liveChatId');
      return;
    }
    if (!pending.length) {
      if (status !== 'posted' && status !== 'error' && status !== 'quota') setStatus('ready');
      return;
    }
    const wait = delayMs();
    if (wait > 0) {
      schedule(wait);
      return;
    }
    busy = true;
    const job = pending[0];
    try {
      const result = await insertJob(job);
      if (result?.ok || result?.status === 'duplicate' || result?.status === 'stale') {
        pending.shift();
        pendingIds.delete(job.id);
      } else if (status === 'quota') {
        return;
      } else if (status === 'no-live' && /ended|gone|disabled/.test(String(reason).toLowerCase())) {
        dropBacklog(reason);
        return;
      }
    } catch (error) {
      const classified = classifyOwnerChatError(error);
      setStatus(classified, error?.message || 'YouTube write failed');
      if (classified === 'quota') return;
    } finally {
      busy = false;
    }
    if (pending.length) schedule(delayMs() || Math.max(8_000, Number(gapMs) || OWNER_CHAT_GAP_MS));
  }

  function enqueue(input = {}) {
    if (!enabled()) {
      setStatus('off');
      return { ok: true, status: 'off', enqueued: 0 };
    }
    const baseId = bounded(input.id || input.commandId, 180);
    if (!baseId) return { ok: false, status: 'invalid', reason: 'id is required', enqueued: 0 };
    if (isOwnerChatChrome(input.text)) {
      return { ok: true, status: 'chrome', enqueued: 0 };
    }
    const chunks = chunkOwnerChatText(input.text);
    if (!chunks.length) return { ok: true, status: 'chrome', enqueued: 0 };
    let added = 0;
    chunks.forEach((text, index) => {
      const id = ownerChatItemId(baseId, index, chunks.length);
      if (!id || remembered.has(id) || pendingIds.has(id)) return;
      pending.push({
        id,
        text,
        videoId: bounded(input.videoId, 80),
        liveChatId: bounded(input.liveChatId || binding.liveChatId, 80),
        expectedVideoId: bounded(input.expectedVideoId || input.videoId || binding.videoId, 80),
        source: bounded(input.source, 32) || 'cloudy',
        tag: OWNER_LIVECHAT_TAG,
      });
      pendingIds.add(id);
      added += 1;
    });
    if (added && status !== 'posting' && status !== 'quota') setStatus('ready');
    if (added) schedule(0);
    return { ok: true, status: snapshot().status, enqueued: added };
  }

  return {
    tag: OWNER_LIVECHAT_TAG,
    enqueue,
    kick() {
      schedule(0);
    },
    setPoster(next) {
      youtubePoster = next;
    },
    setOnPosted(next) {
      postedHandler = next;
    },
    setBinding(next = {}) {
      const liveChatId = bounded(next.liveChatId, 80);
      const nextStatus = bounded(next.status, 40);
      binding = {
        videoId: bounded(next.videoId, 80),
        liveChatId,
        generation: Math.max(0, Number(next.generation) || 0),
        commandsEnabled: next.commandsEnabled === true,
        status: nextStatus,
      };
      if (nextStatus === 'ended' || next.ended === true) {
        dropBacklog('Live broadcast ended');
        return;
      }
      ended = false;
      if (liveChatId && liveChatId !== 'innertube' && pending.length) schedule(0);
    },
    getStatus() {
      return snapshot().status;
    },
    getStatusSnapshot: snapshot,
    wasPosted,
    rememberSent,
    pendingCount() {
      return pending.length;
    },
    async flushForTest({ ignoreGap = true } = {}) {
      let guard = 0;
      while (pending.length && status !== 'quota' && status !== 'off' && guard < 40) {
        guard += 1;
        if (ignoreGap) lastInsertAt = 0;
        const before = pending.length;
        await pump();
        if (status === 'no-live' && !bounded(binding.liveChatId, 80)) break;
        if (pending.length === before && delayMs() > 0) break;
      }
    },
  };
}
