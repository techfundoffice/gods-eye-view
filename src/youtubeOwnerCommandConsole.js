/**
 * Durable, deliberately small owner-only command console for YouTube comments.
 * Nothing supplied by a browser is an authority signal: identity is checked
 * against the server's current owner configuration on every received comment.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { redactHermesAdminReply } from './hermesYoutubeAdmin.js';

const VERSION = 1;
const MAX_ROWS = 100;
const MIN_RECORDS = 500;

const textOf = (message) => String(message?.text ?? message?.comment ?? message?.message ?? message?.snippet?.textDisplay ?? '').trim();
const commentIdOf = (message) => String(message?.commentId ?? message?.id ?? message?.messageId ?? '').trim();
const videoIdOf = (message, binding) => String(message?.videoId ?? binding?.videoId ?? binding?.id ?? '').trim();
const timestampOf = (message, index) => {
  const value = Date.parse(message?.publishedAt ?? message?.createdAt ?? message?.timestamp ?? '');
  return Number.isFinite(value) ? value : index;
};

/** Redacts known Hermes credentials plus common bearer/password forms. */
export function redactOwnerConsoleText(value) {
  const source = String(value ?? '');
  if (
    /-----BEGIN [A-Z ]+PRIVATE KEY-----/i.test(source)
    || /\beyJ[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}\b/.test(source)
    || /\b(?:authorization|cookie|set-cookie)\s*:\s*\S+/i.test(source)
    || /:\/\/[^/\s:@]+:[^/\s@]+@/.test(source)
  ) return '[redacted-sensitive-output]';
  return redactHermesAdminReply(source
    .replace(/\b(?:bearer|token|password|secret)\s+[\w./+=-]{8,}/gi, '$1 [redacted]')
    .replace(/\b(?:api[_ -]?key|client[_ -]?secret|password)\s*[:=]\s*\S+/gi, '[redacted-credential]'));
}

/** The conservative split used before an owner comment can reach an executor. */
export function classifyYoutubeOwnerText(value) {
  const text = String(value || '').trim();
  if (/\b(?:repo(?:sitory)?|code|shell|terminal|install|delete|deploy|go[- ]?live|secret|token|password|admin(?:[- ]?control)?|execute|run\s+(?:a\s+)?command)\b/i.test(text)) return 'sensitive';
  if (/^(?:\/)?(?:fly|view|zoom|globe|chat|weather|layer|radio|cctv|scene)\b/i.test(text)
    || /\b(?:show|view|zoom|fly|globe|chat)\b/i.test(text)) return 'public';
  return 'ordinary';
}

/** Removes the client-controlled bypass before calling the shared verifier. */
export function ownerVerificationMessage(message = {}) {
  const copy = { ...message };
  delete copy.adminOperator;
  return copy;
}

function isVerifiedYoutubeOwner(message, config) {
  const trusted = ownerVerificationMessage(message);
  if (trusted.isChatOwner === true || trusted.authorDetails?.isChatOwner === true) return true;
  const channelId = String(
    trusted.authorChannelId
    || trusted.channelId
    || trusted.authorDetails?.channelId
    || '',
  ).trim();
  const allowedChannelIds = new Set(
    (Array.isArray(config?.channelIds) ? config.channelIds : [])
      .map((value) => String(value || '').trim())
      .filter(Boolean),
  );
  return Boolean(channelId && allowedChannelIds.has(channelId));
}

function clone(value) { return value == null ? value : structuredClone(value); }
function keyOf(videoId, commentId) { return `${videoId}\u0000${commentId}`; }
function confirmationCode() { return randomBytes(4).toString('hex').toUpperCase(); }
function digest(value) { return createHash('sha256').update(String(value)).digest('hex').slice(0, 16); }
function safeStatus(status = {}) {
  return {
    state: redactOwnerConsoleText(status.state || 'received').slice(0, 80),
    answer: redactOwnerConsoleText(status.answer ?? status.reply ?? status.text ?? '').slice(0, 1800),
    reason: redactOwnerConsoleText(status.reason ?? status.error ?? '').slice(0, 500),
  };
}

