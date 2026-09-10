const http=require('http');
const fs=require('fs');
const WebSocket=require('/home/runner/workspace/node_modules/ws');
function req(port,p){return new Promise((resolve,reject)=>{
  const r=http.get({host:'127.0.0.1',port,path:p,timeout:8000},res=>{let b='';res.on('data',d=>b+=d);res.on('end',()=>resolve(b));});
  r.on('error',reject);
});}
(async()=>{
  const port=+(fs.readFileSync('/tmp/ow1211-cdp.port','utf8').trim());
  const ver=JSON.parse(await req(port,'/json/version'));
  const ws=new WebSocket(ver.webSocketDebuggerUrl.replace('localhost','127.0.0.1'),{handshakeTimeout:20000});
  await new Promise((res,rej)=>{ws.once('open',res);ws.once('error',rej);});
  let id=0; const pending=new Map();
  ws.on('message',data=>{try{const msg=JSON.parse(data.toString()); if(msg.id&&pending.has(msg.id)) pending.get(msg.id)(msg); if(msg.method) console.error('EVT',msg.method,(msg.params&&msg.params.url)||'');}catch{}});
  const cdp=(method,params={},timeoutMs=60000)=>new Promise((resolve,reject)=>{
    const my=++id; const t=setTimeout(()=>{pending.delete(my);reject(new Error('timeout '+method));},timeoutMs);
    pending.set(my,msg=>{clearTimeout(t);pending.delete(my);resolve(msg);});
    ws.send(JSON.stringify({id:my,method,params}));
  });
  await cdp('Target.setDiscoverTargets',{discover:true},15000).catch(e=>console.error(e.message));
  console.error('CREATE');
  const created=await cdp('Target.createTarget',{url:'http://127.0.0.1:5000/'},90000);
  console.error('CREATED', JSON.stringify(created));
  const tid=created.result && created.result.targetId;
  await new Promise(r=>setTimeout(r,15000));
  const list=JSON.parse(await req(port,'/json/list'));
  console.error('LIST', list.map(t=>({url:t.url,title:t.title,id:t.id})));
  const page=list.find(t=>/5000/.test(t.url||''))||list.find(t=>t.id===tid)||list[0];
  if(!page) throw new Error('no page');
  const pws=new WebSocket(page.webSocketDebuggerUrl.replace('localhost','127.0.0.1'),{handshakeTimeout:20000});
  await new Promise((res,rej)=>{pws.once('open',res);pws.once('error',rej);});
  let id2=0; const pending2=new Map();
  pws.on('message',data=>{try{const msg=JSON.parse(data.toString()); if(msg.id&&pending2.has(msg.id)) pending2.get(msg.id)(msg);}catch{}});
  const pcdp=(method,params={},timeoutMs=90000)=>new Promise((resolve,reject)=>{
    const my=++id2; const t=setTimeout(()=>{pending2.delete(my);reject(new Error('timeout '+method));},timeoutMs);
    pending2.set(my,msg=>{clearTimeout(t);pending2.delete(my);resolve(msg);});
    pws.send(JSON.stringify({id:my,method,params}));
  });
  // try evaluate WITHOUT Runtime.enable
  try {
    const r=await pcdp('Runtime.evaluate',{expression:'location.href+"|"+document.readyState+"|"+!!window.__gevAutoPilot',returnByValue:true},60000);
    console.error('EVAL_NO_ENABLE', JSON.stringify(r).slice(0,500));
  } catch(e){ console.error('EVAL_FAIL', e.message); }
  try {
    await pcdp('Runtime.enable',{},45000);
    console.error('ENABLE_OK');
  } catch(e){ console.error('ENABLE_FAIL', e.message); }
  // screenshot as health
  try {
    const shot=await pcdp('Page.captureScreenshot',{format:'jpeg',quality:40},60000);
    fs.writeFileSync('/tmp/ap-ow1211-shot.jpg', Buffer.from(shot.result.data,'base64'));
    console.error('SHOT', shot.result.data.length);
  } catch(e){ console.error('SHOT_FAIL', e.message); }
  pws.close(); ws.close();
})().catch(e=>{console.error('FAIL',e); process.exit(1);});
