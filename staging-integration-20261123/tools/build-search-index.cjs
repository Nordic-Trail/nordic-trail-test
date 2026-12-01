/* NORDIC TRAIL pilot index builder. Input: downloaded OSM API 0.6 JSON or
   Overpass JSON. Output: named objects only, with OSM attribution.
   No live calls, credentials, editor usernames, or unrelated tags in output.
   Run: node build-search-index.cjs input.json output.json
   Keep distinct IDs: grouping streets by area/connectivity is a separate step. */
'use strict';
function build(data){
 if(!Array.isArray(data?.elements))throw Error('Missing OSM elements');
 const elements=data.elements;
 const valid=p=>Number.isFinite(p?.lat)&&Number.isFinite(p?.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
 const nodes=new Map(elements.filter(e=>e.type==='node'&&valid(e)).map(e=>[e.id,[e.lat,e.lon]]));
 const ways=new Map(elements.filter(e=>e.type==='way').map(e=>[e.id,e]));
 const geom=e=>{
  if(Array.isArray(e.geometry)&&e.geometry.length>=2&&e.geometry.every(valid))return e.geometry.map(p=>[p.lat,p.lon]);
  if(Array.isArray(e.nodes)&&e.nodes.length>=2&&e.nodes.every(id=>nodes.has(id)))return e.nodes.map(id=>nodes.get(id));
  return null;
 };
 function kind(e){
  const t=e.tags||{};
  if(['city','town','village','hamlet','suburb','locality','isolated_dwelling','neighbourhood'].includes(t.place))return 'place';
  if(t.natural==='water'&&!['river','canal','ditch','stream'].includes(t.water)||t.waterway==='riverbank')return 'water';
  if(t.type==='route'&&['hiking','foot','walking'].includes(t.route))return 'trail';
  if(['path','footway','bridleway','steps','pedestrian'].includes(t.highway))return 'trail';
  if(['motorway','trunk','primary','secondary','tertiary','unclassified','residential','living_street','service','track','road','motorway_link','trunk_link','primary_link','secondary_link','tertiary_link'].includes(t.highway))return 'street';
  return null;
 }
 const detail={place:'Miejscowość lub obszar',water:'Woda',trail:'Szlak lub ścieżka',street:'Ulica lub droga'};
 const records=[],seen=new Set(),skipped={missingGeometry:0};
 for(const e of elements){
  const name=typeof e.tags?.name==='string'?e.tags.name.trim():'',type=kind(e),id=e.type+':'+e.id;
  if(!name||!type||seen.has(id))continue;
  let lines=[],point=null,partial=false;
  if(e.type==='node'&&valid(e))point=[e.lat,e.lon];
  else if(e.type==='way'){
   const line=geom(e);
   if(line){point=line[Math.floor((line.length-1)/2)];if(type==='street'||type==='trail')lines=[line];}
  }else if(e.type==='relation'){
   const members=(e.members||[]).filter(m=>m.type==='way');
   const parts=members.map(m=>geom(m)||geom(ways.get(m.ref)||{})).filter(Boolean);
   if(parts.length){point=parts[0][Math.floor((parts[0].length-1)/2)];partial=true;if(type==='trail')lines=parts;}
   else if(valid(e.center)){point=[e.center.lat,e.center.lon];partial=true;}
  }
  if(!point&&valid(e.center)){point=[e.center.lat,e.center.lon];partial=true;}
  if(!point){skipped.missingGeometry++;continue;}
  seen.add(id);
  records.push({id,name,kind:type,lat:point[0],lon:point[1],lines,detail:detail[type]+' · OSM'+(partial?' · fragment / położenie orientacyjne':type==='water'&&e.type!=='node'?' · położenie orientacyjne':''),source:'OSM',geometryStatus:partial?'partial':lines.length?'available':'point'});
 }
 records.sort((a,b)=>a.name.localeCompare(b.name,'sv')||a.id.localeCompare(b.id));
 return {schemaVersion:1,source:'OpenStreetMap',attribution:'© OpenStreetMap contributors',attributionUrl:'https://www.openstreetmap.org/copyright',license:'ODbL-1.0',records,skipped};
}
module.exports={build};
if(require.main===module){
 const fs=require('node:fs');
 const [input,output]=process.argv.slice(2);
 if(!input||!output)throw Error('Usage: node build-search-index.cjs input.json output.json');
 const result=build(JSON.parse(fs.readFileSync(input,'utf8')));
 fs.writeFileSync(output,JSON.stringify(result));
 console.log('Named records:',result.records.length,'Skipped:',result.skipped);
}
