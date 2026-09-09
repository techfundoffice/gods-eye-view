const fs = require('fs');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');
function get(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.setTimeout(4000, () => req.destroy(new Error('timeout')));
  });
}
(async () => {
  const dirs = fs.readdirSync('/tmp').filter((d) => d.startsWith('puppeteer_dev_chrome_profile-')).map((d) => path.join('/tmp', d));
  let port = null, profile = null;
  for (const d of dirs) {
    const p = path.join(d, 'DevToolsActivePort');
    if (!fs.existsSync(p)) continue;
    const cand = parseInt(fs.readFileSync(p, 'utf8').split('\n')[0], 10);
    try { await get('http://127.0.0.1:' + cand + '/json/version'); port = cand; profile = d; break; } catch {}
  }
  if (!port) { console.error('NO_LIVE_CDP'); process.exit(1); }
  console.log('CDP_PORT', port, profile);
  const tabs = await get('http://127.0.0.1:' + port + '/json/list');
  const page = tabs.find((t) => t.type === 'page' && (t.url || '').includes('127.0.0.1:5000'));
  if (!page) { console.error('NO_PAGE'); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); setTimeout(() => rej(new Error('open')), 10000); });
  let mid = 0;
  function cdp(method, params, timeout) {
    const id = ++mid;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout ' + method)), timeout);
      function onMsg(raw) {
        let data; try { data = JSON.parse(raw); } catch { return; }
        if (data.id === id) { clearTimeout(t); ws.off('message', onMsg); resolve(data); }
      }
      ws.on('message', onMsg);
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  const expr = `(() => { const ap=window.__gevAutoPilot; const st=ap&&ap.getState&&ap.getState(); let visit=[]; try{visit=JSON.parse(localStorage.getItem('gev-auto-pilot-visit-log')||'[]');}catch(e){} const last=visit.slice(-1)[0]; return {running:!!(st&&st.running),ep:st&&st.episode,gen:st&&st.generation,isLeader:!!(st&&st.isLeader),phase:st&&st.phase,sess:sessionStorage.getItem('gev:auto-pilot'),visitLen:visit.length,recent:visit.slice(-8).map(v=>(v.cityId||v.city||'?')+'/'+(v.garnishId||v.garnish||'?')),ageMs:Date.now()-((last&&last.at)||0),last:last||null}; })()`;
  try {
    const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true }, 15000);
    console.log('SNAP', JSON.stringify(r.result && r.result.result && r.result.result.value));
  } catch (e) {
    console.error('EVAL_FAIL', e.message);
    // attempt soft restart if AP object exists via quick call
    try {
      const r2 = await cdp('Runtime.evaluate', { expression: '!!(window.__gevAutoPilot&&window.__gevAutoPilot.getState&&window.__gevAutoPilot.getState().running)', returnByValue: true }, 8000);
      console.log('RUNNING_ONLY', JSON.stringify(r2.result && r2.result.result && r2.result.result.value));
    } catch (e2) { console.error('RUNNING_FAIL', e2.message); }
  } finally { ws.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
