import { createYoutubeInnerTubeChat, parseWatchPageOptions, fetchWatchPage, extractEmbeddedLiveChatItems } from './src/youtubeInnerTubeChat.js';
const vid = '-VBcoE0jHQM';
const html = await fetchWatchPage(vid, { fetchImpl: fetch });
const opts = parseWatchPageOptions(html);
console.log(JSON.stringify({ liveId: opts.liveId, contPrefix: opts.continuation.slice(0, 24), embedded: extractEmbeddedLiveChatItems(html).map(i => ({a:i.authorDetails.displayName,t:i.snippet.displayMessage})) }));
const r = await createYoutubeInnerTubeChat().poll({ videoId: vid, cacheKey: 'v4-' + Date.now() });
console.log(JSON.stringify({ count: r.items.length, sample: r.items.slice(0, 8).map(i => ({a:i.authorDetails?.displayName,t:i.snippet?.displayMessage})) }));
const feed = await (await fetch('http://127.0.0.1:5000/api/youtube/homepage-chat/feed')).json();
console.log(JSON.stringify({ active: feed.active, items: (feed.items||[]).length, sample: (feed.items||[]).slice(0,8).map(x => ({a:x.author||x.authorHandle,t:x.text})) }));
