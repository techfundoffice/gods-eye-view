/**
 * Read-only live chat on our own YouTube Live watch page.
 *
 * The signed-in operator's broadcast already shows chat in the YouTube player.
 * This module reads that same page: fetch `/watch?v=` for the WEB client key
 * and continuation, then POST `youtubei/v1/live_chat/get_live_chat` (protocol
 * as in Agash/YTLiveChat). It does not spend Data API quota. Keep tokens and
 * HTML on the server.
 *
 * @module youtubeInnerTubeChat
 */

export const INNERTUBE_ORIGIN = 'https://www.youtube.com';
export const INNERTUBE_CHAT_PATH = '/youtubei/v1/live_chat/get_live_chat';
export const INNERTUBE_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
export const INNERTUBE_MAX_HTML_BYTES = 2 * 1024 * 1024;
export const INNERTUBE_MAX_JSON_BYTES = 1 * 1024 * 1024;
export const INNERTUBE_MAX_CONTINUATION = 4096;
export const INNERTUBE_UPSTREAM_TIMEOUT_MS = 15_000;
export const INNERTUBE_SESSION_CACHE_MS = 10 * 60 * 1000;
export const INNERTUBE_MAX_SESSIONS = 32;
export const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** Discover the channel's public /live video without OAuth or Data API quota. */
export async function discoverPublicLiveVideo({ fetchImpl = globalThis.fetch, channel = '@cloudcomputerai' } = {}) {
  const response = await fetchImpl(`${INNERTUBE_ORIGIN}/${String(channel).replace(/^\/+/, '')}/live`, {
    headers: { 'User-Agent': INNERTUBE_USER_AGENT, Accept: 'text/html' },
  });
  if (!response?.ok) throw innerTubeError('unavailable', 'The public YouTube live page is unavailable.', 503);
  const html = await readBoundedText(response, INNERTUBE_MAX_HTML_BYTES);
  const canonical = html.match(/rel=[\"']canonical[\"'][^>]*href=[\"']https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})/i);
  if (canonical) return canonical[1];
  const first = html.match(/\"videoId\"\s*:\s*\"([A-Za-z0-9_-]{11})\"/);
  if (first) return first[1];
  throw innerTubeError('no-chat', 'No public live video was found for this channel.', 404);
}

/**
 * @param {string} kind
 * @param {string} message
 * @param {number} [status]
 * @returns {Error}
 */
export function innerTubeError(kind, message, status = 502) {
  const error = new Error(message);
  error.kind = kind;
  error.status = status;
  return error;
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeVideoId(value) {
  const raw = String(value || '').trim();
  const fromUrl = raw.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  const id = fromUrl ? fromUrl[1] : raw;
  return YOUTUBE_VIDEO_ID_RE.test(id) ? id : '';
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeContinuation(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  if (token.length > INNERTUBE_MAX_CONTINUATION) {
    throw innerTubeError('invalid-request', 'Continuation token is too long.', 400);
  }
  return token;
}

/**
 * @param {string} html
 * @returns {boolean}
 */
export function isConsentInterstitial(html) {
  const raw = String(html || '');
  return /consent\.youtube\.com/i.test(raw) || /Before you continue to YouTube/i.test(raw);
}

/**
 * Concatenate InnerTube message runs to plain text (emoji shortcuts, no images).
 *
 * @param {unknown} runs
 * @returns {string}
 */
export function messageRunsToText(runs) {
  if (typeof runs === 'string') return runs.trim();
  if (runs && typeof runs === 'object' && !Array.isArray(runs)) {
    const simple = runs.simpleText || runs.text;
    if (typeof simple === 'string') return simple.trim();
    if (Array.isArray(runs.runs)) return messageRunsToText(runs.runs);
    return '';
  }
  if (!Array.isArray(runs)) return '';
  return runs.map((run) => {
    if (!run || typeof run !== 'object') return '';
    if (typeof run.text === 'string') return run.text;
    const emoji = run.emoji;
    if (emoji && typeof emoji === 'object') {
      if (Array.isArray(emoji.shortcuts) && emoji.shortcuts[0]) return String(emoji.shortcuts[0]);
      if (emoji.emojiId) return String(emoji.emojiId);
    }
    return '';
  }).join('').trim();
}

/**
 * @param {unknown} renderer
 * @returns {{moderator: boolean, owner: boolean}}
 */
function authorRoles(renderer) {
  const badges = Array.isArray(renderer?.authorBadges) ? renderer.authorBadges : [];
  let moderator = false;
  let owner = false;
  for (const badge of badges) {
    const type = badge?.liveChatAuthorBadgeRenderer?.icon?.iconType;
    if (type === 'MODERATOR') moderator = true;
    if (type === 'OWNER') owner = true;
  }
  return { moderator, owner };
}

/**
 * Map an InnerTube chat renderer onto the Data API liveChatMessages item shape
 * so existing `normalizeLiveChatMessage` / harness ingest keep working.
 *
 * @param {object} renderer
 * @param {string} [type]
 * @returns {object|null}
 */
export function innerTubeRendererToDataApiItem(renderer, type = 'textMessageEvent') {
  if (!renderer || typeof renderer !== 'object') return null;
  const id = String(renderer.id || '').trim();
  const text = messageRunsToText(renderer.message);
  if (!id || !text) return null;
  const usec = Number(renderer.timestampUsec);
  const publishedAt = Number.isFinite(usec) && usec > 0
    ? new Date(Math.floor(usec / 1000)).toISOString()
    : '';
  const { moderator, owner } = authorRoles(renderer);
  const authorName = renderer.authorName?.simpleText
    || renderer.authorName?.text
    || messageRunsToText(renderer.authorName)
    || '';
  const authorHandle = authorName.startsWith('@') ? authorName : '';
  const eventType = renderer.purchaseAmountText ? 'superChatEvent' : type;
  return {
    id,
    snippet: {
      type: eventType,
      displayMessage: text,
      publishedAt,
      textMessageDetails: { messageText: text },
    },
    authorDetails: {
      displayName: authorName,
      ...(authorHandle ? { authorHandle } : {}),
      channelId: String(renderer.authorExternalChannelId || '').trim(),
      profileImageUrl: String(renderer.authorPhoto?.thumbnails?.at?.(-1)?.url || renderer.authorPhoto?.thumbnails?.[0]?.url || '').trim(),
      isChatModerator: moderator,
      isChatOwner: owner,
    },
  };
}

/**
 * @param {unknown} action
 * @returns {object|null}
 */
export function rendererFromAction(action) {
  if (!action || typeof action !== 'object') return null;
  const item = action.addChatItemAction?.item
    || action.replayChatItemAction?.actions?.[0]?.addChatItemAction?.item;
  if (!item || typeof item !== 'object') return null;
  return item.liveChatTextMessageRenderer
    || item.liveChatPaidMessageRenderer
    || null;
}

/**
 * YouTube sometimes nests live-chat items inside replay, replacement, ticker,
 * or engagement-panel actions. Walk only the bounded upstream JSON and collect
 * every supported message renderer instead of assuming one fixed wrapper.
 *
 * @param {unknown} value
 * @param {object[]} [out]
 * @param {Set<object>} [seen]
 * @returns {object[]}
 */
export function renderersFromAction(value, out = [], seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return out;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const entry of value) renderersFromAction(entry, out, seen);
    return out;
  }
  for (const [key, nested] of Object.entries(value)) {
    if (key === 'liveChatTextMessageRenderer' || key === 'liveChatPaidMessageRenderer') {
      if (nested && typeof nested === 'object') out.push(nested);
      continue;
    }
    renderersFromAction(nested, out, seen);
  }
  return out;
}

/**
 * @param {unknown} payload
 * @returns {{items: object[], continuation: string, timeoutMs: number}}
 */
export function parseLiveChatResponse(payload) {
  const continuationContents = payload?.continuationContents?.liveChatContinuation || {};
  const actions = Array.isArray(continuationContents.actions) ? continuationContents.actions : [];
  const items = [];
  for (const action of actions) {
    const renderers = renderersFromAction(action);
    for (const renderer of renderers) {
      const mapped = innerTubeRendererToDataApiItem(renderer);
      if (mapped) items.push(mapped);
    }
  }
  const list = Array.isArray(continuationContents.continuations)
    ? continuationContents.continuations
    : [];
  const first = list[0] || {};
  const timed = first.timedContinuationData || first.invalidationContinuationData || {};
  const fallback = payload?.invalidationContinuationData || {};
  const continuation = String(timed.continuation || fallback.continuation || '').trim();
  const timeoutMs = Number(timed.timeoutMs || fallback.timeoutMs);
  return {
    items,
    continuation,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 5_000,
  };
}

/**
 * @param {string} html
 * @returns {string}
 */
function extractLiveId(html) {
  const raw = String(html || '');
  const topic = raw.match(/"topic"\s*:\s*"chat~([A-Za-z0-9_-]{11})"/);
  if (topic) return topic[1];
  const canonical = raw.match(
    /rel=["']canonical["'][^>]*href=["']https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})/i,
  );
  if (canonical) return canonical[1];
  const details = raw.match(/"videoId"\s*:\s*"([A-Za-z0-9_-]{11})"/);
  return details ? details[1] : '';
}

/**
 * Prefer the live-chat continuation over other page continuations.
 *
 * @param {string} html
 * @returns {string}
 */
function extractInitialContinuation(html) {
  const raw = String(html || '');
  // Prefer Top chat reloadContinuationData. The first bare "continuation" in
  // liveChatRenderer is often invalidationContinuationData, which heartbeats
  // with zero actions and never returns history.
  const topChat = raw.match(
    /"title"\s*:\s*"Top chat"[\s\S]{0,400}?"reloadContinuationData"\s*:\s*\{\s*"continuation"\s*:\s*"([^"]+)"/i,
  );
  if (topChat?.[1]) return topChat[1];
  const liveReload = raw.match(
    /liveChatRenderer[\s\S]{0,20000}?"reloadContinuationData"\s*:\s*\{\s*"continuation"\s*:\s*"([^"]+)"/,
  );
  if (liveReload?.[1]) return liveReload[1];
  const anyReload = raw.match(/"reloadContinuationData"\s*:\s*\{\s*"continuation"\s*:\s*"([^"]+)"/);
  if (anyReload?.[1]) return anyReload[1];
  const timed = raw.match(/"timedContinuationData"\s*:\s*\{\s*"continuation"\s*:\s*"([^"]+)"/);
  if (timed?.[1]) return timed[1];
  const liveChunk = raw.match(/liveChatRenderer[\s\S]{0,12000}/);
  const fromChat = liveChunk?.[0]?.match(/"continuation"\s*:\s*"([^"]+)"/);
  if (fromChat?.[1]) return fromChat[1];
  return raw.match(/"continuation"\s*:\s*"([^"]+)"/)?.[1] || '';
}

