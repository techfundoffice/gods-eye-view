const http=require('http');
const fs=require('fs');
const path=require('path');
const WebSocket=require('/home/runner/workspace/node_modules/ws');

function req(port,p){return new Promise((resolve,reject)=>{
  const r=http.get({host:'127.0.0.1',port,path:p,timeout:8000},res=>{let b='';res.on('data',d=>b+=d);res.on('end',()=>resolve(b));});
  r.on('error',reject); r.on('timeout',()=>{r.destroy();reject(new Error('timeout'));});
});}

const EXPR = `(() => {
  const ap = window.__gevAutoPilot || null;
  const st = ap && typeof ap.getStatus === 'function' ? ap.getStatus() : (ap && ap.status) || null;
  const visitRaw = localStorage.getItem('gev-auto-pilot-visit-log') || localStorage.getItem('gev:auto-pilot:visitLog') || '';
  let visits = [];
  try { visits = JSON.parse(visitRaw || '[]'); } catch(e) {}
  if (!Array.isArray(visits)) visits = [];
  const garnishCounts = {};
  const recent = [];
  for (const v of visits.slice(-40)) {
    const g = v.garnish || v.mode || v.layer || '?';
    garnishCounts[g] = (garnishCounts[g]||0)+1;
    recent.push((v.city||v.place||v.label||'?') + '/' + g);
  }
  const starters = !!(document.querySelector('#hermes-box-starters, .hermes-starters, [data-gev-starters]') ||
    (document.body && /What can I help/i.test(document.body.innerText||'') && !(ap&&ap.running)));
  const bubbles = Array.from(document.querySelectorAll('#hermes-box-chat .bubble, #hermes-box-chat [data-role], .hermes-msg')).slice(-8).map(el => (el.innerText||'').slice(0,120));
  const sess = sessionStorage.getItem('gev:auto-pilot') || sessionStorage.getItem('gev-auto-pilot') || localStorage.getItem('gev:auto-pilot') || null;
  return {
    href: location.href,
    title: document.title,
    ready: document.readyState,
    hasAp: !!ap,
    running: !!(st && (st.running===true || ap.running===true)),
    isLeader: !!(st && st.isLeader),
    gen: st && (st.generation ?? st.gen),
    ep: st && (st.episode ?? st.ep),
    visitLen: visits.length,
    ageMs: st && (st.ageMs ?? st.visitAgeMs ?? st.currentAgeMs),
    phase: st && (st.phase || st.traveling || st.state),
    current: st && (st.current || st.destination || st.city),
    sess,
    startersVis: starters,
    recent: recent.slice(-20),
    garnishCounts,
    gapHits: (st && st.gaps) || bubbles.filter(t=>/skip|empty cam|napping|soft orbit/i.test(t)).slice(0,8),
    bubbles,
    statusKeys: st ? Object.keys(st).slice(0,40) : [],
    rawStatus: st
  };
})()`;

