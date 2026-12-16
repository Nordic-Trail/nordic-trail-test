import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
const require=createRequire(import.meta.url);
const M=require('../staging-trips/route-model.js'), I=require('../staging-trips-integrated/integration-model.js');
const dir='staging-account-edit-preview-20261204/';
const html=fs.readFileSync(dir+'planner.html','utf8');
const read=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
const logic=[
 read('function updateSaveButton','async function showSaveDialog'),
 read('function planFingerprint','function workingBeforeUnload'),
 read('async function commitNamedRoute','// ---- Etap 4c:'),
 read('function truncateAccountRouteName',"el('account-conflict-copy').addEventListener"),
 read('function isCompleteRoute()', '\n'),
 read('function accountContextValid(', '\n')
].join('\n');
function app(){
 const nodes={},el=id=>nodes[id]??={value:'',open:false,close(){this.open=false},querySelector(){return el('submit')}};
 el('save-dialog').open=true;el('save-route-name').value='TEST 16.12';
 const trip=M.add(M.add(M.emptyTrip(),{lat:59,lon:17,kind:'start'}),{lat:59.01,lon:17,kind:'finish',mode:'walk'});
 const rows=new Map(),session=new Map(),messages=[];
 const bridge={
 async save(owner,item){if(rows.has(item.id))assert.deepEqual(rows.get(item.id),item);rows.set(item.id,item);},
 async getVersioned(owner,id){return {item:rows.get(id),revision:'r1'}},
 async update(owner,item,revision){assert.equal(revision,'r1');rows.set(item.id,item);return {item,revision:'r2'}}
 };
 const x={M,I,trip,rows,bridge,session,messages,el,crypto:globalThis.crypto,document:{},routes:{},activeGapDraft:null,
 accountEpoch:1,saveOwner:'A',owner:'A',saveGeneration:1,accountRouteOwner:null,accountOriginal:null,accountRevision:null,
 firstAttempt:null,currentRouteId:null,accountEditing:false,accountSaving:false,accountCopyAttempt:null,closeBaseline:null,
 busy:false,selected:null,picking:false,exitAfterSave:false,accountLibraryId:()=>x.owner,routeReadOnly:()=>false,
 packManualGapDrafts:()=>x.gaps||[],setBusy:b=>{x.busy=b;x.updateSaveButton()},showToast:m=>messages.push(m),
 remember(){},fitNameField(){},syncWorkingDraft(){},updateQuick(){x.updateSaveButton()},
 prepareRoute:item=>item,window:{parent:{NTSessionRouteLibrary:{bind:()=>bridge},NTRouteIntegrity:{canonical:JSON.stringify}}},
 sessionStorage:{setItem:(k,v)=>session.set(k,v),removeItem:k=>session.delete(k)},
 applyAccountSaved(saved){x.accountOriginal=saved.item;x.trip=saved.item.data.trip;x.accountRevision=saved.revision;x.currentRouteId=saved.item.id;x.closeBaseline=x.planFingerprint()},
 applyAccountRoute(owner,id,saved){x.accountRouteOwner=owner;x.accountEditing=true;x.applyAccountSaved(saved)},
 showAccountConflict(){x.conflict=true}};
 vm.runInNewContext(logic,x);return x;
}
test('UI24-3 first save blocks double tap and preserves name',async()=>{
 const x=app();x.updateSaveButton();assert.equal(x.el('quick-done').disabled,false);
 let calls=0;const insert=x.bridge.save;x.bridge.save=(...a)=>{calls++;return insert(...a)};
 const p=x.commitNamedRoute();assert.ok(x.el('quick-done').disabled);await x.commitNamedRoute();await p;
 assert.equal(calls,1);assert.equal(x.rows.size,1);assert.equal(x.trip.name,'TEST 16.12');assert.ok(x.el('quick-done').disabled);
});
test('UI24-3 retry after a lost response reuses id',async()=>{
 const x=app(),insert=x.bridge.save;x.bridge.save=async(...a)=>{await insert(...a);throw Error('offline')};
 await x.commitNamedRoute();assert.equal(x.el('quick-done').disabled,false);assert.ok(x.el('save-dialog').open);
 x.bridge.save=insert;await x.commitNamedRoute();assert.equal(x.rows.size,1);assert.ok(x.accountRevision);assert.ok(x.el('quick-done').disabled);
});
test('UI24-3 rename, undo, point and manual gap',async()=>{
 const x=app();await x.commitNamedRoute();const original=x.trip;
 for(const t of [M.renameTrip(original,'Inna'),M.change(original,'p2',{name:'Punkt 2A'}),{...original,waypoints:original.waypoints.map((p,i)=>i?{...p,lat:59.02}:p)}]){
  x.trip=t;x.updateSaveButton();assert.equal(x.el('quick-done').disabled,false);
  x.trip=original;x.updateSaveButton();assert.ok(x.el('quick-done').disabled);
 }
 x.gaps=[{via:[{lat:59,lon:17}]}];x.updateSaveButton();assert.equal(x.el('quick-done').disabled,false);
 x.gaps=[];x.updateSaveButton();assert.ok(x.el('quick-done').disabled);
});
test('UI24-3 update same row directly, no update without changes',async()=>{
 const x=app();await x.commitNamedRoute();const id=x.currentRouteId;
 x.saveCurrent();assert.equal(x.accountRevision,'r1');
 x.trip=M.renameTrip(x.trip,'Nowa nazwa');x.saveCurrent();x.saveCurrent();await new Promise(r=>setImmediate(r));
 assert.equal(x.rows.size,1);assert.equal(x.rows.get(id).name,'Nowa nazwa');assert.equal(x.accountRevision,'r2');
 assert.equal(x.el('save-dialog').open,false);assert.ok(x.el('quick-done').disabled);
});
test('UI24-3 failed update keeps a tab draft and permits retry',async()=>{
 const x=app();await x.commitNamedRoute();const update=x.bridge.update;
 x.trip=M.renameTrip(x.trip,'Zmiana');x.el('save-route-name').value=x.trip.name;
 x.bridge.update=async()=>{throw Error('offline')};await x.commitAccountRoute(false);
 assert.equal(x.session.size,1);assert.equal(x.el('quick-done').disabled,false);
 x.bridge.update=update;await x.commitAccountRoute(false);assert.equal(x.session.size,0);assert.ok(x.el('quick-done').disabled);
});
test('UI24-3 changed session does not apply late response',async()=>{
 const x=app(),p=x.commitNamedRoute();x.saveGeneration++;await p;assert.equal(x.currentRouteId,null);assert.equal(x.messages.length,0);
});
test('UI24-3 stale revision cannot overwrite account',async()=>{
 const x=app();await x.commitNamedRoute();x.trip=M.renameTrip(x.trip,'Zmiana');x.el('save-route-name').value=x.trip.name;
 x.bridge.update=async()=>{throw {code:'ROUTE_VERSION_CONFLICT'}};await x.commitAccountRoute(false);
 assert.equal(x.conflict,true);assert.equal(x.rows.get(x.currentRouteId).name,'TEST 16.12');assert.equal(x.el('quick-done').disabled,false);
});
test('UI24-3 minimal dialog and published copies',()=>{
 const form=read('<dialog id="save-dialog"','</dialog>');
 assert.doesNotMatch(form,/save-route-scope|save-gap-summary|GPX/);assert.match(form,/>Anuluj</);assert.match(form,/>Zapisz</);
 for(const p of [dir+'planner.html',dir+'index.html',dir+'library-integration.js','library-b4.3/library-panel.js'])assert.equal(fs.readFileSync(p,'utf8'),fs.readFileSync('docs/'+p,'utf8'));
});
