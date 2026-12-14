// Offline tests for visibility of the last placed waypoint.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
const planner=fs.readFileSync('staging-account-edit-preview-20261204/planner.html','utf8');

const take=name=>{const start=planner.indexOf('function '+name+'('),end=planner.indexOf('\n}',start);assert.ok(start>=0&&end>start);return planner.slice(start,end+2);};
const pan=new Function(take('placementPan')+';return placementPan;')();
const size={x:400,y:800},rect={left:0,top:0,right:400,bottom:800};
const mobile={left:0,top:470,right:400,bottom:800};
test('last point: unchanged when visible; minimal upward shift when covered',()=>{
 assert.deepEqual(pan({x:180,y:300},size,rect,mobile,false,true),{x:0,y:0});
 assert.deepEqual(pan({x:180,y:450},size,rect,mobile,false,true),{x:0,y:28});
 assert.deepEqual(pan({x:180,y:620},size,rect,mobile,false,true),{x:0,y:198});
});
test('last point: dynamic panel height and map offset',()=>{
 const mapRect={left:10,top:100,right:410,bottom:900};
 assert.deepEqual(pan({x:180,y:620},size,mapRect,{left:10,top:770,right:410,bottom:900},false,true),{x:0,y:0});
 assert.deepEqual(pan({x:180,y:620},size,mapRect,{left:10,top:500,right:410,bottom:900},false,true),{x:0,y:268});
});
test('last point: Mac sidebar, collapsed and below-panel cases',()=>{
 const s={x:1200,y:800},r={left:0,top:0,right:1200,bottom:800},panel={left:880,top:12,right:1188,bottom:500};
 assert.deepEqual(pan({x:920,y:200},s,r,panel,true,true),{x:88,y:0});
 assert.deepEqual(pan({x:920,y:600},s,r,panel,true,true),{x:0,y:0});
 assert.deepEqual(pan({x:920,y:200},s,r,panel,true,false),{x:0,y:0});
});
test('last point: no zoom, stale focus rejected and no pan for visible point',()=>{
 let offset=[],focus={id:'p',key:'key',epoch:0};
 const map={latLngToContainerPoint:()=>({x:180,y:620}),getSize:()=>size,getContainer:()=>({getBoundingClientRect:()=>rect}),panBy:(v,o)=>offset.push([v,o])};
 const el=()=>({parentElement:{dataset:{}},getBoundingClientRect:()=>mobile});
 const window={matchMedia:()=>({matches:false})};
 const trip={waypoints:[{id:'p',lat:59,lon:18}]};
 const run=new Function('map','el','window','trip','placementFocus','accountEpoch','routeGeometryKey',take('placementPan')+'\n'+ 'function visiblePlacementToolRects(){return [];}\n'+take('ensurePlacedPointVisible')+';return ensurePlacedPointVisible;')(map,el,window,trip,focus,0,()=>'key');
 run({...focus});assert.equal(offset.length,0);
 run(focus);assert.deepEqual(offset,[[[0,198],{animate:false}]]);
});
test('last point: placement and automatic calculation use focus, not global fitting',()=>{
 assert.match(take('addPickedWaypoint'),/rememberPlacedPoint\(trip\.waypoints\.at\(-1\)\)/);
 assert.doesNotMatch(take('addPickedWaypoint'),/\bfit\(/);
 assert.match(take('commitInsertedPoint'),/rememberPlacedPoint\(trip\.waypoints\[index\+1\]\)/);
 assert.match(planner,/if\(automatic&&focus\)schedulePlacedPointVisibility\(focus\);else fit\(\);/);
 assert.match(planner,/map\.on\('dragstart',\(\)=>\{placementFocus=null;\}\)/);
});

test('last point: Mac dock clears marker overlapping a tool but not the panel',()=>{
 const s={x:960,y:740},r={left:0,top:0,right:960,bottom:740};
 const panel={left:640,top:12,right:948,bottom:620};
 const tools=[{left:585,top:154,right:631,bottom:200},{left:585,top:210,right:631,bottom:256}];
 assert.deepEqual(pan({x:578,y:182},s,r,panel,true,true,tools),{x:41,y:0});
 assert.deepEqual(pan({x:670,y:182},s,r,panel,true,true,tools),{x:133,y:0});
 assert.deepEqual(pan({x:520,y:182},s,r,panel,true,true,tools),{x:0,y:0});
 assert.deepEqual(pan({x:578,y:350},s,r,panel,true,true,tools),{x:0,y:0});
});
test('last point: mobile tools and panel handled together',()=>{
 const tools=[{left:344,top:130,right:390,bottom:176},{left:344,top:390,right:390,bottom:452}];
 assert.deepEqual(pan({x:338,y:151},size,rect,mobile,false,true,tools),{x:42,y:0});
 assert.deepEqual(pan({x:338,y:620},size,rect,mobile,false,true,tools),{x:42,y:198});
 assert.deepEqual(pan({x:180,y:300},size,rect,mobile,false,true,tools),{x:0,y:0});
});
test('last point: dock rects respect map origin and collapsed panel',()=>{
 const s={x:960,y:740},r={left:100,top:80,right:1060,bottom:820};
 const dock=[{left:990,top:200,right:1036,bottom:246}];
 assert.deepEqual(pan({x:880,y:140},s,r,null,true,false,dock),{x:38,y:0});
});
test('last point: tool rectangles measured dynamically and hidden controls excluded',()=>{
 const make=(r,visibility='visible',display='block',hasRect=true)=>({getClientRects:()=>hasRect?[r]:[],getBoundingClientRect:()=>r,style:{visibility,display}});
 const tile={left:10,top:20,right:56,bottom:66};
 const zoom={left:300,top:500,right:346,bottom:592};
 let selector='';
 const document={querySelectorAll:s=>{selector=s;return [make(tile),make(zoom),make(tile,'hidden'),make(tile,'visible','none'),make(tile,'visible','block',false)];}};
 const window={getComputedStyle:n=>n.style};
 const get=new Function('document','window',take('visiblePlacementToolRects')+';return visiblePlacementToolRects;')(document,window);
 assert.deepEqual(get(),[tile,zoom]);
 assert.match(selector,/#nt-planner-map-tools \.nt-tool-tile/);
 assert.match(selector,/#nt-desktop-panel-toggle/);
 assert.match(selector,/\.leaflet-control-zoom/);
 assert.match(take('ensurePlacedPointVisible'),/visiblePlacementToolRects\(\)/);
});
