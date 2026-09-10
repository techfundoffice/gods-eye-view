const http=require('http');
const fs=require('fs');
const WebSocket=require('/home/runner/workspace/node_modules/ws');
function req(port,p){return new Promise((resolve,reject)=>{
  const r=http.get({host:'127.0.0.1',port,path:p,timeout:8000},res=>{let b='';res.on('data',d=>b+=d);res.on('end',()=>resolve(b));});
  r.on('error',reject);
});}
const EXPR=`(() => {
  const ap = window.__gevAutoPilot || null;
  let st = null;
  try { st = ap && typeof ap.getStatus==='function' ? ap.getStatus() : (ap && ap.status) || null; } catch(e) { st={err:String(e)}; }
  const keys=['gev-auto-pilot-visit-log','gev:auto-pilot:visitLog','gev-auto-pilot-visits'];
  let visits=[]; let visitKey=null;
  for (const k of keys) {
    const raw=localStorage.getItem(k);
    if (raw) { visitKey=k; try { visits=JSON.parse(raw)||[]; } catch{} break; }
  }
  if (!Array.isArray(visits)) visits=[];
  const garnishCounts={}; const recent=[];
  for (const v of visits.slice(-40)) {
    const g=v.garnish||v.mode||v.layer||'?';
    garnishCounts[g]=(garnishCounts[g]||0)+1;
    recent.push((v.city||v.place||v.label||v.id||'?')+'/'+g);
  }
  const bodyText=(document.body&&document.body.innerText||'').slice(0,500);
  const startersVis=/What can I help/i.test(bodyText) && !(ap&&(ap.running||(st&&st.running)));
  const sess=sessionStorage.getItem('gev:auto-pilot')||localStorage.getItem('gev:auto-pilot')||sessionStorage.getItem('gev-auto-pilot');
  const bubbles=Array.from(document.querySelectorAll('#hermes-box-chat .bubble, #hermes-box-chat [class*="msg"], #hermes-box-chat li')).slice(-10).map(el=>(el.innerText||'').slice(0,140));
  return {
    href:location.href, title:document.title, ready:document.readyState,
    hasAp:!!ap, running:!!(ap&&(ap.running===true||(st&&st.running===true))),
    isLeader:!!(st&&st.isLeader), gen:st&&(st.generation??st.gen), ep:st&&(st.episode??st.ep),
    visitLen:visits.length, visitKey, ageMs:st&&(st.ageMs??st.visitAgeMs??st.currentAgeMs),
    phase:st&&(st.phase||st.state), current:st&&(st.current||st.destination||st.city),
    sess, startersVis, recent:recent.slice(-20), garnishCounts, bubbles,
    statusKeys:st?Object.keys(st).slice(0,50):[], rawStatus:st,
    hasCanvas:!!document.querySelector('#cesiumContainer canvas')
  };
})()`;

