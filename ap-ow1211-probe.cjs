const fs = require('fs');
const http = require('http');
const { execSync } = require('child_process');
const WebSocket = require('ws');

const out = process.argv[2] || '/tmp/ap-ow1211-snap.json';

function httpGet(port, path, timeoutMs=2500) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, timeout: timeoutMs }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

async function discoverPort() {
  const cands = new Set();
  for (const d of fs.readdirSync('/tmp')) {
    if (!d.startsWith('puppeteer_dev_chrome_profile-')) continue;
    const p = `/tmp/${d}/DevToolsActivePort`;
    if (!fs.existsSync(p)) continue;
    const first = fs.readFileSync(p, 'utf8').split(/\r?\n/)[0].trim();
    if (/^\d+$/.test(first)) cands.add(Number(first));
  }
  try {
    const ss = execSync("ss -ltn 2>/dev/null | awk '{print $4}'", { encoding: 'utf8' });
    for (const line of ss.split(/\n/)) {
      const m = line.match(/:(\d+)$/);
      if (m) {
        const n = Number(m[1]);
        if (n > 30000 && n < 65000) cands.add(n);
      }
    }
  } catch {}
  const envP = Number(String(process.env.GEV_CDP_PORT || '').replace(/[^0-9]/g, '') || 0);
  if (envP) cands.add(envP);
  console.error('CANDS', [...cands]);
  for (const port of cands) {
    try {
      const r = await httpGet(port, '/json/version', 1500);
      if (r.status === 200 && /webSocketDebuggerUrl|Browser/.test(r.body)) {
        console.error('LIVE_PORT', port);
        return port;
      }
    } catch {}
  }
  throw new Error('NO_LIVE_CDP');
}

const EVAL = `(() => {
  const ap = window.__gevAutoPilot;
  let visit = [];
  try { visit = JSON.parse(localStorage.getItem('gev-auto-pilot-visit-log') || '[]'); } catch (e) {}
  const st = typeof ap?.getState === 'function' ? ap.getState() : null;
  const thread = (document.querySelector('#hermes-box-chat')?.innerText || '');
  const expected = ["flights","satellites","earthquakes","cctv","scene","space-missions","thermal","firms","vessels","retro","radio","surveillance","traffic","anime","noir","environmental","snow","normal","live-contacts","radar","rainviewer","military","layers"];
  const used = new Set((st?.recentGarnishIds || []).concat(visit.map(v => v.garnishId || v.garnish)).filter(Boolean));
  const missing = expected.filter(g => !used.has(g));
  const last = visit.slice(-1)[0];
  const hops = [];
  for (let i=1;i<visit.length;i++) {
    const a=visit[i-1].at, b=visit[i].at;
    if (a&&b) hops.push((b-a)/1000);
  }
  hops.sort((x,y)=>x-y);
  const medianHop = hops.length ? hops[Math.floor(hops.length/2)] : null;
  const cloudy = Array.from(document.querySelectorAll('#hermes-box-chat .bubble, #hermes-box-chat [data-role], #hermes-box-chat .msg, #hermes-box-chat .hermes-msg, #hermes-box-chat li, #hermes-box-chat p'))
    .map(el => (el.innerText||'').trim()).filter(Boolean);
  const lastCloudy = (cloudy.length ? cloudy : thread.split(/\\n+/)).filter(Boolean).slice(-40);
  const startersEl = document.querySelector('.hermes-starter, .suggestion-pill, [data-starter], .hermes-starters, #hermes-box-starters');
  const startersVisible = !!(startersEl && startersEl.offsetParent !== null && (startersEl.innerText || '').trim().length > 0);
  const garnishCounts = {};
  for (const v of visit) {
    const g = v.garnishId || v.garnish;
    if (g) garnishCounts[g] = (garnishCounts[g]||0)+1;
  }
  const failNapping = (thread.match(/napping/gi)||[]).length;
  const softOrbit = (thread.match(/Soft orbit/gi)||[]).length;
  const stillSettling = (thread.match(/still settling|stillSettling/gi)||[]).length;
  const gapHits = [];
  const re = /(.{0,40}(?:couldn.?t|could not|failed|unavailable|napping|Soft orbit|empty cam).{0,60})/gi;
  let m; while ((m = re.exec(thread)) !== null) { gapHits.push(m[1].replace(/\\s+/g,' ').trim()); if (gapHits.length>12) break; }
  const recent = visit.slice(-16).map(v => (v.cityId||v.city||'?') + '/' + (v.garnishId||v.garnish||'?'));
  const cities = visit.slice(-20).map(v => v.cityId||v.city);
  const repeats = cities.filter((c,i)=> cities.indexOf(c)!==i);
  const place = (document.querySelector('#hud-place, #location-place, #hud-summary, #place-name, .hud-place, .hud-top-left')?.innerText || '').replace(/\\s+/g,' ').trim().slice(0,240);
  return {
    url: location.href.slice(0,180),
    hasAp: !!ap,
    running: !!(st && st.running),
    isRunning: typeof ap?.isRunning === 'function' ? ap.isRunning() : null,
    ep: st && st.episode,
    gen: st && st.generation,
    isLeader: !!(st && st.isLeader),
    sess: sessionStorage.getItem('gev:auto-pilot'),
    starters: startersVisible,
    ageMs: Date.now() - ((last && last.at) || 0),
    lastVisit: last || null,
    recent,
    visitLen: visit.length,
    missingGarnishes: missing,
    garnishCounts,
    medianHop,
    last12hop_s: hops.slice(-12),
    failNapping, softOrbit, stillSettling,
    gapHits: gapHits.slice(-10),
    repeatRecent: [...new Set(repeats)],
    place,
    lastCloudy: lastCloudy.slice(-30),
    bubbleCount: cloudy.length || null,
    openingCount: (thread.match(/Opening over/gi)||[]).length,
    weatherCount: (thread.match(/Live weather/gi)||[]).length,
    streetCount: (thread.match(/Street thumbs|Street-level|Shoes on the ground/gi)||[]).length,
    observedAt: Date.now(),
  };
})()`;

(async () => {
  const port = await discoverPort();
  const tabs = JSON.parse((await httpGet(port, '/json/list', 8000)).body);
  const pages = tabs.filter((t) => t.type === 'page');
  for (const t of pages) console.error('TAB', (t.url || '').slice(0, 140));
  let page = pages.find((t) => (t.url || '').includes('127.0.0.1:5000'));
  if (!page) page = pages.find((t) => (t.url || '').includes('janeway.replit.dev') && !(t.url || '').toLowerCase().includes('youtube'));
  if (!page) page = pages[0];
  if (!page) throw new Error('NO_PAGE');
  console.error('TARGET', page.id, (page.url || '').slice(0, 160));
  const wsurl = page.webSocketDebuggerUrl.replace('localhost', '127.0.0.1');
  const ws = new WebSocket(wsurl, { handshakeTimeout: 15000 });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  let nextId = 1;
  function cdp(method, params) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('cdp timeout ' + method)), 25000);
      const onMsg = (data) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.id === id) { clearTimeout(t); ws.off('message', onMsg); resolve(msg); }
        } catch {}
      };
      ws.on('message', onMsg);
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  await cdp('Runtime.enable');
  const r = await cdp('Runtime.evaluate', { expression: EVAL, returnByValue: true, awaitPromise: true });
  ws.close();
  if (r.error) { console.error(r); process.exit(2); }
  const val = r.result && r.result.result && r.result.result.value;
  fs.writeFileSync(out, JSON.stringify(val, null, 2));
  console.log('WROTE', out, 'keys', val && Object.keys(val).length);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
