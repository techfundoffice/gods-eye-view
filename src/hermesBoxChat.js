/**
 * GEV_OWNER_LIVECHAT_V1 — Cloudy / Hermes box finalize hook.
 *
 * Watches the in-app NextChat store for finalized assistant bubbles (voice,
 * auto-pilot narration, typed Cloudy replies) and posts them to the owner
 * live-chat queue. Viewer "You" lines and YouTube ingest echoes never go out
 * as the channel.
 *
 * @module hermesBoxChat
 */

import {
  OWNER_CHAT_FLAG_KEY,
  OWNER_CHAT_SENT_STORAGE_KEY,
  OWNER_LIVECHAT_TAG,
  isOwnerChatChrome,
  isOwnerChatPostEnabled,
  sanitizeOwnerChatText,
} from './ownerLiveChatQueue.js';

const SKIP_SOURCES = new Set(['youtube', 'youtube-command', 'owner-chat', 'live-chat']);

/**
 * @param {object|null|undefined} message
 * @returns {boolean}
 */
export function isFinalizedCloudyBubble(message) {
  if (!message || message.role !== 'assistant') return false;
  if (message.streaming) return false;
  const source = String(message.metadata?.source || '').toLowerCase();
  if (SKIP_SOURCES.has(source)) return false;
  if (message.metadata?.ownerPosted === true) return false;
  const text = sanitizeOwnerChatText(message.content);
  if (isOwnerChatChrome(text)) return false;
  return true;
}

/**
 * @param {object|null|undefined} message
 * @param {object|null|undefined} session
 * @returns {string}
 */
export function cloudyBubbleId(message, session) {
  const id = String(message?.id || '').trim();
  if (id) return `bubble:${id}`;
  const sessionId = String(session?.id || 'session').trim();
  return `bubble:${sessionId}:${sanitizeOwnerChatText(message?.content).slice(0, 48)}`;
}

function readSent(storage) {
  try {
    const raw = storage?.getItem?.(OWNER_CHAT_SENT_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

function writeSent(storage, sent) {
  try {
    storage?.setItem?.(OWNER_CHAT_SENT_STORAGE_KEY, JSON.stringify([...sent].slice(-400)));
  } catch {
    /* fail-open */
  }
}

/**
 * Subscribe to a NextChat store and post each new finalized assistant bubble.
 *
 * @param {object|null} store
 * @param {object} [options]
 * @param {(payload: object) => (Promise<object|void>|object|void)} [options.post]
 * @param {{getItem?: Function, setItem?: Function}|null} [options.storage]
 * @param {() => boolean} [options.isEnabled]
 * @returns {{stop: Function, postedIds: Set<string>}|null}
 */
export function attachHermesBoxChat(store, {
  post,
  storage = null,
  isEnabled = () => isOwnerChatPostEnabled({
    env: typeof process !== 'undefined' ? process.env : {},
    storage,
  }),
} = {}) {
  if (!store || typeof store.subscribe !== 'function' || typeof post !== 'function') return null;
  const sent = readSent(storage);

  const seedSeen = (state) => {
    for (const session of state?.sessions || []) {
      for (const message of session.messages || []) {
        const id = cloudyBubbleId(message, session);
        if (id) sent.add(id);
      }
    }
  };

  const publish = (session, message) => {
    if (!isFinalizedCloudyBubble(message)) return;
    const id = cloudyBubbleId(message, session);
    if (!id || sent.has(id)) return;
    if (isEnabled() === false) return;
    sent.add(id);
    writeSent(storage, sent);
    const payload = {
      id,
      text: sanitizeOwnerChatText(message.content),
      source: 'hermes-box',
      tag: OWNER_LIVECHAT_TAG,
    };
    try {
      const result = post(payload);
      if (result && typeof result.then === 'function') {
        void result.catch(() => {});
      }
    } catch {
      /* Cloudy UI must keep moving */
    }
  };

  const scan = (state) => {
    for (const session of state?.sessions || []) {
      for (const message of session.messages || []) publish(session, message);
    }
  };

  seedSeen(store.getState?.() || {});
  const unsubscribe = store.subscribe((state) => scan(state));
  return {
    tag: OWNER_LIVECHAT_TAG,
    flagKey: OWNER_CHAT_FLAG_KEY,
    postedIds: sent,
    stop() {
      unsubscribe?.();
    },
  };
}

/**
 * Same-origin owner-chat insert. Failures are quiet; status lives on the feed.
 *
 * @param {object} payload
 * @param {{fetchImpl?: typeof fetch}} [options]
 * @returns {Promise<object>}
 */
export async function postOwnerChatBubble(payload, { fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') return { ok: false, status: 'unavailable' };
  const response = await fetchImpl('/api/youtube/homepage-chat/owner-chat', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      id: payload?.id,
      text: payload?.text,
      source: payload?.source || 'hermes-box',
      tag: OWNER_LIVECHAT_TAG,
    }),
  });
  const body = await response.json().catch(() => ({}));
  return body && typeof body === 'object' ? body : { ok: response.ok };
}
