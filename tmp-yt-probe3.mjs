import { createYoutubeInnerTubeChat, parseWatchPageOptions } from './src/youtubeInnerTubeChat.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

async function probe(vid) {
  console.log('\n===' + vid + '===');
  const watchUrl = 'https://www.youtube.com/watch?v=' + vid + '&hl=en';
  try {
    const res = await fetch(watchUrl, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      redirect: 'follow',
    });
    const html = await res.text();
    console.log(JSON.stringify({
      kind: 'watch',
      status: res.status,
      final: res.url,
      bytes: html.length,
      key: /INNERTUBE_API_KEY/.test(html),
      liveChat: /liveChatRenderer/.test(html),
      consent: /consent|Before you continue/i.test(html),
      replay: /"isReplay"\s*:\s*true/.test(html),
    }));
  } catch (e) {
    console.log('watch_fail', e.message);
  }

  const chatUrl = 'https://www.youtube.com/live_chat?v=' + vid + '&is_popout=1';
  try {
    const res = await fetch(chatUrl, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      redirect: 'follow',
    });
    const html = await res.text();
    const info = {
      kind: 'live_chat',
      status: res.status,
      bytes: html.length,
      key: /INNERTUBE_API_KEY/.test(html),
      cont: /"continuation"/.test(html),
      liveChatRenderer: /liveChatRenderer/.test(html),
    };
    if (info.key) {
      try {
        const opts = parseWatchPageOptions(html);
        info.parseOk = true;
        info.contLen = (opts.continuation || '').length;
        info.clientVersion = opts.clientVersion;
      } catch (e) {
        info.parseOk = false;
        info.parseErr = (e.kind || '') + ' ' + e.message;
      }
    }
    console.log(JSON.stringify(info));
  } catch (e) {
    console.log('live_chat_fail', e.message);
  }

  try {
    const chat = createYoutubeInnerTubeChat();
    const r = await chat.poll({ videoId: vid, cacheKey: 'p-' + vid });
    console.log(JSON.stringify({
      kind: 'poll',
      count: r.items.length,
      sample: r.items.slice(0, 5).map((i) => ({
        a: i.authorDetails?.displayName,
        t: i.snippet?.displayMessage,
      })),
    }));
  } catch (e) {
    console.log(JSON.stringify({ kind: 'poll_err', k: e.kind, m: e.message, s: e.status }));
  }
}

await probe('-VBcoE0jHQM');
await probe('DsBdp-x13UM');