/**
 * Bootstrap InnerTube options from a watch-page HTML document.
 *
 * @param {string} html
 * @returns {{apiKey: string, clientVersion: string, continuation: string, liveId: string}}
 */

/** Pull already-rendered Top chat rows from live_chat HTML bootstrap. */
export function extractEmbeddedLiveChatItems(html) {
  const raw = String(html || '');
  const items = [];
  const re = /"liveChatTextMessageRenderer"\s*:\s*\{/g;
  let match;
  while ((match = re.exec(raw)) && items.length < 40) {
    const slice = raw.slice(match.index, match.index + 2500);
    const id = slice.match(/"id"\s*:\s*"([^"]+)"/)?.[1] || '';
    const author = slice.match(/"authorName"\s*:\s*\{\s*"simpleText"\s*:\s*"([^"]*)"/)?.[1] || '';
    const textMatch = slice.match(/"message"\s*:\s*\{\s*"runs"\s*:\s*\[([\s\S]*?)\]\s*\}/);
    let text = '';
    if (textMatch) {
      text = [...textMatch[1].matchAll(/"text"\s*:\s*"((?:\\.|[^"\\])*)"/g)]
        .map((entry) => {
          try { return JSON.parse(`"${entry[1]}"`); } catch { return entry[1]; }
        })
        .join('')
        .trim();
    }
    if (!id || !text) continue;
    const usec = Number(slice.match(/"timestampUsec"\s*:\s*"?(\d+)/)?.[1]);
    items.push({
      id,
      snippet: {
        type: 'textMessageEvent',
        displayMessage: text,
        publishedAt: Number.isFinite(usec) && usec > 0 ? new Date(Math.floor(usec / 1000)).toISOString() : '',
        textMessageDetails: { messageText: text },
      },
      authorDetails: {
        displayName: author,
        channelId: String(slice.match(/"authorExternalChannelId"\s*:\s*"([^"]*)"/)?.[1] || ''),
        profileImageUrl: '',
        isChatModerator: false,
        isChatOwner: /"iconType"\s*:\s*"OWNER"/.test(slice),
      },
    });
  }
  return items;
}

export function parseWatchPageOptions(html) {
  const raw = String(html || '');
  if (isConsentInterstitial(raw)) {
    throw innerTubeError('unavailable', 'YouTube presented a consent interstitial.', 503);
  }
  if (/"isReplay"\s*:\s*true/.test(raw)) {
    throw innerTubeError('ended', 'This live broadcast has ended.', 404);
  }
  const apiKey = raw.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/)?.[1] || '';
  const clientVersion = raw.match(/"INNERTUBE_CONTEXT_CLIENT_VERSION"\s*:\s*"([^"]+)"/)?.[1] || '';
  if (!apiKey) throw innerTubeError('unavailable', 'YouTube live chat key was not found.', 502);
  if (!clientVersion) throw innerTubeError('unavailable', 'YouTube live chat client version was not found.', 502);
  const continuation = extractInitialContinuation(raw);
  if (!continuation) throw innerTubeError('no-chat', 'No active live chat for this video.', 404);
  const liveId = extractLiveId(raw);
  return { apiKey, clientVersion, continuation, liveId };
}

