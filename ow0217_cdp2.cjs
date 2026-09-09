const fs = require('fs');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');

function get(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        try { resolve(JSON.parse(d)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => { req.destroy(new Error('timeout')); });
  });
}

(async () => {
  const dirs = fs.readdirSync('/tmp').filter((d) => d.startsWith('puppeteer_dev_chrome_profile-')).map((d) => path.join('/tmp', d));
  let port = null, profile = null;
  for (const d of dirs) {
    const p = path.join(d, 'DevToolsActivePort');
    if (!fs.existsSync(p)) continue;
    const cand = parseInt(fs.readFileSync(p, 'utf8').split('\n')[0], 10);
    try {
      await get('http://127.0.0.1:' + cand + '/json/version');
      port = cand; profile = d; break;
    } catch (e) {
      console.log('dead_profile', d, cand, String(e.message||e));
    }
  }
  if (!port) { console.error('NO_LIVE_CDP'); process.exit(1); }
  console.log('CDP_PORT', port, 'PROFILE', profile);
  const tabs = await get('http://127.0.0.1:' + port + '/json/list');
  const pages = tabs.filter((t) => t.type === 'page');
  console.log('PAGES', pages.map((t) => (t.url || '').slice(0, 90)));
  let page = pages.find((t) => (t.url || '').includes('127.0.0.1:5000'));
  if (!page) {
    // navigate about:blank tab if needed via Target - but first report
    console.error('NO_PAGE');
    process.exit(1);
  }

  const EVAL = "(() => {\n  const ap = window.__gevAutoPilot;\n  let visit = [];\n  try { visit = JSON.parse(localStorage.getItem('gev-auto-pilot-visit-log') || '[]'); } catch (e) {}\n  const st = typeof ap?.getState === 'function' ? ap.getState() : null;\n  const thread = (document.querySelector('#hermes-box-chat')?.innerText || '');\n  const primary = ['flights','satellites','earthquakes','cctv','scene','space-missions','thermal','firms','vessels','retro','radio','surveillance','traffic','anime','noir','environmental','snow','live-contacts','radar','military'];\n  const used = new Set((st?.recentGarnishIds || []).concat(visit.map(v => v.garnishId || v.garnish)).filter(Boolean));\n  const missing = primary.filter(g => !used.has(g));\n  const last = visit.slice(-1)[0];\n  const cloudy = thread.split(/\\n+/).filter(Boolean).slice(-12);\n  const startersEl = document.querySelector('.hermes-starter, .suggestion-pill, [data-starter], .hermes-starters, #hermes-box-starters');\n  const startersVis = !!(startersEl && startersEl.offsetParent !== null && (startersEl.innerText || '').trim().length > 0);\n  const skillsSel = document.querySelector('#hermes-box-skills-select, #hermes-skills, select');\n  const skills = (skillsSel && skillsSel.value) || '';\n  const place = (document.querySelector('#hud-place, #location-place, #hud-summary, #place-name, .hud-place, .hud-top-left')?.innerText || '').replace(/\\s+/g,' ').trim().slice(0,200);\n  const failNapping = (thread.match(/napping/gi)||[]).length;\n  const gapHits = [];\n  const re = /(.{0,40}(?:couldn.?t|could not|failed|unavailable|napping|Soft orbit|empty cam).{0,60})/gi;\n  let m; while ((m = re.exec(thread)) !== null) { gapHits.push(m[1].replace(/\\s+/g,' ').trim()); if (gapHits.length>8) break; }\n  const recent = visit.slice(-16).map(v => (v.cityId||v.city||'?') + '/' + (v.garnishId||v.garnish||'?'));\n  const sess = sessionStorage.getItem('gev:auto-pilot');\n  const cities = visit.map(v => v.cityId||v.city).filter(Boolean);\n  const counts = {};\n  for (const c of cities) counts[c]=(counts[c]||0)+1;\n  const repeats = Object.entries(counts).filter(([,n])=>n>=2).map(([c,n])=> c + 'x' + n).slice(0,12);\n  return {\n    url: location.href.slice(0,120),\n    running: !!(st && st.running),\n    ep: st && st.episode,\n    gen: st && st.generation,\n    isLeader: !!(st && st.isLeader),\n    sess, ageMs: Date.now() - ((last && last.at) || 0),\n    last: last || null, recent, used: [...used], missing, place, skills,\n    hasAp: !!ap, startersVis, cloudy, visitLen: visit.length,\n    failNapping, gapHits: gapHits.slice(-8), repeats,\n    phase: st && st.phase, mode: st && st.mode\n  };\n})()";

  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); setTimeout(() => rej(new Error('ws open timeout')), 20000); });
  let mid = 0;
  function cdp(method, params = {}, timeout = 40000) {
    const id = ++mid;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout ' + method)), timeout);
      function onMsg(raw) {
        let data; try { data = JSON.parse(raw); } catch { return; }
        if (data.id === id) {
          clearTimeout(t);
          ws.off('message', onMsg);
          resolve(data);
        }
      }
      ws.on('message', onMsg);
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  try {
    try { await cdp('Runtime.enable', {}, 8000); } catch (e) { console.error('Runtime.enable', e.message); }
    const r = await cdp('Runtime.evaluate', { expression: EVAL, returnByValue: true, awaitPromise: true }, 40000);
    if (r.error) { console.error('CDP_ERR', r.error); process.exit(2); }
    if (r.result && r.result.exceptionDetails) { console.error('EVAL_EX', JSON.stringify(r.result.exceptionDetails).slice(0,400)); process.exit(3); }
    console.log('SNAP', JSON.stringify(r.result && r.result.result && r.result.result.value));
  } finally {
    ws.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
