const http = require('http');
const fs = require('fs');
const WebSocket = require('ws');
const out = process.argv[2] || '/tmp/ap-ow1211-snap1.json';

function req(port, path) {
  return new Promise((resolve, reject) => {
    const r = http.get({ host: '127.0.0.1', port, path, timeout: 8000 }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => resolve(b));
    });
    r.on('error', reject);
    r.on('timeout', () => { r.destroy(); reject(new Error('timeout')); });
  });
}

(async () => {
  const profiles = fs.readdirSync('/tmp').filter((d) => d.startsWith('puppeteer_dev_chrome_profile-'))
    .map((d) => {
      const p = `/tmp/${d}/DevToolsActivePort`;
      if (!fs.existsSync(p)) return null;
      const lines = fs.readFileSync(p, 'utf8').trim().split(/\n/);
      return { d, port: Number(lines[0]), browserPath: lines[1], m: fs.statSync(p).mtimeMs };
    }).filter((x) => x && x.port);
  profiles.sort((a,b)=>b.m-a.m);
  let chosen = null;
  for (const c of profiles) {
    try {
      const v = await req(c.port, '/json/version');
      if (/Browser/.test(v)) { chosen = c; console.error('PORT', c.d, c.port, c.browserPath); break; }
    } catch {}
  }
  if (!chosen) throw new Error('NO_PORT');
  const ver = JSON.parse(await req(chosen.port, '/json/version'));
  const browserWs = (ver.webSocketDebuggerUrl || `ws://127.0.0.1:${chosen.port}${chosen.browserPath}`).replace('localhost','127.0.0.1');
  console.error('BROWSER_WS', browserWs);
  const ws = new WebSocket(browserWs, { handshakeTimeout: 20000 });
  await new Promise((res,rej)=>{ws.once('open',res); ws.once('error',rej);});
  let id=0; const pending=new Map();
  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
    } catch {}
  });
  function cdp(method, params={}, sessionId=null, timeoutMs=30000) {
    const my=++id;
    return new Promise((resolve,reject)=>{
      const t=setTimeout(()=>{pending.delete(my); reject(new Error('timeout '+method));}, timeoutMs);
      pending.set(my,(msg)=>{clearTimeout(t); pending.delete(my); resolve(msg);});
      const payload={id:my, method, params};
      if (sessionId) payload.sessionId=sessionId;
      ws.send(JSON.stringify(payload));
    });
  }
  const targets = await cdp('Target.getTargets');
  const list = (targets.result && targets.result.targetInfos) || [];
  console.error('TARGETS', list.map(t=>[t.type, (t.url||'').slice(0,100), t.targetId.slice(0,8)]));
  let page = list.find(t => t.type==='page' && /5000|janeway/.test(t.url||''));
  if (!page) page = list.find(t => t.type==='page');
  if (!page) throw new Error('NO_PAGE_TARGET');
  const attached = await cdp('Target.attachToTarget', { targetId: page.targetId, flatten: true });
  const sessionId = attached.result && attached.result.sessionId;
  console.error('SESSION', sessionId, page.url);
  await cdp('Runtime.enable', {}, sessionId);
  // wait for AP
  for (let i=0;i<12;i++) {
    const r = await cdp('Runtime.evaluate', { expression: `({href:location.href,hasAp:!!window.__gevAutoPilot,ready:document.readyState})`, returnByValue:true }, sessionId);
    const v = r.result && r.result.result && r.result.result.value;
    console.error('tick', i, v);
    if (v && /5000|janeway/.test(v.href||'') && v.hasAp) break;
    if (v && !/5000|janeway/.test(v.href||'')) {
      await cdp('Page.enable', {}, sessionId).catch(()=>{});
      await cdp('Page.navigate', { url: 'http://127.0.0.1:5000/' }, sessionId).catch((e)=>console.error('nav', e.message));
      await new Promise(r=>setTimeout(r,5000));
      continue;
    }
    await new Promise(r=>setTimeout(r,2000));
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
    const gapHits=[]; const re=/(.{0,40}(?:couldn.?t|failed|unavailable|napping|Soft orbit|empty cam).{0,60})/gi; let m; while((m=re.exec(thread))!=null){gapHits.push(m[1].replace(/\\s+/g,' ').trim()); if(gapHits.length>10) break}
    let softStarted=false;
    if (ap && typeof ap.start==='function' && !(st&&st.running)) { try { ap.start(); softStarted=true; } catch(e) {} }
    const st2 = typeof ap?.getState==='function'?ap.getState():st;
    return {
      url: location.href.slice(0,180), hasAp:!!ap, running:!!(st2&&st2.running), softStarted,
      isRunning: typeof ap?.isRunning==='function'?ap.isRunning():null,
      ep:st2&&st2.episode, gen:st2&&st2.generation, isLeader:!!(st2&&st2.isLeader),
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
  const r = await cdp('Runtime.evaluate', { expression: EVAL, returnByValue: true, awaitPromise: true }, sessionId, 45000);
  ws.close();
  const val = r.result && r.result.result && r.result.result.value;
  fs.writeFileSync(out, JSON.stringify(val, null, 2));
  console.log('WROTE', out, val && {url:val.url, running:val.running, softStarted:val.softStarted, visitLen:val.visitLen, ep:val.ep, hasAp:val.hasAp, starters:val.starters, sess:val.sess});
})().catch((e)=>{console.error('FAIL', e); process.exit(1);});
