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
    req.setTimeout(5000, () => req.destroy(new Error('timeout')));
  });
}
(async () => {
  const dirs = fs.readdirSync('/tmp').filter((d) => d.startsWith('puppeteer_dev_chrome_profile-')).map((d) => path.join('/tmp', d));
  let port = null;
  for (const d of dirs) {
    const p = path.join(d, 'DevToolsActivePort');
    if (!fs.existsSync(p)) continue;
    const cand = parseInt(fs.readFileSync(p, 'utf8').split('\n')[0], 10);
    try { await get('http://127.0.0.1:' + cand + '/json/version'); port = cand; console.log('PROFILE', d, cand); break; } catch {}
  }
  if (!port) { console.error('NO_CDP'); process.exit(1); }
  const tabs = await get('http://127.0.0.1:' + port + '/json/list');
  const page = tabs.find((t) => t.type === 'page' && (t.url || '').includes('127.0.0.1:5000'))
    || tabs.find((t) => t.type === 'page');
  if (!page) { console.error('NO_PAGE'); process.exit(1); }
  console.log('PAGE', (page.url||'').slice(0,100));
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); setTimeout(() => rej(new Error('open')), 15000); });
  let mid = 0;
  const pending = new Map();
  ws.on('message', (raw) => {
    let data; try { data = JSON.parse(raw); } catch { return; }
    if (data.id && pending.has(data.id)) {
      const { resolve } = pending.get(data.id);
      pending.delete(data.id);
      resolve(data);
    }
  });
  function cdp(method, params = {}, timeout = 60000) {
    const id = ++mid;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { pending.delete(id); reject(new Error('timeout ' + method)); }, timeout);
      pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); } });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  await cdp('Page.enable', {}, 10000);
  console.log('reloading');
  // hard reload
  await cdp('Page.reload', { ignoreCache: true }, 30000);
  // wait for load event with timeout
  await new Promise((resolve) => {
    const t = setTimeout(resolve, 25000);
    function onMsg(raw) {
      let data; try { data = JSON.parse(raw); } catch { return; }
      if (data.method === 'Page.loadEventFired') { clearTimeout(t); ws.off('message', onMsg); resolve(); }
    }
    ws.on('message', onMsg);
  });
  console.log('load_done_or_timeout');
  // navigate explicitly if needed
  if (!(page.url || '').includes('5000')) {
    await cdp('Page.navigate', { url: 'http://127.0.0.1:5000/?locw=ow0217' }, 30000);
    await new Promise((r) => setTimeout(r, 15000));
  }
  // poll for __gevAutoPilot and start
  for (let i = 0; i < 20; i++) {
    try {
      const r = await cdp('Runtime.evaluate', {
        expression: `(() => {
          const ap = window.__gevAutoPilot;
          if (!ap) return { hasAp:false };
          try { sessionStorage.setItem('gev:auto-pilot','on'); } catch(e) {}
          if (typeof ap.start === 'function' && !(ap.getState && ap.getState().running)) {
            ap.start({ source: 'overwatch-0217' });
          }
          const st = ap.getState ? ap.getState() : null;
          let visit=[]; try{visit=JSON.parse(localStorage.getItem('gev-auto-pilot-visit-log')||'[]');}catch(e){}
          return { hasAp:true, running:!!(st&&st.running), ep:st&&st.episode, gen:st&&st.generation, isLeader:!!(st&&st.isLeader), sess:sessionStorage.getItem('gev:auto-pilot'), visitLen:visit.length, recent:visit.slice(-6).map(v=>(v.cityId||v.city||'?')+'/'+(v.garnishId||v.garnish||'?')) };
        })()`,
        returnByValue: true
      }, 12000);
      const val = r.result && r.result.result && r.result.result.value;
      console.log('TRY', i, JSON.stringify(val));
      if (val && val.running) { console.log('AP_OK'); break; }
    } catch (e) {
      console.log('TRY_FAIL', i, e.message);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  ws.close();
})().catch((e) => { console.error(e); process.exit(1); });
