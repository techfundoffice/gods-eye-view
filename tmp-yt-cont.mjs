import { fetchWatchPage, fetchLiveChatPage, parseWatchPageOptions, messageRunsToText } from './src/youtubeInnerTubeChat.js';

const vid = '-VBcoE0jHQM';
const html = await fetchWatchPage(vid, { fetchImpl: fetch });
console.log('htmlBytes', html.length);

// Find all continuation-looking tokens near liveChat
const liveIdx = html.indexOf('liveChatRenderer');
console.log('liveChatRenderer idx', liveIdx);
const chunk = liveIdx >= 0 ? html.slice(liveIdx, liveIdx + 20000) : html.slice(0, 20000);

// Collect continuation objects with nearby keys
const re = /"continuation"\s*:\s*"([^"]{20,})"/g;
const found = [];
let m;
while ((m = re.exec(html)) && found.length < 30) {
  const start = Math.max(0, m.index - 120);
  const ctx = html.slice(start, m.index + 80).replace(/\s+/g, ' ');
  found.push({ token: m[1].slice(0, 40) + '…', len: m[1].length, ctx });
}
console.log('continuations', found.length);
for (const f of found.slice(0, 12)) console.log(JSON.stringify(f));

// Extract ytInitialData-ish messages from HTML if present
const msgRe = /"liveChatTextMessageRenderer"\s*:\s*\{/g;
let msgCount = 0;
while (msgRe.exec(html) && msgCount < 1000) msgCount++;
console.log('embedded textMessageRenderer count', msgCount);

// Try to parse author/message pairs roughly from first few
const sampleRe = /"liveChatTextMessageRenderer":\{"message":\{"runs":\[(.*?)\]\}.*?"authorName":\{"simpleText":"(.*?)"\}/gs;
let samples = [];
let sm;
while ((sm = sampleRe.exec(html)) && samples.length < 5) {
  samples.push({ runs: sm[1].slice(0, 120), author: sm[2] });
}
console.log('samples', samples);

// Dump raw get_live_chat response keys
const session = parseWatchPageOptions(html);
const payload = await fetchLiveChatPage({
  fetchImpl: fetch,
  apiKey: session.apiKey,
  clientVersion: session.clientVersion,
  continuation: session.continuation,
  liveId: vid,
});
console.log('payload top keys', Object.keys(payload || {}));
console.log('continuationContents keys', Object.keys(payload?.continuationContents || {}));
const lcc = payload?.continuationContents?.liveChatContinuation || {};
console.log('lcc keys', Object.keys(lcc));
console.log('actions len', (lcc.actions || []).length);
console.log('continuations', JSON.stringify(lcc.continuations || []).slice(0, 500));
// responseContext errors?
console.log('errors', JSON.stringify(payload?.responseContext?.errors || payload?.error || null)?.slice(0, 500));
console.log('trackingParams', Boolean(payload?.trackingParams));

// Try alternate continuation: timedContinuation vs reloadContinuationData from HTML
const timed = html.match(/"timedContinuationData"\s*:\s*\{"continuation"\s*:\s*"([^"]+)"/);
const inval = html.match(/"invalidationContinuationData"\s*:\s*\{"continuation"\s*:\s*"([^"]+)"/);
const reload = html.match(/"reloadContinuationData"\s*:\s*\{"continuation"\s*:\s*"([^"]+)"/);
console.log(JSON.stringify({
  timed: timed?.[1]?.slice(0, 40),
  inval: inval?.[1]?.slice(0, 40),
  reload: reload?.[1]?.slice(0, 40),
  used: session.continuation.slice(0, 40),
}));

for (const [name, token] of [['timed', timed?.[1]], ['inval', inval?.[1]], ['reload', reload?.[1]]]) {
  if (!token) continue;
  try {
    const p2 = await fetchLiveChatPage({
      fetchImpl: fetch,
      apiKey: session.apiKey,
      clientVersion: session.clientVersion,
      continuation: token,
      liveId: vid,
    });
    const acts = p2?.continuationContents?.liveChatContinuation?.actions || [];
    console.log(JSON.stringify({ try: name, actions: acts.length, keys: Object.keys(p2?.continuationContents?.liveChatContinuation || {}) }));
  } catch (e) {
    console.log(JSON.stringify({ try: name, err: e.message }));
  }
}
