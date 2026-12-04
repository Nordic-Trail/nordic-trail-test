/* Local pilot index, derived from staging-app/data/tumba-lida.json.
   © OpenStreetMap contributors, ODbL. Coverage: named objects in the existing pilot only. */
(function(root){
'use strict';
const osm=[{"name":"Grödingevägen","lat":59.1897416,"lon":17.819977,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:5133882"},{"name":"Tumba Torg","lat":59.1986689,"lon":17.8379716,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:9664074"},{"name":"Tumba Torg","lat":59.1989666,"lon":17.8376509,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:9664075"},{"name":"Tumba Torg","lat":59.1989559,"lon":17.8380606,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:9664076"},{"name":"Tumba Torg","lat":59.1990964,"lon":17.8364308,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:62136389"},{"name":"Bruksvägen","lat":59.2016318,"lon":17.82418,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:83482317"},{"name":"Finkmossvägen","lat":59.1686293,"lon":17.8229203,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:123491155"},{"name":"Tumba Torg","lat":59.1992853,"lon":17.8367703,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:379093730"},{"name":"Tumba Torg","lat":59.1991594,"lon":17.8383101,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:380978795"},{"name":"Tumba Torg","lat":59.199055,"lon":17.8378744,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:380978796"},{"name":"Peter Mommas väg","lat":59.2018028,"lon":17.8232564,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:1137252088"},{"name":"Grytstigen","lat":59.1933177,"lon":17.8529338,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:1137257538"},{"name":"Bruksvägen","lat":59.2014592,"lon":17.8229824,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:1197316323"}];
// Geometry provided by user from OSM API way 5133882/full.json; partial street only.
const geometry={'way:5133882':[[59.1891495,17.8197165],[59.1898969,17.8200408],[59.1903336,17.8202375]]};
const grouped=[];
for(const p of osm){
 let g=grouped.find(x=>x.name===p.name);
 if(!g){g={...p,segments:[]};grouped.push(g);}
 g.segments.push(p);
}
for(const g of grouped){
 g.lines=g.segments.map(p=>geometry[p.id]).filter(Boolean);
 g.detail='Ulica · Tumba–Lida · OSM · '+g.segments.length+' '+(g.segments.length===1?'odcinek':g.segments.length<5?'odcinki':'odcinków')+(g.lines.length?' · obrys fragmentu':' · położenie orientacyjne');
}
const normalize=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('sv-SE').trim().replace(/\s+/g,' ');
function valid(p){return p&&typeof p.name==='string'&&p.name.trim()&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;}
// Conservative single-edit matching, only when literal matches are absent.
function oneEdit(a,b){
 if(Math.abs(a.length-b.length)>1)return false;
 if(a===b)return true;
 if(a.length===b.length){
  const dif=[];for(let i=0;i<a.length;i++)if(a[i]!==b[i])dif.push(i);
  return dif.length===1||(dif.length===2&&dif[1]===dif[0]+1&&a[dif[0]]===b[dif[1]]&&a[dif[1]]===b[dif[0]]);
 }
 const short=a.length<b.length?a:b,long=a.length<b.length?b:a;
 let i=0,j=0,edits=0;while(i<short.length&&j<long.length){if(short[i]===long[j]){i++;j++;}else if(++edits>1)return false;else j++;}
 return true;
}
function nearPrefix(q,n){
 return [q.length-1,q.length,q.length+1].some(k=>k>0&&k<=n.length&&oneEdit(q,n.slice(0,k)));
}
function search(query,local=[]){
 const q=normalize(query);if(!q)return [];
 const m=q.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
 if(m){const lat=Number(m[1]),lon=Number(m[2]);return Math.abs(lat)<=90&&Math.abs(lon)<=180?[{name:query,lat,lon,detail:'Współrzędne'}]:[];}
 const score=p=>{const n=normalize(p.name);return n===q?0:n.startsWith(q)?1:2;};
 const all=[...local,...grouped].filter(valid);
 const direct=all.filter(p=>normalize(p.name).includes(q)).sort((a,b)=>score(a)-score(b)||a.name.localeCompare(b.name,'sv'));
 if(direct.length)return direct.slice(0,30);
 if(q.length<4||!/^\p{L}[\p{L}\s-]*$/u.test(q))return [];
 return all.filter(p=>nearPrefix(q,normalize(p.name))).sort((a,b)=>a.name.localeCompare(b.name,'sv')).slice(0,6).map(p=>({...p,approximateMatch:true}));
}
function bind({form,input,status,results,local,onSelect}){
 function clear(){results.replaceChildren();status.hidden=true;}
 function render(live){
  clear();const query=input.value.trim();if(!query)return;
  if(live&&(normalize(query).length<2||/^[-\d.,;\s]+$/.test(query)))return;
  const found=search(query,local()),shown=live?found.slice(0,6):found;
  status.hidden=false;status.textContent=found.length?(found[0].approximateMatch?'Możliwe dopasowania: ':live?'Podpowiedzi: ':'Wyniki: ')+shown.length+(live&&found.length>shown.length?' (więcej po naciśnięciu Szukaj)':''):'Brak wyników w dostępnych danych. Obszar testowy: Tumba–Lida.';
  for(const p of shown){
   const b=document.createElement('button');b.type='button';b.className='nt-search-result secondary';
   const n=document.createElement('strong');n.textContent=p.name;
   const d=document.createElement('small');d.textContent=p.detail;
   b.append(n,d);b.addEventListener('click',()=>{input.value=p.name;input.blur();onSelect([p.lat,p.lon],p);clear();});results.append(b);
  }
 }
 // Android keyboards may keep isComposing=true until a word is committed.
 // Searching is read-only: it is safe to show provisional text without modifying the input.
 let lastLive=null;
 function liveUpdate(){
  if(input.value===lastLive)return;
  lastLive=input.value;render(true);
 }
 input.addEventListener('input',liveUpdate);
 input.addEventListener('compositionupdate',()=>{root.requestAnimationFrame(liveUpdate);});
 input.addEventListener('compositionend',liveUpdate);
 input.addEventListener('keyup',liveUpdate);
 input.addEventListener('focus',()=>{lastLive=null;liveUpdate();});
 form.addEventListener('submit',e=>{e.preventDefault();input.blur();render(false);});
 return {clear};
}
// Pixel-width outline from a road centreline, not a surveyed road boundary.
function outlinePixels(points,half=5){
 const pts=points.filter((p,i)=>!i||Math.hypot(p.x-points[i-1].x,p.y-points[i-1].y)>0.01);
 if(pts.length<2)return [];
 const normals=pts.slice(1).map((p,i)=>{const dx=p.x-pts[i].x,dy=p.y-pts[i].y,len=Math.hypot(dx,dy);return {x:-dy/len,y:dx/len};});
 const edges=side=>pts.map((p,i)=>{
  const a=normals[Math.max(0,i-1)],b=normals[Math.min(i,normals.length-1)];
  let x=a.x+b.x,y=a.y+b.y,len=Math.hypot(x,y);
  if(len<0.01){x=b.x;y=b.y;len=1;}
  x/=len;y/=len;const scale=Math.min(half*2,half/Math.max(.5,x*b.x+y*b.y));
  return {x:p.x+side*x*scale,y:p.y+side*y*scale};
 });
 return [...edges(1),...edges(-1).reverse()];
}
function makeHighlighter(map,L){
 const pane=map.getPane('ntSearchHighlight')||map.createPane('ntSearchHighlight');
 pane.style.zIndex='390';pane.style.pointerEvents='none';
 const layer=L.layerGroup().addTo(map);let current=null;
 function clear(){current=null;layer.clearLayers();}
 function draw(){
  layer.clearLayers();if(!current)return;
  const {coords,p}=current,z=map.getZoom();
  if(p?.lines?.length){
   for(const line of p.lines){
    const outline=outlinePixels(line.map(ll=>map.project(ll,z)));
    if(outline.length){
     const boundary=outline.map(pt=>map.unproject(L.point(pt.x,pt.y),z));
     const style={pane:'ntSearchHighlight',opacity:1,fill:false,interactive:false,lineJoin:'round'};
     L.polygon(boundary,{...style,color:'#353535',weight:4.5}).addTo(layer);
     L.polygon(boundary,{...style,color:'#ffe000',weight:2.5}).addTo(layer);
    }
   }
  }else if(p?.source==='OSM'){
   const icon=L.divIcon({className:'nt-search-pin',iconSize:[24,32],iconAnchor:[12,31],html:'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="32" viewBox="0 0 24 32" aria-hidden="true"><path d="M12 30.5C9 25 1.8 17.4 1.8 11.6a10.2 10.2 0 1 1 20.4 0C22.2 17.4 15 25 12 30.5Z" fill="#ffe000" stroke="#353535" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="11.5" r="3.7" fill="#353535"/></svg>'});
   L.marker(coords,{pane:'ntSearchHighlight',icon,interactive:false,keyboard:false}).addTo(layer);
  }
 }
 map.on('zoomend',draw);map.on('click',clear);
 return {show(coords,p){clear();current={coords,p};if(p?.lines?.length){map.fitBounds(L.latLngBounds(p.lines.flat()),{padding:[36,36],maxZoom:17,animate:false});}else map.setView(coords,Math.max(14,map.getZoom()),{animate:false});draw();},clear};
}
root.NTPlaceSearch=Object.freeze({search,bind,outlinePixels,makeHighlighter});
})(window);
