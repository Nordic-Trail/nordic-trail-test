'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const create = require('./private-route-library.js');
const R1 = '00000000-0000-4000-8000-000000000001';
const R2 = '00000000-0000-4000-8000-000000000002';
const item = (id='r1', name='Test') => ({id,name,data:{version:2,trip:{waypoints:[]},routes:{}},manualGaps:[]});
const row = (i=item(), revision=R1, user_id='u1') => ({user_id,route_id:i.id,item:i,revision});
function fixture(initial=[]){
 let rows=structuredClone(initial), user='u1', auth='u1';
 const db={auth:{getUser:async()=>({data:{user:{id:auth}}})},from(table){
  assert.equal(table,'saved_routes');
  let op='select', payload, filters=[];
  const match=r=>filters.every(([k,v])=>r[k]===v);
  const q={
   select(){return q}, eq(k,v){filters.push([k,v]);return q},
   order(){return q}, range(a,b){return Promise.resolve({data:rows.filter(match).sort((a,b)=>a.route_id.localeCompare(b.route_id)).slice(a,b+1)})},
   insert(p){if(rows.some(r=>r.user_id===p.user_id&&r.route_id===p.route_id))return Promise.resolve({error:{code:'23505'}});rows.push({...structuredClone(p),revision:R1});return Promise.resolve({error:null})},
   update(p){op='update';payload=p;return q},
   async maybeSingle(){const r=rows.find(match);if(!r)return {data:null};if(op==='update'){r.item=structuredClone(payload.item);r.revision=R2}return {data:structuredClone(r)}}
  };return q;
 }};
 return {lib:create(()=>({db,userId:user})),rows,changeUser:v=>user=v,changeAuth:v=>auth=v};
}
test('empty library',async()=>assert.deepEqual(await fixture().lib.list('u1'),[]));
test('list filters account',async()=>{const f=fixture([row(),row(item('r2'),R1,'u2')]);assert.deepEqual(await f.lib.list('u1'),[item()])});
test('list paginates',async()=>{const f=fixture(Array.from({length:101},(_,i)=>row(item('r'+String(i).padStart(3,'0')))));assert.equal((await f.lib.list('u1')).length,101)});
test('save',async()=>{const f=fixture();assert.deepEqual(await f.lib.save('u1',item()),{status:'saved',id:'r1'});assert.equal(f.rows.length,1)});
test('identical retry is idempotent',async()=>{const f=fixture([row()]);assert.equal((await f.lib.save('u1',item())).status,'already_saved');assert.equal(f.rows.length,1)});
test('duplicate different item conflicts',async()=>{const f=fixture([row()]);await assert.rejects(f.lib.save('u1',item('r1','Other')),{code:'ROUTE_ID_CONFLICT'});assert.equal(f.rows[0].item.name,'Test')});
test('invalid route rejected',async()=>{await assert.rejects(fixture().lib.save('u1',{id:'r1'}),{code:'INVALID_ROUTE'})});
test('changed local account rejected',async()=>{const f=fixture();f.changeUser('u2');await assert.rejects(f.lib.list('u1'),{code:'ACCOUNT_CHANGED'})});
test('changed verified account rejected',async()=>{const f=fixture();f.changeAuth('u2');await assert.rejects(f.lib.list('u1'),{code:'ACCOUNT_CHANGED'})});
test('read with revision',async()=>{const f=fixture([row()]);assert.deepEqual(await f.lib.getVersioned('u1','r1'),{item:item(),revision:R1});assert.deepEqual(await f.lib.get('u1','r1'),item())});
test('missing route rejected',async()=>{await assert.rejects(fixture().lib.getVersioned('u1','r1'),{code:'ROUTE_NOT_FOUND'})});
test('update uses current revision',async()=>{const f=fixture([row()]);assert.deepEqual(await f.lib.update('u1',item('r1','Changed'),R1),{item:item('r1','Changed'),revision:R2})});
test('stale revision cannot overwrite',async()=>{const f=fixture([row(item(),R2)]);await assert.rejects(f.lib.update('u1',item('r1','Changed'),R1),{code:'ROUTE_VERSION_CONFLICT'});assert.equal(f.rows[0].item.name,'Test')});
