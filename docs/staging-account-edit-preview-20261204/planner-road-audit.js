/* Read-only OSM diagnostic. No routing, storage, or access authorization. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.NTPlannerRoadAudit=api;})(globalThis,function(){
'use strict';
function encode(points,R){
 let out='',lat=0,lon=0;
 function delta(d){let v=d<0?-2*d-1:2*d;while(v>=32){out+=String.fromCharCode((v%32)+32+63);v=Math.floor(v/32);}out+=String.fromCharCode(v+63);}
 for(const raw of points){const p=R.coord(raw),a=Math.round(p.lat*1e6),b=Math.round(p.lon*1e6);delta(a-lat);delta(b-lon);lat=a;lon=b;}
 return out;
}
function traceEdges(trace,points,R){
 if(!trace||typeof trace.shape!=='string'||!Array.isArray(trace.edges)||!trace.edges.length||trace.edges.length>4000)throw Error('Brak pełnych atrybutów przebiegu.');
 const decoded=R.decodePolyline6(trace.shape);
 if(decoded.length!==points.length||decoded.some((p,i)=>p.lat!==points[i].lat||p.lon!==points[i].lon)){
 const metres=(a,b)=>{const k=Math.PI/180,h=Math.sin((b.lat-a.lat)*k/2)**2+Math.cos(a.lat*k)*Math.cos(b.lat*k)*Math.sin((b.lon-a.lon)*k/2)**2;return Math.round(1274201760*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h)))))/100;};
 const first=metres(points[0],decoded[0]),last=metres(points.at(-1),decoded.at(-1));
 const mismatch=decoded.length===points.length?decoded.filter((p,i)=>p.lat!==points[i].lat||p.lon!==points[i].lon).length:null;
 throw Error('Niezgodność geometrii: wejście '+points.length+' punktów, odpowiedź '+decoded.length+'; odchylenie początku '+first+' m, końca '+last+' m'+(mismatch===null?'':'; różne punkty '+mismatch)+' — nie przypisano dróg');
 }
 let end=0;const out=[];
 // ROADCHECK-01 E1.1: kolejność, położenie i kierunek każdego fragmentu. Zły typ kierunku = null, czyli kierunek nieustalony.
 for(const e of trace.edges){if(!Number.isInteger(e.begin_shape_index)||!Number.isInteger(e.end_shape_index)||e.begin_shape_index!==end||e.end_shape_index<=end||e.end_shape_index>=decoded.length||!Number.isSafeInteger(e.way_id)||e.way_id<=0)throw Error('Niepełne pokrycie lub identyfikatory dróg.');end=e.end_shape_index;
  out.push(Object.freeze({id:e.way_id,from:e.begin_shape_index,to:e.end_shape_index,forward:typeof e.forward==='boolean'?e.forward:null,traversability:['forward','backward','both','none'].includes(e.traversability)?e.traversability:null}));}
 if(end!==decoded.length-1)throw Error('Niepełne pokrycie trasy drogami.');
 return out;
}
const traceIds=(trace,points,R)=>[...new Set(traceEdges(trace,points,R).map(e=>e.id))];
// Wspólna lista bez powtórzeń dla całej kontroli. Limit sprawdza wywołujący, zawsze po usunięciu powtórzeń.
const unique=lists=>[...new Set(lists.flat())];
// Pełna, poprawna odpowiedź Overpass albo wyjątek. Brak drogi o danym numerze nie jest błędem: evaluate() oznaczy ją jako niesprawdzoną.
function parseWays(text,ids){
 const data=JSON.parse(text),asked=new Set(ids),seen=new Set();
 if(!data||typeof data!=='object'||!Array.isArray(data.elements)||data.remark)throw Error('Niepełna odpowiedź OSM.');
 for(const w of data.elements){
  if(!w||w.type!=='way'||!asked.has(w.id)||seen.has(w.id))throw Error('Nieoczekiwany element OSM.');
  if(w.tags!==undefined&&(!w.tags||typeof w.tags!=='object'||Array.isArray(w.tags)||Object.values(w.tags).some(v=>typeof v!=='string')))throw Error('Nieprawidłowe tagi OSM.');
  seen.add(w.id);
 }
 const m=/^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}Z$/.exec(data.osm3s?.timestamp_osm_base||'');
 return {elements:data.elements,date:m?m[3]+'.'+m[2]+'.'+m[1]:''};
}
function evaluate(ids,data,A){
 if(!Array.isArray(data?.elements)||data.remark)throw Error('Niepełne dane OSM.');
 const byId=new Map(data.elements.filter(x=>x.type==='way'&&x.visible!==false).map(x=>[x.id,x]));
 return ids.map(id=>{const w=byId.get(id);if(!w||!w.tags||typeof w.tags.highway!=='string')return {id,status:'missing',reason:'Brak klasyfikacji źródłowej OSM.'};const r=A.assess({match:'exact',osm:w.tags});return {id,status:r.status,reason:r.reason};});
}
return Object.freeze({encode,traceEdges,traceIds,unique,parseWays,evaluate});
});