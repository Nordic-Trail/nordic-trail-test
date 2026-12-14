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
 const run=new Function('map','el','window','trip','placementFocus','accountEpoch','routeGeometryKey',take('placementPan')+'\n'+take('ensurePlacedPointVisible')+';return ensurePlacedPointVisible;')(map,el,window,trip,focus,0,()=>'key');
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
