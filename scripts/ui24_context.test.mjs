import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const path='staging-account-edit-preview-20261204/planner.html';
const html=fs.readFileSync(path,'utf8');
test('UI24-4 zgodność z Pages',()=>assert.equal(html,fs.readFileSync('docs/'+path,'utf8')));
const body=html.slice(html.indexOf('function updatePlannerSections('),html.indexOf('function updateQuick(){'));
for(const [title,args,visible] of [
 ['pusty planer',[0,false,false,false],[]],
 ['Start',[0,false,false,true,'start'],[]],
 ['po starcie',[1,false,false,false],[]],
 ['Cel',[1,false,false,true,'finish'],[]],
 ['pośredni',[1,false,false,true,'stop'],['cancel-pick']],
 ['bez celu',[2,false,true,false],['point-list-section']],
 ['błąd obliczeń',[2,true,false,false],['nt-context-cancel','point-list-section']],
 ['obliczona',[2,true,true,false],['nt-context-cancel','point-list-section','summary-section']],
 ['wstawianie',[2,true,true,true,'insert'],['cancel-pick','point-list-section','summary-section']],
 ['edycja startu',[1,false,false,false,'stop','id'],['nt-context-cancel']]
])test('UI24-4 '+title,()=>{
 const fields={};
 vm.runInNewContext(body+'\nupdatePlannerSections(...args)',{args,el:id=>fields[id]??={}});
 assert.deepEqual(Object.keys(fields).filter(id=>!fields[id].hidden),visible);
});
for(const kind of ['start','finish'])test('UI24-4 ponowne kliknięcie '+kind,()=>{
 const changes=[];
 vm.runInNewContext(html.slice(html.indexOf('function beginWaypoint('),html.indexOf("el('start-pick').addEventListener"))+'\nbeginWaypoint(pendingKind)',{
  routeReadOnly:()=>false,busy:false,activeGapDraft:null,trip:{waypoints:kind==='start'?[]:[{}]},M:{MAX_POINTS:50},activeMode:'walk',picking:true,pendingKind:kind,pick:value=>changes.push(value)
 });
 assert.deepEqual(changes,[false]);
});