/**
 * @param {Response} response
 * @param {number} maxBytes
 * @returns {Promise<string>}
 */
async function readBoundedText(response, maxBytes) {
  if (response?.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value?.byteLength || 0;
        if (total > maxBytes) throw innerTubeError('upstream', 'YouTube response exceeds size cap.', 502);
        chunks.push(value);
      }
    } finally {
      try { reader.releaseLock?.(); } catch { /* ignore */ }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return Buffer.from(merged).toString('utf8');
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw innerTubeError('upstream', 'YouTube response exceeds size cap.', 502);
  }
  return text;
}

/**
 * @param {AbortSignal|undefined} signal
 * @param {number} timeoutMs
 * @returns {AbortSignal}
 */
function mergeTimeout(signal, timeoutMs) {
  const timeout = typeof AbortSignal?.timeout === 'function'
    ? AbortSignal.timeout(timeoutMs)
    : undefined;
  if (timeout && signal && typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout]);
  return timeout || signal;
}

/**
 * @param {string} videoId
 * @param {{fetchImpl: Function, signal?: AbortSignal}} options
 * @returns {Promise<string>}
 */
export async function fetchWatchPage(videoId, { fetchImpl, signal } = {}) {
  const id = normalizeVideoId(videoId);
  if (!id) throw innerTubeError('invalid-request', 'A YouTube video id is required.', 400);
  const headers = {
    'User-Agent': INNERTUBE_USER_AGENT,
    'Accept-Language': 'en-US,en;q=0.9',
    Accept: 'text/html,application/xhtml+xml',
  };
  const timeoutSignal = mergeTimeout(signal, INNERTUBE_UPSTREAM_TIMEOUT_MS);
  // Prefer live_chat popout: datacenter IPs often hit HTTP 429 /sorry on /watch,
  // while /live_chat?is_popout=1 still returns INNERTUBE_API_KEY + continuation.
  const candidates = [
    `${INNERTUBE_ORIGIN}/live_chat?v=${encodeURIComponent(id)}&is_popout=1&hl=en`,
    `${INNERTUBE_ORIGIN}/watch?v=${encodeURIComponent(id)}&hl=en`,
  ];
  let lastError = null;
  for (const url of candidates) {
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        signal: timeoutSignal,
        headers,
      });
      const finalUrl = String(response.url || url);
      if (/consent\.youtube\.com/i.test(finalUrl)) {
        lastError = innerTubeError('unavailable', 'YouTube presented a consent interstitial.', 503);
        continue;
      }
      const html = await readBoundedText(response, INNERTUBE_MAX_HTML_BYTES);
      const blocked = /google\.com\/sorry/i.test(finalUrl)
        || /sorry\/index/i.test(finalUrl)
        || /Our systems have detected unusual traffic/i.test(html)
        || response.status === 429;
      if (blocked) {
        lastError = innerTubeError('rate-limit', 'YouTube is rate limiting the watch page.', 429);
        continue;
      }
      if (!response.ok) {
        lastError = innerTubeError(
          response.status === 404 ? 'not-found' : 'upstream',
          'Unable to load the YouTube live chat bootstrap page.',
          response.status === 404 ? 404 : 502,
        );
        continue;
      }
      if (!/"INNERTUBE_API_KEY"\s*:\s*"/.test(html)) {
        lastError = innerTubeError('unavailable', 'YouTube live chat key was not found.', 502);
        continue;
      }
      return html;
    } catch (error) {
      lastError = error?.kind
        ? error
        : innerTubeError('upstream', error?.message || 'Unable to load YouTube live chat.', 502);
    }
  }
  throw lastError || innerTubeError('upstream', 'Unable to load the YouTube watch page.', 502);
}

