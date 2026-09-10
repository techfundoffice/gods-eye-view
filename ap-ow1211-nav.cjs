const http = require('http');
const fs = require('fs');
const WebSocket = require('ws');
const out = process.argv[2] || '/tmp/ap-ow1211-snap1.json';
const targetUrl = process.env.GEV_URL || 'http://127.0.0.1:5000/';
function get(port, path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, timeout: 5000 }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => resolve(b));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}
(async () => {
  const portFile = fs.readdirSync('/tmp').filter((d) => d.startsWith('puppeteer_dev_chrome_profile-'))
    .map((d) => `/tmp/${d}/DevToolsActivePort`)
    .filter((p) => fs.existsSync(p))
    .map((p) => ({ p, m: fs.statSync(p).mtimeMs, port: Number(fs.readFileSync(p, 'utf8').split(/\n/)[0]) }))
    .filter((x) => x.port > 0)
    .sort((a, b) => b.m - a.m);
  let port = null;
  for (const c of portFile) {
    try {
      const body = await get(c.port, '/json/version');
      if (/Browser/.test(body)) { port = c.port; console.error('PORT', c.p, port); break; }
    } catch {}
  }
  if (!port) throw new Error('NO_PORT');
  const tabs = JSON.parse(await get(port, '/json/list'));
  console.error('TABS', tabs.map((t) => [t.type, (t.url || '').slice(0, 80)]));
  let page = tabs.find((t) => t.type === 'page' && /5000|janeway/.test(t.url || '')) || tabs.find((t) => t.type === 'page');
  if (!page) throw new Error('NO_PAGE');
  const ws = new WebSocket(page.webSocketDebuggerUrl.replace('localhost', '127.0.0.1'), { handshakeTimeout: 15000 });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  let id = 0;
  const pending = new Map();
  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
    } catch {}
  });
  function cdp(method, params = {}, timeoutMs = 30000) {
    const my = ++id;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { pending.delete(my); reject(new Error('timeout ' + method)); }, timeoutMs);
      pending.set(my, (msg) => { clearTimeout(t); pending.delete(my); resolve(msg); });
      ws.send(JSON.stringify({ id: my, method, params }));
    });
  }
  // Enable domains without awaiting forever
  cdp('Runtime.enable', {}, 5000).catch((e) => console.error('Runtime.enable', e.message));
  cdp('Page.enable', {}, 5000).catch((e) => console.error('Page.enable', e.message));
  await new Promise((r) => setTimeout(r, 500));
  if (!/5000|janeway/.test(page.url || '')) {
    console.error('NAVIGATE', targetUrl);
    const nav = await cdp('Page.navigate', { url: targetUrl }, 20000);
    console.error('nav', JSON.stringify(nav.result || nav.error || nav).slice(0, 200));
    // wait load
    await new Promise((r) => setTimeout(r, 12000));
  }
  const EVAL = `(() => {
    const ap = window.__gevAutoPilot;
    let visit=[]; try{visit=JSON.parse(localStorage.getItem('gev-auto-pilot-visit-log')||'[]')}catch(e){}
    const st = typeof ap?.getState==='function'?ap.getState():null;
    const thread=(document.querySelector('#hermes-box-chat')?.innerText||'');
    const expected=["flights","satellites","earthquakes","cctv","scene","space-missions","thermal","firms","vessels","retro","radio","surveillance","traffic","anime","noir","environmental","snow","normal","live-contacts","radar","rainviewer","military","layers"];
    const used=new Set((st?.recentGarnishIds||[]).concat(visit.map(v=>v.garnishId||v.garnish)).filter(Boolean));
    const missing=expected.filter(g=>!used.has(g));
    const last=visit.slice(-1)[0];
    const hops=[]; for(let i=1;i<visit.length;i++){const a=visit[i-1].at,b=visit[i].at; if(a&&b) hops.push((b-a)/1000)} hops.sort((x,y)=>x-y);
    const medianHop=hops.length?hops[Math.floor(hops.length/2)]:null;
    const garnishCounts={}; for(const v of visit){const g=v.garnishId||v.garnish; if(g) garnishCounts[g]=(garnishCounts[g]||0)+1}
    const startersEl=document.querySelector('.hermes-starter,.suggestion-pill,[data-starter],.hermes-starters,#hermes-box-starters');
    const starters=!!(startersEl&&startersEl.offsetParent!==null&&(startersEl.innerText||'').trim());
    const gapHits=[]; const re=/( .{0,40}(?:couldn.?t|failed|unavailable|napping|Soft orbit|empty cam).{0,60})/gi; let m; while((m=re.exec(thread))!=null){gapHits.push(m[1].replace(/\\s+/g,' ').trim()); if(gapHits.length>10) break}
    return {
      url: location.href.slice(0,180), hasAp:!!ap, running:!!(st&&st.running),
      isRunning: typeof ap?.isRunning==='function'?ap.isRunning():null,
      ep:st&&st.episode, gen:st&&st.generation, isLeader:!!(st&&st.isLeader),
      sess: sessionStorage.getItem('gev:auto-pilot'), starters,
      ageMs: Date.now()-((last&&last.at)||0), lastVisit:last||null,
      recent: visit.slice(-16).map(v=>(v.cityId||v.city||'?')+'/'+(v.garnishId||v.garnish||'?')),
      visitLen: visit.length, missingGarnishes: missing, garnishCounts, medianHop,
      last12hop_s: hops.slice(-12),
      failNapping:(thread.match(/napping/gi)||[]).length,
      softOrbit:(thread.match(/Soft orbit/gi)||[]).length,
      gapHits, place:(document.querySelector('#hud-place,#hud-summary,.hud-place')?.innerText||'').replace(/\\s+/g,' ').trim().slice(0,240),
      lastCloudy: thread.split(/\\n+/).filter(Boolean).slice(-20),
      openingCount:(thread.match(/Opening over/gi)||[]).length,
      weatherCount:(thread.match(/Live weather/gi)||[]).length,
      streetCount:(thread.match(/Street thumbs|Street-level|Shoes on the ground/gi)||[]).length,
      observedAt: Date.now(),
    };
  })()`;
  const r = await cdp('Runtime.evaluate', { expression: EVAL, returnByValue: true, awaitPromise: true }, 30000);
  ws.close();
  if (r.error) { console.error(r); process.exit(2); }
  const val = r.result && r.result.result && r.result.result.value;
  if (val && val.exceptionDetails) { console.error(val); process.exit(3); }
  // soft-start AP if needed
  if (val && val.hasAp && !val.running) {
    console.error('SOFT_START');
    // reopen? already closed - note in output
    val._needsStart = true;
  }
  fs.writeFileSync(out, JSON.stringify(val, null, 2));
  console.log('WROTE', out, val && { running: val.running, visitLen: val.visitLen, ep: val.ep, url: val.url, starters: val.starters });
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
