import { createYoutubeInnerTubeChat } from './src/youtubeInnerTubeChat.js';
const chat = createYoutubeInnerTubeChat();
for (const vid of ['-VBcoE0jHQM', 'DsBdp-x13UM']) {
  try {
    const r = await chat.poll({ videoId: vid, cacheKey: 'verify-' + vid });
    console.log(JSON.stringify({
      vid,
      count: r.items.length,
      sample: r.items.slice(0, 8).map((i) => ({
        a: i.authorDetails?.displayName,
        t: i.snippet?.displayMessage,
      })),
    }));
  } catch (e) {
    console.log(JSON.stringify({ vid, err: e.kind, msg: e.message, status: e.status }));
  }
}