export async function fetchLiveChatPage({
  fetchImpl,
  signal,
  apiKey,
  clientVersion,
  continuation,
  liveId,
} = {}) {
  const key = String(apiKey || '').trim();
  const token = normalizeContinuation(continuation);
  if (!key || !token) throw innerTubeError('unavailable', 'YouTube live chat session is incomplete.', 502);
  const url = `${INNERTUBE_ORIGIN}${INNERTUBE_CHAT_PATH}?prettyPrint=false&key=${encodeURIComponent(key)}`;
  const response = await fetchImpl(url, {
    method: 'POST',
    redirect: 'follow',
    signal: mergeTimeout(signal, INNERTUBE_UPSTREAM_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': INNERTUBE_USER_AGENT,
      Origin: INNERTUBE_ORIGIN,
      Referer: `${INNERTUBE_ORIGIN}/watch?v=${encodeURIComponent(liveId || '')}`,
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: String(clientVersion || '').trim() || '2.20240827.01.00',
        },
      },
      continuation: token,
    }),
  });
  const text = await readBoundedText(response, INNERTUBE_MAX_JSON_BYTES);
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    throw innerTubeError('upstream', 'YouTube returned an invalid live chat response.', 502);
  }
  if (!response.ok) {
    if (response.status === 429) throw innerTubeError('rate-limit', 'YouTube is rate limiting live chat.', 429);
    throw innerTubeError('upstream', 'Unable to read YouTube live chat.', response.status >= 400 ? response.status : 502);
  }
  return payload;
}

