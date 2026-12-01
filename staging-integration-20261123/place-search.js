/* Local pilot index, derived from staging-app/data/tumba-lida.json.
   © OpenStreetMap contributors, ODbL. Coverage: named objects in the existing pilot only. */
(function(root){
'use strict';
const osm=[{"name":"Grödingevägen","lat":59.1897416,"lon":17.819977,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:5133882"},{"name":"Tumba Torg","lat":59.1986689,"lon":17.8379716,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:9664074"},{"name":"Tumba Torg","lat":59.1989666,"lon":17.8376509,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:9664075"},{"name":"Tumba Torg","lat":59.1989559,"lon":17.8380606,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:9664076"},{"name":"Tumba Torg","lat":59.1990964,"lon":17.8364308,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:62136389"},{"name":"Bruksvägen","lat":59.2016318,"lon":17.82418,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:83482317"},{"name":"Finkmossvägen","lat":59.1686293,"lon":17.8229203,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:123491155"},{"name":"Tumba Torg","lat":59.1992853,"lon":17.8367703,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:379093730"},{"name":"Tumba Torg","lat":59.1991594,"lon":17.8383101,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:380978795"},{"name":"Tumba Torg","lat":59.199055,"lon":17.8378744,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:380978796"},{"name":"Peter Mommas väg","lat":59.2018028,"lon":17.8232564,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:1137252088"},{"name":"Grytstigen","lat":59.1933177,"lon":17.8529338,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:1137257538"},{"name":"Bruksvägen","lat":59.2014592,"lon":17.8229824,"detail":"Odcinek ulicy · Tumba–Lida · OSM","source":"OSM","id":"way:1197316323"}];
const normalize=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('sv-SE').trim().replace(/\s+/g,' ');
function valid(p){return p&&typeof p.name==='string'&&p.name.trim()&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;}
function search(query,local=[]){
 const q=normalize(query);if(!q)return [];
 const m=q.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
 if(m){const lat=Number(m[1]),lon=Number(m[2]);return Math.abs(lat)<=90&&Math.abs(lon)<=180?[{name:query,lat,lon,detail:'Współrzędne'}]:[];}
 const score=p=>{const n=normalize(p.name);return n===q?0:n.startsWith(q)?1:2;};
 return [...local,...osm].filter(valid).filter(p=>normalize(p.name).includes(q)).sort((a,b)=>score(a)-score(b)||a.name.localeCompare(b.name,'sv')).slice(0,30);
}
function bind({form,input,status,results,local,onSelect}){
 function clear(){results.replaceChildren();status.hidden=true;}
 input.addEventListener('input',clear);
 form.addEventListener('submit',e=>{
  e.preventDefault();clear();const query=input.value.trim();if(!query)return;
  const found=search(query,local());
  status.hidden=false;status.textContent=found.length?'Wyniki: '+found.length:'Brak wyników w dostępnych danych. Obszar testowy: Tumba–Lida.';
  for(const p of found){
   const b=document.createElement('button');b.type='button';b.className='nt-search-result secondary';
   const n=document.createElement('strong');n.textContent=p.name;
   const d=document.createElement('small');d.textContent=p.detail+(p.source==='OSM'?' · '+p.lat.toFixed(5)+', '+p.lon.toFixed(5):'');
   b.append(n,d);b.addEventListener('click',()=>{onSelect([p.lat,p.lon]);clear();});results.append(b);
  }
 });
 return {clear};
}
root.NTPlaceSearch=Object.freeze({search,bind});
})(window);
