/* Read-only route geometry audit. No rerouting, point reordering or legal conclusions.
   Evidence: OSM way 5133882, user supplied API full.json; access=no, psv=yes.
   © OpenStreetMap contributors, ODbL. Pilot evidence is not current legal advice. */
(function(root){
'use strict';
const NEAR=50,END_CLEAR=75,MIN_REMAIN=100;
const evidence=[{name:'Grödingevägen',id:'way:5133882',line:[{lat:59.1891495,lon:17.8197165},{lat:59.1898969,lon:17.8200408},{lat:59.1903336,lon:17.8202375}]}];
const valid=p=>Number.isFinite(p?.lat)&&Number.isFinite(p?.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
function xy(p,origin){return {x:(p.lon-origin.lon)*111195*Math.cos(origin.lat*Math.PI/180),y:(p.lat-origin.lat)*111195};}
function nearLine(point,line){
 let best={distance:Infinity,along:0,total:0},along=0;
 for(let i=1;i<line.length;i++){
  const a=xy(line[i-1],point),b=xy(line[i],point),dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
  if(!len)continue;
  const t=Math.max(0,Math.min(1,-(a.x*dx+a.y*dy)/(len*len)));
  const d=Math.hypot(a.x+t*dx,a.y+t*dy);
  if(d<best.distance)best={distance:d,along:along+t*len,total:0};
  along+=len;
 }
 best.total=along;return best;
}
function distance(a,b){const p=xy(a,b);return Math.hypot(p.x,p.y);}
function possibleRoad(s){
 // Require both an approximately direct corridor crossing the known restricted fragment
 // and the calculated route avoiding its midpoint. This is only a possible explanation.
 return evidence.find(e=>{
  const mid=e.line[1],direct=nearLine(mid,[s.from,s.to]);
  return direct.distance<=45&&direct.along>=15&&direct.total-direct.along>=15&&nearLine(mid,s.points).distance>35;
 })||null;
}
function audit(segs,waypoints){
 const alerts=[];
 for(let i=0;i<segs.length;i++){
  const s=segs[i];
  if(s.status!=='routed'||s.mode!=='drive'||!valid(s.from)||!valid(s.to)||!Array.isArray(s.points)||s.points.length<2||!s.points.every(valid))continue;
  // Do not mistake a routing snap near either endpoint for a detour.
  if(distance(s.from,s.points[0])>NEAR||distance(s.to,s.points.at(-1))>NEAR)continue;
  for(let j=i+2;j<waypoints.length;j++){
   const p=waypoints[j];if(!valid(p)||distance(p,s.from)<END_CLEAR||distance(p,s.to)<END_CLEAR)continue;
   const hit=nearLine(p,s.points);
   if(hit.distance>NEAR||hit.along<END_CLEAR||hit.total-hit.along<MIN_REMAIN)continue;
   const road=possibleRoad(s);
   alerts.push({index:i,from:i+1,to:i+2,later:j+1,distance:Math.round(hit.distance),road:road?.name||null});
  }
 }
 return alerts;
}
function title(a){return 'Wykryto objazd – punkty '+a.from+'–'+a.to;}
function detail(a){return 'Trasa prowadzi w pobliżu punktu '+a.later+' przed osiągnięciem punktu '+a.to+'.';}
function reason(a){return a.road?'Możliwa przyczyna: ograniczenie dostępu według OSM – '+a.road+'. Przyczyna niepotwierdzona.':'Przyczyna objazdu nie została ustalona.';}
root.NTDetourAudit=Object.freeze({audit,title,detail,reason});
})(window);