(async()=>{
  const outPath=process.argv[2]||'/tmp/ap-ow1211-snap.json';
  const waitMs=+(process.argv[3]||90000);
  // discover live CDP
  const profiles=fs.readdirSync('/tmp').filter(d=>d.startsWith('puppeteer_dev_chrome_profile-')).map(d=>{
    const p=`/tmp/${d}/DevToolsActivePort`;
    if(!fs.existsSync(p)) return null;
    const lines=fs.readFileSync(p,'utf8').trim().split(/\n/);
    return {d, port:+lines[0], m:fs.statSync(p).mtimeMs};
  }).filter(Boolean).sort((a,b)=>b.m-a.m);
  let port=null, prof=null;
  for (const c of profiles) {
    try { const v=await req(c.port,'/json/version'); if(/Browser/.test(v)){port=c.port;prof=c.d;break;} } catch{}
  }
  if(!port) throw new Error('NO_LIVE_CDP');
  fs.writeFileSync('/tmp/ow1211-cdp.port', String(port));
  console.error('CDP', prof, port, 'waitMs', waitMs);

  const ver=JSON.parse(await req(port,'/json/version'));
  const ws=new WebSocket(ver.webSocketDebuggerUrl.replace('localhost','127.0.0.1'),{handshakeTimeout:20000});
  await new Promise((res,rej)=>{ws.once('open',res);ws.once('error',rej);});
  let id=0; const pending=new Map();
  ws.on('message',data=>{try{const msg=JSON.parse(data.toString()); if(msg.id&&pending.has(msg.id)) pending.get(msg.id)(msg);}catch{}});
  const cdp=(method,params={},timeoutMs=120000)=>new Promise((resolve,reject)=>{
    const my=++id; const t=setTimeout(()=>{pending.delete(my);reject(new Error('timeout '+method));},timeoutMs);
    pending.set(my,msg=>{clearTimeout(t);pending.delete(my);resolve(msg);});
    ws.send(JSON.stringify({id:my,method,params}));
  });

  let list=JSON.parse(await req(port,'/json/list'));
  let page=list.find(t=>t.type==='page'&&/5000/.test(t.url||''));
  if(!page){
    console.error('CREATE_TARGET');
    await cdp('Target.createTarget',{url:'http://127.0.0.1:5000/'},90000);
    await new Promise(r=>setTimeout(r,5000));
    list=JSON.parse(await req(port,'/json/list'));
    page=list.find(t=>t.type==='page'&&/5000/.test(t.url||''));
  }
  console.error('PAGE', page&&page.url, page&&page.title);
  console.error('WAIT', waitMs);
  await new Promise(r=>setTimeout(r, waitMs));
  list=JSON.parse(await req(port,'/json/list'));
  page=list.find(t=>t.type==='page'&&/5000/.test(t.url||''))||page;
  console.error('PAGE_AFTER', page&&page.url, page&&page.title);

  const pws=new WebSocket(page.webSocketDebuggerUrl.replace('localhost','127.0.0.1'),{handshakeTimeout:30000});
  await new Promise((res,rej)=>{pws.once('open',res);pws.once('error',rej);});
  let id2=0; const pending2=new Map();
  pws.on('message',data=>{try{const msg=JSON.parse(data.toString()); if(msg.id&&pending2.has(msg.id)) pending2.get(msg.id)(msg);}catch{}});
  const pcdp=(method,params={},timeoutMs=180000)=>new Promise((resolve,reject)=>{
    const my=++id2; const t=setTimeout(()=>{pending.delete(my);pending2.delete(my);reject(new Error('timeout '+method));},timeoutMs);
    pending2.set(my,msg=>{clearTimeout(t);pending2.delete(my);resolve(msg);});
    pws.send(JSON.stringify({id:my,method,params}));
  });

  let v=null; let softStart=false;
  try {
    const r=await pcdp('Runtime.evaluate',{expression:EXPR,returnByValue:true,awaitPromise:true},180000);
    v=r.result&&r.result.result&&r.result.result.value;
    console.error('EVAL_OK', v&&{running:v.running,visitLen:v.visitLen,ep:v.ep,hasAp:v.hasAp,href:v.href});
    if(v&&v.hasAp&&!v.running){
      softStart=true;
      console.error('SOFT_START');
      await pcdp('Runtime.evaluate',{expression:'(async()=>{try{await window.__gevAutoPilot.start(); return window.__gevAutoPilot.getStatus?window.__gevAutoPilot.getStatus():{running:window.__gevAutoPilot.running};}catch(e){return {err:String(e)};}})()',returnByValue:true,awaitPromise:true},120000);
      const r2=await pcdp('Runtime.evaluate',{expression:EXPR,returnByValue:true,awaitPromise:true},120000);
      v=r2.result&&r2.result.result&&r2.result.result.value;
    }
  } catch(e) {
    console.error('EVAL_FAIL', e.message);
  }
  const out={ts:Date.now(), port, prof, softStart, ...(v||{evalFailed:true})};
  fs.writeFileSync(outPath, JSON.stringify(out,null,2));
  console.log(JSON.stringify({ok:!!v, running:v&&v.running, visitLen:v&&v.visitLen, softStart, path:outPath}));
  try{pws.close()}catch{}
  try{ws.close()}catch{}
})().catch(e=>{console.error('FAIL',e); process.exit(1);});