function evictOldest(cache) {
  if (cache.size <= INNERTUBE_MAX_SESSIONS) return;
  const first = cache.keys().next().value;
  if (first !== undefined) cache.delete(first);
}

/**
 * Server-side poller for chat on our own live watch page. HTML bootstrap and
 * WEB client keys stay in this process; the browser only sees normalized
 * messages.
 *
 * @param {object} [options]
 * @returns {{poll: Function, cache: Map}}
 */
export function createYoutubeInnerTubeChat({
  fetchImpl = globalThis.fetch,
  now = Date.now,
  cache = new Map(),
  cacheMs = INNERTUBE_SESSION_CACHE_MS,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('InnerTube chat requires fetch');

  async function ensureSession(cacheKey, videoId, signal) {
    const cached = cache.get(cacheKey);
    const fresh = cached && (now() - cached.at) < cacheMs && cached.apiKey && cached.clientVersion;
    if (fresh) return cached;
    const html = await fetchWatchPage(videoId, { fetchImpl, signal });
    const options = parseWatchPageOptions(html);
    const session = { ...options, liveId: options.liveId || videoId, at: now() };
    cache.set(cacheKey, session);
    evictOldest(cache);
    return session;
  }

  /**
   * @param {{videoId?: string, continuation?: string, cacheKey?: string, signal?: AbortSignal}} [request]
   * @returns {Promise<{items: object[], nextPageToken: string, pollingIntervalMillis: number, videoId: string, source: string}>}
   */
  async function poll(request = {}) {
    const videoId = normalizeVideoId(request.videoId);
    if (!videoId) throw innerTubeError('invalid-request', 'A YouTube video id is required.', 400);
    const continuation = normalizeContinuation(request.continuation);
    const cacheKey = `${String(request.cacheKey || 'local')}:${videoId}`;
    const session = await ensureSession(cacheKey, videoId, request.signal);
    const token = continuation || session.continuation;
    const payload = await fetchLiveChatPage({
      fetchImpl,
      signal: request.signal,
      apiKey: session.apiKey,
      clientVersion: session.clientVersion,
      continuation: token,
      liveId: session.liveId || videoId,
    });
    const parsed = parseLiveChatResponse(payload);
    let items = parsed.items;
    if (!items.length && !continuation) {
      try {
        const html = await fetchWatchPage(videoId, { fetchImpl, signal: request.signal });
        const embedded = extractEmbeddedLiveChatItems(html);
        if (embedded.length) items = embedded;
      } catch { /* optional */ }
    }
    cache.set(cacheKey, {
      ...session,
      continuation: parsed.continuation || session.continuation,
      at: now(),
    });
    return {
      items,
      nextPageToken: parsed.continuation || '',
      pollingIntervalMillis: parsed.timeoutMs,
      videoId: session.liveId || videoId,
      source: 'innertube',
    };
  }

  function seedSession(videoId, html, cacheKey = 'local') {
    const id = normalizeVideoId(videoId);
    if (!id) throw innerTubeError('invalid-request', 'A YouTube video id is required.', 400);
    const options = parseWatchPageOptions(html);
    const session = { ...options, liveId: options.liveId || id, at: now() };
    cache.set(`${String(cacheKey || 'local')}:${id}`, session);
    evictOldest(cache);
    return session;
  }

  return { poll, cache, seedSession };
}
