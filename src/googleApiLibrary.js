/** GEV_GOOGLE_API_LIBRARY_V2: Google API catalog and browser runtime. */
import * as Cesium from 'cesium';
export const GOOGLE_API_CATALOG = Object.freeze({
  'map-tiles': { id:'map-tiles', name:'Map Tiles Photorealistic 3D', slash:'/google-map-tiles', shortUsedFor:'Photorealistic globe', homepageCapable:true, activeOnMap:r=>r?.mapStackController?.getActiveId?.()==='photoreal' },
  places: { id:'places', name:'Places API New', slash:'/google-places', shortUsedFor:'Nearby places', homepageCapable:true, activeOnMap:r=>!!r?.active?.places },
  geocoding: { id:'geocoding', name:'Geocoding', slash:'/google-geocoding', shortUsedFor:'Address / coordinates', homepageCapable:true, activeOnMap:r=>!!r?.active?.geocoding },
  elevation: { id:'elevation', name:'Maps Elevation', slash:'/google-maps-elevation', shortUsedFor:'Terrain height', homepageCapable:true, activeOnMap:r=>!!r?.active?.elevation },
  weather: { id:'weather', name:'Weather API', slash:'/google-maps-weather', shortUsedFor:'Current conditions', homepageCapable:true, activeOnMap:r=>!!r?.active?.weather },
  solar: { id:'solar', name:'Solar API', slash:'/google-solar', shortUsedFor:'Building insights', homepageCapable:true, activeOnMap:r=>!!r?.active?.solar },
  timezone: { id:'timezone', name:'Time Zone', slash:'/google-timezone', shortUsedFor:'Local time readout', homepageCapable:true, activeOnMap:r=>!!r?.active?.timezone },
  'aerial-view': { id:'aerial-view', name:'Aerial View', slash:'/google-aerial-view', shortUsedFor:'Aerial video availability', homepageCapable:false, activeOnMap:r=>!!r?.active?.['aerial-view'] },
  'earth-engine': { id:'earth-engine', name:'Earth Engine', slash:'/google-earth-engine', shortUsedFor:'Earth observation analysis', homepageCapable:false, activeOnMap:r=>!!r?.active?.['earth-engine'] },
  immersive: { id:'immersive', name:'Immersive Stream for XR', slash:'/google-immersive', shortUsedFor:'XR stream status', homepageCapable:false, activeOnMap:r=>!!r?.active?.immersive },
});
export const GOOGLE_API_LIBRARY_IDS=Object.freeze(Object.keys(GOOGLE_API_CATALOG));
export const GOOGLE_LIBRARY_AUTOPILOT_STEPS=Object.freeze(['map-tiles','weather','places','elevation','solar','aerial-view','earth-engine','immersive']);
export const GOOGLE_AUTOPILOT_COMMAND='/autopilot-google-library';
export function catalogEntries(){return GOOGLE_API_LIBRARY_IDS.map(id=>GOOGLE_API_CATALOG[id]);}
export function normalizeGoogleLibrarySlash(value){let s=String(value||'').trim().toLowerCase().replace(/_/g,'-');const aliases=[...catalogEntries().map(x=>x.slash),GOOGLE_AUTOPILOT_COMMAND].sort((a,b)=>b.length-a.length);for(const a of aliases)if(s===a||s.startsWith(a+' '))return a+s.slice(a.length);const spaced=s.replace(/^\/google\s+/,'/google-').replace(/\s+/g,'-');const hit=aliases.find(a=>spaced===a||spaced.startsWith(a+'-'));return hit?hit+spaced.slice(hit.length).replace(/^-/,' '):s;}
export function googleLibraryIdForSlash(value){
  const s=normalizeGoogleLibrarySlash(value);
  const fromCatalog=catalogEntries().find(x=>s===x.slash||s.startsWith(x.slash+' '))?.id;
  if(fromCatalog) return fromCatalog;
  // /autopilot-google-<slug> -> catalog id
  const m=String(s).match(/^\/autopilot-google-([a-z0-9-]+)/);
  if(!m) return null;
  const slug=m[1];
  if(slug==='library') return null; // full cycle command
  const slugToId={
    'map-tiles':'map-tiles',
    'places':'places',
    'geocoding':'geocoding',
    'maps-elevation':'elevation',
    'elevation':'elevation',
    'maps-weather':'weather',
    'weather':'weather',
    'solar':'solar',
    'timezone':'timezone',
    'aerial-view':'aerial-view',
    'earth-engine':'earth-engine',
    'immersive':'immersive',
  };
  return slugToId[slug]||(GOOGLE_API_CATALOG[slug]?slug:null);
}

