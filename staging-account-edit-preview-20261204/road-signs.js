/* NORDIC TRAIL — ROADREF-01: numery dróg i zjazdów na linii trasy samochodowej.
 *
 * Napisy na kaflach OSM są częścią obrazu, więc linia trasy je zasłania. Moduł rysuje własne tabliczki nad linią:
 *   zielona — droga europejska (E4), niebieska — pozostałe drogi numerowane (226), żółta — zjazd, którym prowadzi trasa (147).
 * Zasady:
 *  - dane wyłącznie z odpowiedzi Valhalli: obliczenie trasy (street_names, exit_number_elements) albo dopasowanie gotowej trasy (ROADREF-02);
 *    moduł nie wysyła zapytań, nie zapisuje niczego i nie zna pozycji GPS;
 *  - tylko odcinki samochodowe i tylko drogi, po których prowadzi trasa;
 *  - miejsca tabliczek zależą od trasy i zoomu, nie od przesuwania mapy — tabliczki nie „pływają” podczas jazdy;
 *  - warstwa nad trasą (400), pod punktami trasy (600) i pozycją (640); bez reakcji na dotyk;
 *  - kolory wg znaków w Szwecji. Norwegia wymaga osobnych reguł.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicRoadSigns=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONFIG=Object.freeze({
  minZoom:10,      // przy mniejszym zoomie tabliczki zasłaniałyby trasę
  spacingPx:260,   // co ile pikseli trasy powtarza się numer drogi
  minRunPx:36,     // krótszego odcinka na ekranie nie oznaczamy
  exitPx:46,       // zjazd: tyle pikseli za początkiem łącznicy
  gapPx:8,         // odstęp między tabliczkami
  pinPx:24,        // wolne miejsce wokół punktu trasy
  viewPx:64        // zapas poza ekranem
 });
 const PANE='ntRoadSignsPane',PANE_Z='450',MAX_REFS=3,MAX_SIGNS=400;

 // „E 4”, „E 04”, „E4” → E4; „226” → 226. Pozostałe nazwy (ulice, „E 4.19”) nie są numerem z tabliczki.
 function roadRef(name){
  if(typeof name!=='string')return null;
  const s=name.trim(),e=/^E\s?0*([1-9]\d{0,2})$/i.exec(s);
  if(e)return 'E'+e[1];
  return /^[1-9]\d{0,3}$/.test(s)?s:null;
 }
 function exitRef(text){return typeof text==='string'&&/^[1-9]\d{0,2}[A-Z]?$/.test(text.trim())?text.trim():null;}
 const isE=ref=>ref[0]==='E';
 function uniqueRefs(list,parse){
  const out=[];
  for(const x of Array.isArray(list)?list:[]){const r=parse(x);if(r&&!out.includes(r))out.push(r);}
  return out.sort((a,b)=>isE(b)-isE(a)).slice(0,MAX_REFS); // sort jest stabilny: drogi E pierwsze, reszta w kolejności danych
 }
 // Odpowiedź Valhalli → [{t:'road'|'exit',refs:[…],from,to}], from/to = numery punktów geometrii. Brak lub błąd danych = pusta lista.
 function fromValhalla(response,pointCount){
  const legs=response&&response.trip&&response.trip.legs,man=Array.isArray(legs)&&legs.length===1&&legs[0]&&legs[0].maneuvers;
  if(!Array.isArray(man)||!Number.isInteger(pointCount))return [];
  const out=[];
  for(const m of man){
   if(!m||out.length>=MAX_SIGNS)continue;
   const from=m.begin_shape_index,to=m.end_shape_index;
   if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<=from||to>=pointCount)continue;
   const exits=m.sign&&Array.isArray(m.sign.exit_number_elements)?m.sign.exit_number_elements.map(x=>x&&x.text):[];
   const exit=uniqueRefs(exits,exitRef);
   if(exit.length)out.push({t:'exit',refs:exit.slice(0,1),from,to});
   const refs=uniqueRefs(m.street_names,roadRef);
   if(!refs.length)continue;
   const last=out[out.length-1];
   if(!exit.length&&last&&last.t==='road'&&last.to===from&&last.refs.join()===refs.join())last.to=to;
   else if(out.length<MAX_SIGNS)out.push({t:'road',refs,from,to});
  }
  return out;
 }

 // ROADREF-02: drogi z dopasowania gotowej geometrii (trace_attributes, sprawdzone w road-numbers.js) → ten sam format.
 // Numer zjazdu Valhalla podaje tylko przy pierwszej części łącznicy, dlatego obejmuje on jej dalszy ciąg bez numeru drogi.
 function fromTrace(edges,pointCount){
  const out=[];let road=null,ramp=null;
  if(!Array.isArray(edges)||!Number.isInteger(pointCount))return out;
  for(const e of edges){
   if(!e)continue;
   const from=e.begin_shape_index,to=e.end_shape_index;
   if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<=from||to>=pointCount)continue;
   const exit=uniqueRefs(e.sign&&e.sign.exit_number,exitRef).slice(0,1),refs=uniqueRefs(e.names,roadRef);
   if(ramp&&ramp.to===from&&(exit.length?exit[0]===ramp.refs[0]:e.use==='ramp'&&!refs.length))ramp.to=to;
   else{ramp=null;if(exit.length&&out.length<MAX_SIGNS)out.push(ramp={t:'exit',refs:exit,from,to});}
   if(!refs.length){road=null;continue;}
   if(road&&road.to===from&&road.refs.join()===refs.join())road.to=to;
   else{road=null;if(out.length<MAX_SIGNS)out.push(road={t:'road',refs,from,to});}
  }
  return out;
 }

 // Szacowana wielkość tabliczki w px (do unikania nakładania). Zgodna z CSS w nav-ui.css.
 function signSize(sign){return {w:sign.refs.reduce((s,r)=>s+r.length*8.5+16,0)+(sign.refs.length-1)*3,h:22};}

 /* Miejsca tabliczek dla jednego zoomu (bez DOM).
  * runs: [{pts:[{x,y}…], signs}] w pikselach mapy; pins: [{x,y}] punkty trasy. Zwraca [{x,y,sign,run,i}]. */
 function layout(runs,pins,config){
  const cfg=config||CONFIG,placed=[],grid=new Map(),CELL=128,out=[];
  const cells=(x,y,w,h,fn)=>{for(let i=Math.floor((x-w/2)/CELL);i<=Math.floor((x+w/2)/CELL);i++)for(let j=Math.floor((y-h/2)/CELL);j<=Math.floor((y+h/2)/CELL);j++)if(fn(i+':'+j)===true)return true;return false;};
  const add=(x,y,w,h)=>{const id=placed.push({x,y,w,h})-1;cells(x,y,w,h,k=>{if(!grid.has(k))grid.set(k,[]);grid.get(k).push(id);});};
  // Tabliczki stoją pionowo, a mapa może się obracać: porównywane są koła opisane na bokach, a nie prostokąty przy północy u góry.
  const busy=(x,y,s)=>cells(x,y,s,s,k=>(grid.get(k)||[]).some(id=>{const p=placed[id];return Math.hypot(p.x-x,p.y-y)<(p.w+s)/2;}));
  for(const p of pins||[])add(p.x,p.y,cfg.pinPx*2,cfg.pinPx*2);
  const jobs=[];
  runs.forEach((run,ri)=>{
   const cum=[0];for(let i=1;i<run.pts.length;i++)cum.push(cum[i-1]+Math.hypot(run.pts[i].x-run.pts[i-1].x,run.pts[i].y-run.pts[i-1].y));
   run.signs.forEach((sign,si)=>jobs.push({run,ri,cum,sign,si}));
  });
  const at=(job,d)=>{ // punkt w odległości d od początku trasy
   const c=job.cum;let lo=job.sign.from,hi=job.sign.to;
   while(hi-lo>1){const mid=(lo+hi)>>1;if(c[mid]<=d)lo=mid;else hi=mid;}
   const a=job.run.pts[lo],b=job.run.pts[hi],len=c[hi]-c[lo],t=len>0?(d-c[lo])/len:0;
   return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
  };
  const put=(job,d0,d1,first,i)=>{
   const size=signSize(job.sign).w+cfg.gapPx,step=Math.max(12,(d1-d0)/8);
   for(let k=0;k<=8;k++){
    const d=first+(k%2?1:-1)*Math.ceil(k/2)*step;
    if(d<d0||d>d1)continue;
    const p=at(job,d);
    if(busy(p.x,p.y,size))continue;
    add(p.x,p.y,size,size);out.push({x:p.x,y:p.y,sign:job.sign,run:job.ri,si:job.si,i});return;
   }
  };
  const span=j=>[j.cum[j.sign.from],j.cum[j.sign.to]];
  // Zjazdy mają pierwszeństwo: jest ich mało i są potrzebne w konkretnym miejscu.
  for(const j of jobs)if(j.sign.t==='exit'){const [a,b]=span(j);if(b-a>=cfg.minRunPx)put(j,a,b,Math.min(a+cfg.exitPx,(a+b)/2),0);}
  for(const j of jobs)if(j.sign.t==='road'){
   const [a,b]=span(j),len=b-a;if(len<cfg.minRunPx)continue;
   const n=Math.max(1,Math.floor(len/cfg.spacingPx)),cell=len/n;
   for(let i=0;i<n;i++)put(j,a+cell*i,a+cell*(i+1),a+cell*(i+.5),i);
  }
  return out;
 }

 // Zawartość tabliczki: wyłącznie sprawdzone numery (litery i cyfry), bez HTML z danych.
 function box(doc,sign){
  const n=doc.createElement('div');n.className='nt-road-sign-box';n.setAttribute('aria-hidden','true');
  for(const r of sign.refs){const b=doc.createElement('b');b.className=sign.t==='exit'?'is-exit':isE(r)?'is-e':'is-road';b.textContent=r;n.appendChild(b);}
  return n;
 }

 /* createLayer({map,L}) — set(runs,pins): runs=[{points:[{lat,lon}…],signs}], pins=[{lat,lon}]; draw() po każdej zmianie widoku. */
 function createLayer(opts){
  const map=opts.map,L=opts.L,cfg=Object.freeze({...CONFIG,...(opts.config||{})}),doc=map.getContainer().ownerDocument;
  let runs=[],pins=[],mark=[],plan=null,planZoom=null;const shown=new Map(),stats={layouts:0};
  if(!map.getPane(PANE)){const p=map.createPane(PANE);p.style.zIndex=PANE_Z;p.style.pointerEvents='none';}
  function clear(){for(const m of shown.values())map.removeLayer(m);shown.clear();}
  function set(nextRuns,nextPins){
   const key=[...nextRuns.flatMap(r=>[r.points,r.signs]),...nextPins.map(p=>p.lat+','+p.lon)];
   if(key.length===mark.length&&key.every((v,i)=>v===mark[i])){draw();return;}
   mark=key;runs=nextRuns;pins=nextPins;plan=null;clear();draw();
  }
  function draw(){
   const zoom=map.getZoom();
   if(!runs.length||zoom<cfg.minZoom){clear();return;}
   if(!plan||planZoom!==zoom){
    const px=p=>map.project([p.lat,p.lon],zoom);
    plan=layout(runs.map(r=>({pts:r.points.map(px),signs:r.signs})),pins.map(px),cfg);
    planZoom=zoom;clear();stats.layouts++;
   }
   const b=map.getPixelBounds(),pad=cfg.viewPx,keep=new Set();
   plan.forEach((p,i)=>{
    if(p.x<b.min.x-pad||p.x>b.max.x+pad||p.y<b.min.y-pad||p.y>b.max.y+pad)return;
    keep.add(i);
    if(!shown.has(i))shown.set(i,L.marker(map.unproject([p.x,p.y],zoom),{pane:PANE,interactive:false,keyboard:false,
     icon:L.divIcon({className:'nt-road-sign',html:box(doc,p.sign),iconSize:null})}).addTo(map));
   });
   for(const [i,m] of shown)if(!keep.has(i)){map.removeLayer(m);shown.delete(i);}
  }
  return Object.freeze({set,draw,clear,info:()=>Object.freeze({runs:runs.length,planned:plan?plan.length:0,shown:shown.size,...stats})});
 }
 return Object.freeze({CONFIG,PANE,PANE_Z,roadRef,exitRef,fromValhalla,fromTrace,signSize,layout,createLayer});
});
