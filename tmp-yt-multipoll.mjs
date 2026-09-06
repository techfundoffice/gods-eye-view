import {
  createYoutubeInnerTubeChat,
  fetchWatchPage,
  parseWatchPageOptions,
  fetchLiveChatPage,
  parseLiveChatResponse,
  renderersFromAction,
} from './src/youtubeInnerTubeChat.js';

const vid = '-VBcoE0jHQM';
const html = await fetchWatchPage(vid, { fetchImpl: fetch });
const session = parseWatchPageOptions(html);
console.log(JSON.stringify({ boot: { liveId: session.liveId, contLen: session.continuation.length, ver: session.clientVersion } }));

let cont = session.continuation;
for (let i = 0; i < 5; i++) {
  const payload = await fetchLiveChatPage({
    fetchImpl: fetch,
    apiKey: session.apiKey,
    clientVersion: session.clientVersion,
    continuation: cont,
    liveId: session.liveId || vid,
  });
  const cc = payload?.continuationContents?.liveChatContinuation || {};
  const actions = Array.isArray(cc.actions) ? cc.actions : [];
  const actionKeys = {};
  for (const a of actions) {
    for (const k of Object.keys(a || {})) actionKeys[k] = (actionKeys[k] || 0) + 1;
  }
  const parsed = parseLiveChatResponse(payload);
  // also count raw renderers
  let rendererCount = 0;
  for (const a of actions) rendererCount += renderersFromAction(a).length;
  console.log(JSON.stringify({
    i,
    actions: actions.length,
    actionKeys,
    rendererCount,
    items: parsed.items.length,
    sample: parsed.items.slice(0, 5).map((x) => ({
      a: x.authorDetails?.displayName,
      t: x.snippet?.displayMessage,
    })),
    timeoutMs: parsed.timeoutMs,
    nextLen: (parsed.continuation || '').length,
  }));
  cont = parsed.continuation || cont;
  await new Promise((r) => setTimeout(r, Math.min(parsed.timeoutMs || 2000, 3000)));
}

// Also hit homepage feed twice
async function hitFeed(label, contToken = '') {
  const q = contToken ? `?continuation=${encodeURIComponent(contToken)}` : '';
  const res = await fetch('http://127.0.0.1:5000/api/youtube/homepage-chat/feed' + q, {
    headers: { Accept: 'application/json' },
  });
  const d = await res.json();
  console.log(JSON.stringify({
    label,
    active: d.active,
    status: d.status,
    videoId: d.videoId,
    items: (d.items || []).length,
    sample: (d.items || []).slice(0, 5).map((x) => ({ a: x.author || x.authorHandle, t: x.text })),
    nextLen: (d.nextPageToken || '').length,
    err: d.error || null,
  }));
  return d;
}
const a = await hitFeed('feed1');
await new Promise((r) => setTimeout(r, 2500));
await hitFeed('feed2', a.nextPageToken || '');