export function createGoogleApiLibrary({windowRef=globalThis,documentRef=globalThis.document,fetchImpl=globalThis.fetch?.bind(globalThis),dwellMs=10000}={}){
 const active=new Set(['map-tiles']);const listeners=new Set();let timer=null,index=0;let earthOverlay=null;let earthOverlayToken=0;
 const snapshot=()=>Object.fromEntries(GOOGLE_API_LIBRARY_IDS.map(id=>[id,active.has(id)]));
 const point=()=>{const p=windowRef.__godsEyeView?.googleLibraryLocation||{};let latitude=Number(p.latitude),longitude=Number(p.longitude);if(!Number.isFinite(latitude)||!Number.isFinite(longitude)){try{const viewer=windowRef.__godsEyeView?.viewer,canvas=viewer?.scene?.canvas,camera=viewer?.camera,ellipsoid=viewer?.scene?.globe?.ellipsoid||Cesium.Ellipsoid.WGS84;const picked=canvas&&camera?.pickEllipsoid?camera.pickEllipsoid(new Cesium.Cartesian2(canvas.clientWidth/2,canvas.clientHeight/2),ellipsoid):null;const carto=picked?ellipsoid.cartesianToCartographic(picked):camera?.positionCartographic;if(carto){latitude=Cesium.Math.toDegrees(carto.latitude);longitude=Cesium.Math.toDegrees(carto.longitude);}}catch{}}return{...p,latitude:Number.isFinite(latitude)?latitude:37.7749,longitude:Number.isFinite(longitude)?longitude:-122.4194};};
 const paint=()=>{documentRef?.querySelectorAll?.('[data-google-api-id]')?.forEach(row=>{const on=active.has(row.dataset.googleApiId);row.dataset.state=on?'on':'off';row.setAttribute('aria-label',`${row.querySelector('.data-name')?.textContent||'Google API'}: ${on?'On':'Off'}`);row.querySelector('[data-google-api-state]')?.classList.toggle('active',on);row.querySelector('[data-google-api-state]')?.replaceChildren(documentRef.createTextNode(on?'On':'Off'));});let c=documentRef?.getElementById?.('google-api-hud-chips');if(!c&&documentRef?.body){c=documentRef.createElement('div');c.id='google-api-hud-chips';c.className='google-api-hud-chips';documentRef.body.append(c);}if(c){c.replaceChildren(...catalogEntries().filter(x=>active.has(x.id)).map(x=>{const n=documentRef.createElement('span');n.className='google-api-hud-chip';n.textContent=x.name+' · On';return n;}));c.hidden=!c.childElementCount;}};
 const set=(id,on=true)=>{if(!GOOGLE_API_CATALOG[id])return snapshot();on?active.add(id):active.delete(id);paint();const out=snapshot();listeners.forEach(fn=>fn(out));return out;};
 async function api(id,params={}){const paths={weather:'/api/google-maps-weather',solar:'/api/google-solar',places:'/api/google-places',geocoding:'/api/google-geocoding',elevation:'/api/google-elevation',timezone:'/api/google-timezone','aerial-view':'/api/google-aerial-view','earth-engine':'/api/google-earth-engine',immersive:'/api/google-immersive'};if(!paths[id]||!fetchImpl)return{ok:false,error:'Google proxy unavailable'};const u=new URL(paths[id],windowRef.location?.origin||'http://localhost');for(const[k,v]of Object.entries(params))if(v!==undefined&&v!==null&&v!=='')u.searchParams.set(k,v);try{const r=await fetchImpl(u.pathname+u.search);const d=await r.json().catch(()=>({}));return{ok:r.ok,status:r.status,...d};}catch(e){return{ok:false,status:502,error:e.message||'Google proxy request failed'};}}
 const panel=()=>{let p=documentRef?.getElementById?.('google-integration-panel');if(!p&&documentRef?.body){p=documentRef.createElement('section');p.id='google-integration-panel';p.setAttribute('aria-live','polite');Object.assign(p.style,{position:'fixed',right:'18px',bottom:'18px',zIndex:'30',maxWidth:'min(480px,calc(100vw - 36px))',background:'rgba(4,10,20,.94)',color:'#dcecff',padding:'12px',border:'1px solid rgba(96,180,255,.55)',borderRadius:'8px',font:'12px system-ui',boxShadow:'0 8px 32px #0008'});documentRef.body.append(p);}return p;};
 const show=(title,message,media='')=>{const p=panel();if(!p)return;const h=documentRef.createElement('strong');h.textContent=title;const b=documentRef.createElement('div');b.textContent=message||'';p.replaceChildren(h,b);if(media){const v=documentRef.createElement(media.startsWith('data:image')?'img':'video');v.src=media;if(v.tagName==='VIDEO'){v.controls=true;v.autoplay=true;v.playsInline=true;v.style.width='100%';}else{v.alt=title+' overlay';v.style.width='100%';v.style.maxHeight='180px';v.style.objectFit='cover';}p.append(v);}};
 const removeEarthOverlay=()=>{const viewer=windowRef.__godsEyeView?.viewer;try{if(earthOverlay?.imageryLayer&&viewer?.imageryLayers) viewer.imageryLayers.remove(earthOverlay.imageryLayer,true);if(earthOverlay?.entity&&viewer?.entities) viewer.entities.remove(earthOverlay.entity);}catch{}earthOverlay=null;};
 const emit=(id,result)=>{windowRef.__gevGoogleLibraryLastResult=result;try{documentRef.dispatchEvent(new CustomEvent('gev-google-api-library',{detail:{id,result,active:snapshot()}}));}catch{};paint();return result;};
 async function aerial(p,query){let params={latitude:p.latitude,longitude:p.longitude};let address=String(p.address||p.formattedAddress||p.label||query||'').trim();if(!address){const reverse=await api('geocoding',p);address=String(reverse.results?.[0]?.formatted_address||'').trim();}if(address)params.address=address;let out=await api('aerial-view',params);if(!out.ok&&out.status===404&&address)out=await api('aerial-view',{...params,render:'1'});let tries=0;while(out.ok&&String(out.state||'').toUpperCase()==='PROCESSING'&&out.videoId&&tries++<3){await new Promise(r=>setTimeout(r,Math.min(4000,1000*2**tries)));out=await api('aerial-view',{videoId:out.videoId});}const uri=Object.values(out.uris||{}).flatMap(x=>[x?.uri,x?.url,x]).find(x=>typeof x==='string'&&/^https?:/i.test(x));if(out.ok&&String(out.state||'').toUpperCase()==='ACTIVE'&&uri){set('aerial-view',true);show('Aerial View',`ACTIVE · ${out.address||address||'current place'}`,uri);}else{set('aerial-view',false);show('Aerial View',out.error||`${out.state||'Unavailable'} · Google has no playable aerial video for this place yet.`);}return{...out,id:'aerial-view',address:out.address||address,active:Boolean(uri&&out.ok)};}
 async function earth(p){const token=++earthOverlayToken;const asset='CGIAR/SRTM90_V4';removeEarthOverlay();show('Earth Engine','Loading DEM overlay · CGIAR/SRTM90_V4…');const out=await api('earth-engine',{mode:'compute',latitude:p.latitude,longitude:p.longitude,scale:0.01,asset});if(!(out.ok&&out.dataBase64)){set('earth-engine',false);show('Earth Engine',out.error||'Earth Engine overlay unavailable. Configure a registered service account and project in ADMIN.');return{...out,id:'earth-engine',active:false};}if(token!==earthOverlayToken)return{...out,id:'earth-engine',active:false};try{const viewer=windowRef.__godsEyeView?.viewer;if(!viewer?.imageryLayers)throw new Error('Cesium viewer imagery layers are unavailable');removeEarthOverlay();const image=`data:${out.contentType||'image/png'};base64,${out.dataBase64}`;const half=0.01*128;const rectangle=Cesium.Rectangle.fromDegrees(p.longitude-half,p.latitude-half,p.longitude+half,p.latitude+half);const provider=Cesium.SingleTileImageryProvider.fromUrl?await Cesium.SingleTileImageryProvider.fromUrl(image,{rectangle}):new Cesium.SingleTileImageryProvider({url:image,rectangle});const imageryLayer=viewer.imageryLayers.addImageryProvider(provider);imageryLayer.alpha=0.88;imageryLayer.brightness=1.35;imageryLayer.contrast=1.25;const entity=viewer.entities?.add?.({name:'Earth Engine DEM overlay',rectangle:{coordinates:rectangle,material:new Cesium.ImageMaterialProperty({image,transparent:true,color:Cesium.Color.WHITE.withAlpha(0.78)}),height:250}});earthOverlay={imageryLayer,entity,rectangle,asset};windowRef.__godsEyeView.googleEarthEngineOverlay=earthOverlay;viewer.scene?.requestRender?.();set('earth-engine',true);show('Earth Engine On',`DEM/layer ${asset} · ${p.latitude.toFixed(3)}, ${p.longitude.toFixed(3)}`,image);return{...out,id:'earth-engine',active:true,asset,rectangle:[p.longitude-half,p.latitude-half,p.longitude+half,p.latitude+half]};}catch(error){set('earth-engine',false);show('Earth Engine Error',error?.message||String(error));return{...out,id:'earth-engine',active:false,error:error?.message||String(error)};}}
 async function immersive(){const out=await api('immersive',{mode:'list'});if(out.ok&&out.active){set('immersive',true);show('Immersive Stream for XR',`ACTIVE · ${out.project}/${out.location}`);}else{set('immersive',false);show('Immersive Stream for XR',out.error||'No active XR stream instance. Configure project, location, and instance/content in ADMIN.');}return{...out,id:'immersive',active:Boolean(out.ok&&out.active)};}
 async function activate(id,{query=''}={}){
  const p=point();
  set(id,true);
  let out={ok:true,id,action:GOOGLE_API_CATALOG[id]?.slash,point:p};
  try{
    if(id==='map-tiles'){
      out={...out,...(await windowRef.__godsEyeView?.voiceCommands?.runner?.('set_map_stack',{stack:'photoreal'})||{})};
    } else if(id==='places'){
      out={...out,...await api(id,{...p,query:query||'places near me'})};
    } else if(['weather','solar','geocoding','elevation','timezone'].includes(id)){
      out={...out,...await api(id,p)};
    } else if(id==='aerial-view'){
      out=await aerial(p,query);
    } else if(id==='earth-engine'){
      out=await earth(p);
    } else if(id==='immersive'){
      out=await immersive();
    }

    if(id==='weather'){
      const tz=await api('timezone',p);
      windowRef.__gevGoogleTimezone=tz;
      windowRef.__gevGoogleWeather=out;
      try{documentRef.dispatchEvent(new CustomEvent('gev-google-timezone',{detail:tz}));}catch{}
      try{documentRef.dispatchEvent(new CustomEvent('gev-google-weather',{detail:out}));}catch{}

      // Reverse-geocode camera for Weather Desk label (do NOT keep Screenshot Player SE US).
      let city=String(query||'').trim();
      if(!city){
        try{
          const geo=await api('geocoding',{latitude:p.latitude,longitude:p.longitude,reverse:'1'});
          city=String(geo?.formattedAddress||geo?.address||geo?.label||geo?.city||'').trim();
          if(!city && Array.isArray(geo?.results) && geo.results[0]){
            city=String(geo.results[0].formatted_address||geo.results[0].name||'').trim();
          }
        }catch{}
      }
      if(!city){
        city=`${Number(p.latitude).toFixed(2)}, ${Number(p.longitude).toFixed(2)}`;
      }

      const temp=out?.temperature??out?.current?.temperature??out?.currentConditions?.temperature?.degrees;
      const wind=out?.windSpeed??out?.current?.wind?.speed??out?.currentConditions?.wind?.speed?.value;
      const sky=out?.condition??out?.current?.condition??out?.currentConditions?.weatherCondition?.description?.text??'Google Weather';
      const headline=temp!=null?`Google Weather · ${temp}° · ${sky}`:`Google Weather · ${sky}`;

      try{await windowRef.__gevBroadcastLowerThird?.applyPlace?.({city, headline, imageUrl:''});}catch{}
      try{
        // Prefer Google Weather source flag for desk UI if supported.
        windowRef.__gevScreenshotPlayer?.setWeatherOverride?.({
          source:'google-weather',
          place:city,
          temp, wind, sky, raw:out,
        });
      }catch{}
      try{
        const runner=windowRef.__godsEyeView?.voiceCommands?.runner;
        if(typeof runner==='function'){
          try{await runner('set_visual_style',{style:'normal'});}catch{}
          try{await runner('toggle_layer',{layerId:'rainviewer-radar',enabled:true});}
          catch{try{await runner('toggle_layer',{id:'rainviewer-radar',enabled:true});}catch{}}
        }
      }catch{}
      out={...out,city,headline,weatherDesk:true};
      try{
        const panel=documentRef.getElementById('google-integration-panel');
        if(panel){
          panel.hidden=false;
          panel.innerHTML=`<strong>Google Weather</strong><div>${city}</div><div>${headline}</div><div style="opacity:.75;font-size:12px">Source: weather.googleapis.com (not Open-Meteo)</div>`;
        }
      }catch{}
    }
  }catch(e){
    out={...out,ok:false,error:e.message||String(e)};
  }
  if(id==='weather'&&!out.ok)out.fallback='Google Weather unavailable; Open-Meteo is an explicitly labeled fallback only.';
  return emit(id,out);
}
 const stopAutopilot=()=>{if(timer)clearInterval(timer);timer=null;return{ok:true,autopilot:'off',reply:'Google API library autopilot off.'}};
 const startAutopilot=async()=>{stopAutopilot();index=0;const step=()=>activate(GOOGLE_LIBRARY_AUTOPILOT_STEPS[index++%GOOGLE_LIBRARY_AUTOPILOT_STEPS.length]);await step();timer=setInterval(step,Math.max(8000,Number(dwellMs)||10000));return{ok:true,autopilot:'on',reply:'Google API library autopilot on.'}};
 async function handleCommand(command,request=''){
  const s=normalizeGoogleLibrarySlash(command);
  const stop=/^(off|stop|end|disable|cancel|quit)$/i.test(String(request||'').trim());
  const pauseCityAutopilot=()=>{
    // GEV_AP_BOOT_CITY_V1b: pause traveler without permanent gev:auto-pilot=off.
    try{windowRef.__gevAutoPilot?.stop?.();}catch{}
  };
  if(s===GOOGLE_AUTOPILOT_COMMAND||s.startsWith('/autopilot-google-library')){
    pauseCityAutopilot();
    return stop?stopAutopilot():startAutopilot();
  }
  const id=googleLibraryIdForSlash(s);
  if(!id)return{ok:false,error:'Unknown Google API library command',command:s};
  if(String(s).startsWith('/autopilot-google-') || String(s).startsWith('/google-')){
    pauseCityAutopilot();
    if(stop){active.delete(id);emit();return{ok:true,command:s,stopped:true,id};}
    const result=await activate(id,{query:request});
    return {...(result&&typeof result==='object'?result:{ok:true}), command:s, reply: result?.headline || result?.reply || `${s} · ${id}`};
  }
  return activate(id,{query:request});
}
 const ensureMountedPanel=()=>{
  const host=documentRef?.getElementById?.('data-toggles');
  if(!host||!documentRef?.createElement)return null;
  let panel=host.querySelector?.('#google-api-library-nav');
  if(!panel){
   panel=documentRef.createElement('section');panel.id='google-api-library-nav';panel.className='google-api-library-nav';panel.setAttribute('aria-labelledby','google-api-library-title');
   const heading=documentRef.createElement('div');heading.className='google-api-library-heading';
   const title=documentRef.createElement('span');title.id='google-api-library-title';title.textContent='GOOGLE API LIBRARY';
   const layer=documentRef.createElement('span');layer.textContent='MAP / HUD';heading.append(title,layer);
   const rows=documentRef.createElement('div');rows.className='google-api-library-rows';
   catalogEntries().forEach(entry=>{
    const row=documentRef.createElement('div');row.className='data-toggle-row google-api-library-row';row.dataset.googleApiId=entry.id;row.tabIndex=0;row.setAttribute('role','button');row.setAttribute('aria-label',`${entry.name}: Off`);
    const top=documentRef.createElement('div');top.className='data-toggle-top';
    const left=documentRef.createElement('span');left.className='data-toggle-left';
    const icon=documentRef.createElement('span');icon.className='data-icon';icon.textContent='◈';
    const name=documentRef.createElement('span');name.className='data-name';name.textContent=entry.name;
    left.append(icon,name);
    const state=documentRef.createElement('span');state.className='data-toggle-btn google-api-library-state';state.dataset.googleApiState='';state.textContent='Off';
    top.append(left,state);
    const meta=documentRef.createElement('div');meta.className='data-toggle-meta google-api-library-meta';meta.textContent=entry.shortUsedFor;
    row.append(top,meta);
    const activateRow=()=>activate(entry.id);
    row.addEventListener('click',activateRow);
    row.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();activateRow();}});
    rows.appendChild(row);
   });
   panel.append(heading,rows);
  }
  if(host.firstElementChild!==panel)host.prepend(panel);
  return panel;
 };
 function mount(){
  const host=documentRef?.getElementById?.('data-toggles');
  ensureMountedPanel();
  const Observer=windowRef?.MutationObserver||globalThis.MutationObserver;
  const observer=host&&Observer?new Observer(()=>{ensureMountedPanel();paint();}):null;
  observer?.observe(host,{childList:true});
  paint();
  return()=>{observer?.disconnect();stopAutopilot();};
 }
 return{catalog:GOOGLE_API_CATALOG,isActive:id=>active.has(id),setActive:set,get active(){return snapshot()},subscribe:fn=>(listeners.add(fn),()=>listeners.delete(fn)),activate,handleCommand,startAutopilot,stopAutopilot,mount,paint};
}