export function createYoutubeOwnerCommandConsole({
  filePath = process.env.YOUTUBE_OWNER_COMMAND_CONSOLE_PATH
    || path.join(process.cwd(), '.local/youtube-owner-command-console.json'),
  getOwnerConfig = () => ({}),
  executeAdmin = async () => ({ ok: false, reason: 'No owner command executor is configured' }),
  postReply = null,
  now = Date.now,
  confirmationTtlMs = 5 * 60_000,
} = {}) {
  const records = new Map();
  let chain = Promise.resolve();
  let writeChain = Promise.resolve();

  const persist = () => {
    writeChain = writeChain.then(async () => {
      const target = path.resolve(filePath);
      const payload = { version: VERSION, records: [...records.values()] };
      await fs.mkdir(path.dirname(target), { recursive: true });
      const temporary = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
      await fs.writeFile(temporary, `${JSON.stringify(payload)}\n`, { mode: 0o600 });
      await fs.chmod(temporary, 0o600);
      await fs.rename(temporary, target);
      await fs.chmod(target, 0o600);
    });
    return writeChain;
  };
  const ready = (async () => {
    try {
      const payload = JSON.parse(await fs.readFile(filePath, 'utf8'));
      for (const record of Array.isArray(payload?.records) ? payload.records : []) {
        if (!record?.videoId || !record?.commentId) continue;
        records.set(keyOf(record.videoId, record.commentId), record);
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw new Error(`Owner command console could not load persistent store: ${redactOwnerConsoleText(error?.message || error)}`);
    }
  })();
  const serial = (work) => {
    const result = chain.then(async () => { await ready; return work(); });
    chain = result.catch(() => {});
    return result;
  };
  async function reconcile(commandStatuses = []) {
    let changed = false;
    for (const status of Array.isArray(commandStatuses) ? commandStatuses : []) {
      const commentId = String(status?.commentId ?? status?.id ?? '').trim();
      if (!commentId) continue;
      for (const record of records.values()) {
        if (record.commentId !== commentId) continue;
        if (record.kind === 'sensitive') continue;
        Object.assign(record, safeStatus(status), { updatedAt: now() });
        changed = true;
      }
    }
    if (changed) await persist();
  }

  async function executeConfirmation(confirmRecord, target, rawCommand) {
    confirmRecord.confirmedCommentId = target.commentId;
    await persist();
    let outcome;
    try {
      outcome = await executeAdmin({
        command: rawCommand,
        comment: rawCommand,
        text: rawCommand,
        commentId: target.commentId,
        videoId: target.videoId,
        viewer: target.authorHandle,
        authorHandle: target.authorHandle,
        digest: target.digest,
      });
      const answer = redactOwnerConsoleText(outcome?.answer ?? outcome?.reply ?? outcome?.text ?? outcome ?? '');
      target.state = outcome?.ok === false ? 'failed' : 'completed';
      target.answer = answer;
      target.reason = redactOwnerConsoleText(outcome?.reason ?? '');
    } catch (error) {
      target.state = 'failed';
      target.reason = redactOwnerConsoleText(error?.message || error);
      target.answer = '';
    }
    target.completedAt = now();
    target.updatedAt = target.completedAt;
    confirmRecord.state = target.state === 'completed' ? 'confirmed' : 'failed';
    confirmRecord.updatedAt = now();
    await persist();
    if (typeof postReply === 'function' && (target.answer || target.reason)) {
      try { await postReply({ commentId: target.commentId, videoId: target.videoId, text: target.answer || target.reason }); } catch { /* reply delivery is non-authoritative */ }
    }
  }

  async function registerMessages(messages, binding = {}) {
    return serial(async () => {
      const ordered = (Array.isArray(messages) ? messages : []).map((message, index) => ({ message, index }))
        .sort((a, b) => timestampOf(a.message, a.index) - timestampOf(b.message, b.index) || a.index - b.index);
      const config = await getOwnerConfig();
      const added = [];
      for (const { message } of ordered) {
        const commentId = commentIdOf(message);
        const videoId = videoIdOf(message, binding);
        if (!commentId || !videoId || !isVerifiedYoutubeOwner(message, config)) continue;
        const key = keyOf(videoId, commentId);
        if (records.has(key)) continue;
        const raw = textOf(message);
        const authorHandle = String(message?.authorHandle || message?.handle || message?.author || '@cloudcomputerai')
          .trim()
          .slice(0, 80);
        const record = {
          videoId,
          commentId,
          authorHandle: authorHandle.startsWith('@') ? authorHandle : `@${authorHandle}`,
          authorChannelId: String(message?.authorChannelId || message?.channelId || '').trim().slice(0, 120),
          createdAt: now(),
          updatedAt: now(),
          text: redactOwnerConsoleText(raw),
          kind: classifyYoutubeOwnerText(raw),
          state: 'received',
        };
        const confirmation = raw.match(/^confirm\s+([A-Za-z0-9]{6,16})$/i);
        if (confirmation) {
          const code = confirmation[1].toUpperCase();
          const target = [...records.values()].reverse().find((row) => row.state === 'awaiting-confirmation' && row.confirmationCode === code && row.videoId === videoId);
          records.set(key, record);
          if (!target) record.state = 'confirmation-rejected';
          else if (target.expiresAt <= now()) { target.state = 'expired'; target.updatedAt = now(); record.state = 'confirmation-expired'; }
          else {
            target.state = 'executing'; target.updatedAt = now();
            record.state = 'confirming';
            const rawCommand = target.text;
            if (!rawCommand) { target.state = 'failed'; target.reason = 'Confirmed command text is unavailable'; record.state = 'failed'; }
            else await executeConfirmation(record, target, rawCommand);
          }
          added.push(clone(record));
          continue;
        }
        if (record.kind === 'sensitive') {
          record.state = 'awaiting-confirmation';
          record.confirmationCode = confirmationCode();
          record.digest = digest(raw);
          record.expiresAt = now() + confirmationTtlMs;
          record.reason = `Reply in YouTube chat: confirm ${record.confirmationCode}`;
        }
        records.set(key, record);
        added.push(clone(record));
      }
      if (added.length) await persist();
      if (typeof postReply === 'function') {
        for (const record of added) {
          if (record.state !== 'awaiting-confirmation') continue;
          try {
            await postReply({
              commentId: record.commentId,
              videoId: record.videoId,
              text: record.reason,
            });
          } catch {
            // The durable console remains authoritative if YouTube write fails.
          }
        }
      }
      return added;
    });
  }

  async function publicRows(binding = {}, commandStatuses = []) {
    return serial(async () => {
      await reconcile(commandStatuses);
      const videoId = String(binding?.videoId ?? binding?.id ?? '').trim();
      return [...records.values()].filter((row) => !videoId || row.videoId === videoId).slice(-MAX_ROWS).map((row) => ({
        videoId: row.videoId, commentId: row.commentId, createdAt: row.createdAt, updatedAt: row.updatedAt,
         authorHandle: row.authorHandle || '@cloudcomputerai',
         kind: row.kind, state: row.state, text: row.text, answer: row.answer || '', reason: row.reason || '',
         digest: row.digest || '', confirmationCode: row.confirmationCode || '', expiresAt: row.expiresAt || null,
      }));
    });
  }

  return { ready: () => ready, registerMessages, publicRows, reconcile: (statuses) => serial(() => reconcile(statuses)), list: () => serial(() => [...records.values()].map(clone)) };
}