(async()=>{
  const outPath = process.argv[2] || '/tmp/ap-ow1211-snap.json';
  const port = +(fs.readFileSync('/tmp/ow1211-cdp.port','utf8').trim());
  const ver = JSON.parse(await req(port,'/json/version'));
  const list = JSON.parse(await req(port,'/json/list'));
  let page = list.find(t=>t.type==='page' && /5000/.test(t.url||'')) || list.find(t=>t.type==='page' && !/about:blank/.test(t.url||'')) || list.find(t=>t.type==='page');
  console.error('PAGE', page && page.url, 'WS', ver.webSocketDebuggerUrl);
  const ws = new WebSocket((page && page.webSocketDebuggerUrl || ver.webSocketDebuggerUrl).replace('localhost','127.0.0.1'), {handshakeTimeout:20000});
  await new Promise((res,rej)=>{ws.once('open',res);ws.once('error',rej);});
  let id=0; const pending=new Map();
  ws.on('message', data=>{ try{ const msg=JSON.parse(data.toString()); if(msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);}catch{} });
  const cdp=(method,params={},timeoutMs=120000)=>new Promise((resolve,reject)=>{
    const my=++id; const t=setTimeout(()=>{pending.delete(my);reject(new Error('timeout '+method));},timeoutMs);
    pending.set(my, msg=>{clearTimeout(t);pending.delete(my);resolve(msg);});
    ws.send(JSON.stringify({id:my,method,params}));
  });

  // If blank, navigate
  if(!page || /about:blank/.test(page.url||'')){
    console.error('NAVIGATE');
    await cdp('Page.enable',{},30000).catch(()=>{});
    await cdp('Page.navigate',{url:'http://127.0.0.1:5000/'},60000);
    await new Promise(r=>setTimeout(r,8000));
    const list2 = JSON.parse(await req(port,'/json/list'));
    page = list2.find(t=>t.type==='page' && /5000/.test(t.url||'')) || page;
  }

  // Prefer page-target websocket if available
  let evalWs = ws;
  if (page && page.webSocketDebuggerUrl) {
    const pws = new WebSocket(page.webSocketDebuggerUrl.replace('localhost','127.0.0.1'), {handshakeTimeout:20000});
    await new Promise((res,rej)=>{pws.once('open',res);pws.once('error',rej);});
    let id2=0; const pending2=new Map();
    pws.on('message', data=>{ try{ const msg=JSON.parse(data.toString()); if(msg.id && pending2.has(msg.id)) pending2.get(msg.id)(msg);}catch{} });
    const pcdp=(method,params={},timeoutMs=120000)=>new Promise((resolve,reject)=>{
      const my=++id2; const t=setTimeout(()=>{pending2.delete(my);reject(new Error('timeout '+method));},timeoutMs);
      pending2.set(my, msg=>{clearTimeout(t);pending2.delete(my);resolve(msg);});
      pws.send(JSON.stringify({id:my,method,params}));
    });
    try {
      await pcdp('Runtime.enable',{},20000);
      const r = await pcdp('Runtime.evaluate',{expression:EXPR, returnByValue:true, awaitPromise:true},90000);
      const v = r.result && r.result.result && r.result.result.value;
      const out = {ts:Date.now(), port, url: page && page.url, ...v, evalError: r.result && r.result.exceptionDetails};
      fs.writeFileSync(outPath, JSON.stringify(out,null,2));
      console.log(JSON.stringify({ok:true, running:v&&v.running, visitLen:v&&v.visitLen, ep:v&&v.ep, path:outPath}));
      // soft start if needed
      if (v && v.hasAp && !v.running) {
        console.error('SOFT_START');
        await pcdp('Runtime.evaluate',{expression:'window.__gevAutoPilot && window.__gevAutoPilot.start && window.__gevAutoPilot.start()', returnByValue:true},60000);
      }
      pws.close(); ws.close();
      return;
    } catch(e) {
      console.error('PAGE_WS_FAIL', e.message);
      try{pws.close()}catch{}
    }
  }

  // Fallback: browser WS + attachToTarget
  const targets = await cdp('Target.getTargets',{},30000);
  const ti = (targets.result.targetInfos||[]).find(t=>t.type==='page'&&/5000/.test(t.url||'')) || (targets.result.targetInfos||[]).find(t=>t.type==='page');
  const att = await cdp('Target.attachToTarget',{targetId:ti.targetId, flatten:true},30000);
  const sid = att.result.sessionId;
  const scdp=(method,params={},timeoutMs=120000)=>new Promise((resolve,reject)=>{
    const my=++id; const t=setTimeout(()=>{pending.delete(my);reject(new Error('timeout '+method));},timeoutMs);
    pending.set(my, msg=>{clearTimeout(t);pending.delete(my);resolve(msg);});
    ws.send(JSON.stringify({id:my,method,params,sessionId:sid}));
  });
  await scdp('Runtime.enable',{},30000).catch(e=>console.error('Runtime.enable',e.message));
  const r = await scdp('Runtime.evaluate',{expression:EXPR, returnByValue:true, awaitPromise:true},90000);
  const v = r.result && r.result.result && r.result.result.value;
  const out = {ts:Date.now(), port, url: ti && ti.url, ...v, evalError: r.result && r.result.exceptionDetails};
  fs.writeFileSync(outPath, JSON.stringify(out,null,2));
  console.log(JSON.stringify({ok:true, running:v&&v.running, visitLen:v&&v.visitLen, ep:v&&v.ep, path:outPath}));
  if (v && v.hasAp && !v.running) {
    console.error('SOFT_START');
    await scdp('Runtime.evaluate',{expression:'window.__gevAutoPilot && window.__gevAutoPilot.start && window.__gevAutoPilot.start()', returnByValue:true},60000);
  }
  ws.close();
})().catch(e=>{console.error('FAIL',e); process.exit(1);});
