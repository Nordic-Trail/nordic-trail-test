'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const planner=fs.readFileSync(path.join(__dirname,'planner.html'),'utf8');
const host=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
const part=(start,end)=>{const a=planner.indexOf(start),b=planner.indexOf(end,a+start.length);assert.ok(a>=0&&b>a,start);return planner.slice(a,b)};
for(const [name,html] of [['planner',planner],['host',host]])test(name+' inline scripts parse',()=>{
 let n=0;for(const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)){if(/\bsrc\s*=/.test(m[1]))continue;new vm.Script(m[2]);n++}assert.ok(n>0);
});
test('bridge exposes versioned operations and updated cache',()=>{
 assert.match(host,/getVersioned:library\.getVersioned,update:library\.update/);
 assert.match(host,/private-route-library\.js\?v=3/);
 assert.match(host,/v=20261204-account-route-edit/);
});
test('account edit controls exist and dialog IDs are unique',()=>{
 for(const id of ['account-conflict-dialog','account-conflict-copy','account-conflict-reload','account-conflict-cancel','save-route-scope']){
 assert.equal([...planner.matchAll(new RegExp('id="'+id+'"','g'))].length,1,id)}
 assert.match(planner,/openAccountRoute\(item\.id,owner,editBtn,true\)/);
});
function fixture(){
 const nodes=new Map(),calls=[],submit={disabled:false},base={id:'r1',name:'Original',data:{trip:{name:'Original',waypoints:[{},{}]},routes:{}},manualGaps:[]};
 const el=id=>{if(!nodes.has(id))nodes.set(id,{open:false,hidden:true,disabled:false,value:'Edited',textContent:'',showModal(){this.open=true},close(){this.open=false},querySelector(){return submit}});return nodes.get(id)};
 el('save-dialog').open=true;
 const ctx={el,accountEditing:true,accountSaving:false,busy:false,selected:null,picking:false,activeGapDraft:null,accountRouteOwner:'u1',owner:'u1',accountEpoch:1,accountRevision:'rev1',accountOriginal:base,accountCopyAttempt:null,currentRouteId:'r1',trip:base.data.trip,routes:{},exitAfterSave:false,crypto:{randomUUID:()=> 'copy-'+calls.length},
  I:{pack:(trip,routes)=>({trip,routes})},M:{renameTrip:(t,name)=>({...t,name})},packManualGapDrafts:()=>[],planFingerprint:()=> 'fingerprint',isCompleteRoute:()=>true,
  accountLibraryId:()=>ctx.owner,accountLibrary:()=>ctx.bridge,setBusy:v=>ctx.busy=v,applyAccountSaved:s=>{calls.push(['apply',s]);ctx.accountRevision=s.revision;ctx.currentRouteId=s.item.id},setSheet:()=>{},showToast:s=>calls.push(['toast',s]),requestPlannerExit:()=>calls.push(['exit']),
  setWorkingUnload:v=>calls.push(['unload',v]),hasWorkingChanges:()=>true,localStorage:new Proxy({}, {get(){throw Error('account data accessed local storage')}}),
  bridge:{update:async(owner,item,revision)=>{calls.push(['update',owner,item,revision]);return {item,revision:'rev2'}},save:async(owner,item)=>{calls.push(['save',owner,item]);ctx.copied=item},getVersioned:async()=>({item:ctx.copied,revision:'copyrev'})}
 };
 vm.createContext(ctx);
 vm.runInContext(part('function accountReadOnly()','let overviewBounds=')+part('async function commitAccountRoute(copy)','el(\'account-conflict-copy\').addEventListener')+part('function syncWorkingDraft()','function offerWorkingRecovery()'),ctx);
 return {ctx,calls,el};
}
test('view mode cannot write',async()=>{const {ctx,calls}=fixture();ctx.accountEditing=false;await ctx.commitAccountRoute(false);assert.equal(calls.length,0);assert.equal(ctx.accountReadOnly(),true)});
test('save sends original revision and owner',async()=>{const {ctx,calls,el}=fixture();await ctx.commitAccountRoute(false);assert.equal(calls[0][0],'update');assert.equal(calls[0][1],'u1');assert.equal(calls[0][2].id,'r1');assert.equal(calls[0][3],'rev1');assert.equal(ctx.accountRevision,'rev2');assert.equal(el('save-dialog').open,false)});
test('conflict keeps edit and opens dialog',async()=>{const {ctx,el,calls}=fixture();ctx.bridge.update=async()=>{throw Object.assign(Error(),{code:'ROUTE_VERSION_CONFLICT'})};await ctx.commitAccountRoute(false);assert.equal(el('account-conflict-dialog').open,true);assert.equal(el('save-dialog').open,true);assert.equal(ctx.accountRevision,'rev1');assert.equal(calls.length,0)});
test('copy retry reuses exact payload',async()=>{const {ctx,calls}=fixture();let first=true;ctx.bridge.save=async(owner,item)=>{calls.push(['save',owner,item]);ctx.copied=item;if(first){first=false;throw Error('network')}};await ctx.commitAccountRoute(true);await ctx.commitAccountRoute(true);const saves=calls.filter(x=>x[0]==='save');assert.equal(saves.length,2);assert.equal(saves[0][2],saves[1][2]);assert.notEqual(saves[0][2].id,'r1');assert.equal(ctx.accountCopyAttempt,null)});
test('changed account ignores in-flight result',async()=>{const {ctx,calls}=fixture();ctx.bridge.update=async(owner,item)=>{ctx.owner='u2';ctx.clearAccountState();return {item,revision:'rev2'}};await ctx.commitAccountRoute(false);assert.equal(calls.length,0);assert.equal(ctx.accountRouteOwner,null);assert.equal(ctx.accountRevision,null)});
test('private draft never touches local recovery storage',()=>{const {ctx,calls}=fixture();ctx.syncWorkingDraft();assert.deepEqual(calls,[['unload',true]])});
test('new route after private edit requires discard confirmation',()=>{assert.match(part('function startNewTrip()','el(\'quick-new-trip\').addEventListener'),/if\(accountRouteOwner\)\{if\(hasWorkingChanges\(\)&&!confirm\(/)});
test('closing planner respects conflict dialog and private dirty state',()=>{assert.match(part('function preparePlannerClose()','function requestPlannerExit()'),/account-conflict-dialog/);assert.match(part('function hasWorkingChanges()','function workingBeforeUnload'),/accountEditing&&/);});

test('account preview blocks direct editing commands',()=>{
 const {ctx}=fixture();
 ctx.accountEditing=false;
 for(const name of ['chooseMode','beginWaypoint','stepHistory','removeWaypoint']){
  const start=planner.indexOf('function '+name+'('),end=planner.indexOf('\n}',start);
  assert.ok(start>=0&&end>start,name);
  vm.runInContext(planner.slice(start,end+2),ctx);
 }
 // No dependencies for mutations are installed: any attempt to edit fails this test.
 const undo=[{}],redo=[];
 ctx.chooseMode('drive');ctx.beginWaypoint('stop');ctx.stepHistory(undo,redo,'test');ctx.removeWaypoint('point1');
 assert.equal(undo.length,1);assert.equal(redo.length,0);
});
test('account preview identifies mode and hides mutation controls',()=>{
 const quick=part('function updateQuick()','function chooseMode(');
 assert.match(quick,/dataset\.accountPreview=String\(preview\)/);
 assert.match(quick,/preview\?'Podgląd trasy'/);
 assert.match(quick,/preview\?'Aby zmienić trasę/);
 const css=part('/* Account preview shows information','display:none!important}');
 for(const selector of ['#route-modes','.quick-actions','#quick-undo','#quick-redo','#quick-done','#quick-parking-action','#quick-return-tools','#route-compute-options','#advanced-route']){
  assert.ok(css.includes('#planner-sheet[data-account-preview="true"] '+selector),selector);
 }
 for(const selector of ['#toggle-trip-editor','#quick-export','#summary-section','#point-list-section'])assert.ok(!css.includes(selector),selector);
});
test('point list and map mutations are guarded in preview',()=>{
 const refresh=part('function refresh()','function modify(');
 assert.match(refresh,/if\(!accountReadOnly\(\)\)row\.appendChild\(button\('Edytuj'/);
 assert.match(refresh,/if\(!accountReadOnly\(\)\)\{\s*actions\.appendChild\(button\('↑'/);
 assert.match(refresh,/actions\.appendChild\(button\('Pokaż na mapie'/);
 assert.match(planner,/const canDrag=!accountReadOnly\(\)&&/);
 assert.match(part('function renderEndpointAudit(','function routeOverviewBounds('),/if\(!accountReadOnly\(\)\)\{\s*const control=/);
});
test('account edit button uses the same pencil as local library',()=>{
 const account=part('async function refreshAccountRoutes()','async function copyRouteToAccount(');
 assert.match(account,/editBtn\.insertAdjacentHTML\('afterbegin','<svg[^']+m15 5 4 4M4 20l5-1 12-12-4-4L5 15Z/);
});

function previewFixture(){
 const {ctx,calls,el}=fixture();
 Object.assign(ctx,{accountEditing:false,editingRouteId:null,activeMode:null,pendingMode:'drive',closeBaseline:'snapshot',map:{closePopup(){}},cancelMapTap(){},closeEditor(){},pick(){},refresh(){calls.push(['refresh'])}});
 ctx.trip.waypoints=[{mode:'none'},{mode:'walk'}];
 vm.runInContext(part('function beginAccountPreviewEdit()',"el('toggle-trip-editor').addEventListener"),ctx);
 return {ctx,calls,el};
}
test('preview edit button opens editor without replacing revision or route',async()=>{
 const {ctx,calls,el}=previewFixture(),trip=ctx.trip,original=ctx.accountOriginal;
 assert.equal(ctx.beginAccountPreviewEdit(),true);
 assert.equal(ctx.accountEditing,true);assert.equal(ctx.editingRouteId,'r1');
 assert.equal(ctx.trip,trip);assert.equal(ctx.accountOriginal,original);assert.equal(ctx.accountRevision,'rev1');
 assert.equal(ctx.closeBaseline,'snapshot');assert.equal(ctx.activeMode,'walk');assert.equal(el('trip-edit-section').hidden,false);
 assert.deepEqual(calls,[['refresh']]);
 await ctx.commitAccountRoute(false);const write=calls.find(x=>x[0]==='update');
 assert.equal(write[2].id,'r1');assert.equal(write[3],'rev1');
});
test('preview edit refuses changed owner or missing revision',()=>{
 for(const patch of [{owner:'u2'},{accountRevision:null},{currentRouteId:'other'}]){
  const {ctx,el}=previewFixture();Object.assign(ctx,patch);
  assert.equal(ctx.beginAccountPreviewEdit(),false);assert.equal(ctx.accountEditing,false);assert.equal(el('trip-edit-section').hidden,true);
 }
});
test('stale preview remains protected after explicit edit',async()=>{
 const {ctx,el}=previewFixture();assert.equal(ctx.beginAccountPreviewEdit(),true);
 ctx.bridge.update=async(owner,item,revision)=>{assert.equal(revision,'rev1');throw Object.assign(Error(),{code:'ROUTE_VERSION_CONFLICT'})};
 await ctx.commitAccountRoute(false);assert.equal(el('account-conflict-dialog').open,true);assert.equal(ctx.accountRevision,'rev1');
});

test('stacked route markers show the first real waypoint number, not group size',()=>{
 const ctx=vm.createContext({});
 vm.runInContext(part('function groupMarkerHtml(','function drawMarkers()'),ctx);
 const points=Array.from({length:10},()=>({kind:'stop'}));
 assert.match(ctx.groupMarkerHtml([3,4],points),/class="number group">4</);
 assert.match(ctx.groupMarkerHtml([7,2,9],points),/class="number group">3</);
 points[4].kind='parking';
 assert.match(ctx.groupMarkerHtml([3,4],points),/nt-parking-badge/);
 assert.doesNotMatch(ctx.groupMarkerHtml([0,2],points),/nt-parking-badge/);
});

test('workspace header is outside the independently scrolling content',()=>{
 const workspace=host.slice(host.indexOf('<div class="workspace" id="workspace">'),host.indexOf('<dialog id="nt-account-dialog"'));
 assert.match(workspace,/<\/nav>\s*<div id="nt-workspace-scroll"[^>]*>/);
 assert.match(workspace,/<div id="nt-workspace-scroll"[\s\S]*id="nt-account-entry"[\s\S]*id="draft-card"[\s\S]*id="public-points-panel"[\s\S]*id="nt-about-app"[\s\S]*<\/div>\s*<\/div>\s*$/);
 assert.match(host,/\.workspace\{display:grid;grid-template-rows:auto minmax\(0,1fr\);height:100vh;height:100dvh;padding:0;overflow:hidden\}/);
 assert.match(host,/\.workspace-nav\{position:relative;top:auto;margin:0;/);
 assert.match(host,/#nt-workspace-scroll\{min-height:0;min-width:0;overflow-y:auto;overflow-x:hidden;/);
});
test('my points navigation scrolls only the workspace content',()=>{
 const start=host.indexOf("el('jump-mine-btn').addEventListener('click',()=>{"),end=host.indexOf('\n   });',start);
 assert.ok(start>=0&&end>start);
 let callback,calls=[];
 const nodes={'jump-mine-btn':{addEventListener:(name,fn)=>{assert.equal(name,'click');callback=fn}},'nt-workspace-scroll':{scrollTop:150,getBoundingClientRect:()=>({top:64}),scrollTo:opts=>calls.push(opts)},'draft-card':{getBoundingClientRect:()=>({top:500})}};
 const ctx=vm.createContext({el:id=>nodes[id],activeUser:null});
 vm.runInContext(host.slice(start,end+7),ctx);
 callback();assert.equal(calls.length,0);
 ctx.activeUser={id:'u1'};callback();
 assert.equal(calls.length,1);assert.equal(calls[0].top,574);assert.equal(calls[0].behavior,'smooth');
});

test('login and account actions live only in their dedicated dialog',()=>{
 const workspace=host.slice(host.indexOf('<div class="workspace" id="workspace">'),host.indexOf('<dialog id="nt-account-dialog"'));
 const dialog=host.slice(host.indexOf('<dialog id="nt-account-dialog"'),host.indexOf('<section class="point-sheet"'));
 assert.doesNotMatch(workspace,/id="(?:login-form|account-email|logout-btn|password)"/);
 assert.match(dialog,/id="login-card" hidden[\s\S]*id="login-form"[\s\S]*id="password"[\s\S]*id="login-btn"/);
 assert.match(dialog,/id="account-card" hidden[\s\S]*id="account-email"[\s\S]*id="logout-btn"/);
 for(const id of ['nt-account-entry','nt-account-dialog','login-card','account-card','logout-btn','moderation-result'])assert.equal((host.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
});
test('account entry reflects verified active user and hides email when signed out',()=>{
 const start=host.indexOf('function syncAccountEntry(){'),end=host.indexOf('  el(\'nt-account-entry\').addEventListener',start);
 assert.ok(start>=0&&end>start);
 const nodes=new Map();
 const el=id=>{if(!nodes.has(id))nodes.set(id,{dataset:{},textContent:'',value:'',setAttribute(){},close(){this.open=false}});return nodes.get(id)};
 const ctx=vm.createContext({el,db:{},activeUser:null});
 vm.runInContext(host.slice(start,end),ctx);
 ctx.syncAccountEntry();assert.equal(el('nt-account-entry-label').textContent,'Zaloguj się');
 ctx.activeUser={id:'u1',email:'private@example.test'};ctx.syncAccountEntry();
 assert.equal(el('nt-account-entry-label').textContent,'Jesteś zalogowany');assert.equal(el('nt-account-dialog-title').textContent,'Moje konto');
 el('account-email').textContent='private@example.test';ctx.activeUser=null;ctx.syncAccountEntry();assert.equal(el('account-email').textContent,'');
 el('password').value='secret-test';el('nt-account-dialog').open=true;ctx.closeAccountDialog();assert.equal(el('password').value,'');assert.equal(el('nt-account-dialog').open,false);
});
test('session scope and existing authentication method remain unchanged',()=>{
 assert.match(host,/storage:window\.sessionStorage,storageKey:SESSION_KEY,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false/);
 assert.match(host,/db\.auth\.signInWithPassword\(\{email,password\}\)/);
 assert.match(host,/db\.auth\.signOut\(\{scope:'local'\}\)/);
});

for(const [name,html,required] of [['host',host,['#nt-workspace-scroll','.point-sheet','.nt-layers-sheet','.nt-map-search-panel','.nt-legend-body','dialog']],['planner',planner,['#planner-sheet','#nt-sheet-scroll','.nt-trips-content','.nt-map-tool-panel','.nt-legend-body','dialog']]]){
 test(name+' scroll cues only show in directions with remaining content',()=>{
  const start=html.indexOf('function scrollDirections('),end=html.indexOf('const targets=new Map();',start);
  assert.ok(start>=0&&end>start);
  const ctx=vm.createContext({});vm.runInContext(html.slice(start,end),ctx);
  for(const [top,height,total,up,down] of [[0,400,400,false,false],[0,400,1000,false,true],[200,400,1000,true,true],[600,400,1000,true,false],[598,400,1000,true,false],[-12,400,1000,false,true],[0,0,1000,false,false],[0,400,403,false,false]]){
   const result=ctx.scrollDirections(top,height,total);assert.equal(result.up,up);assert.equal(result.down,down);
  }
 });
 test(name+' scroll buttons cover selected panels and intercept clicks',()=>{
  const script=html.match(/<script id="nt-scroll-cues-script">([\s\S]*?)<\/script>/)[1];
  const css=html.match(/<style id="nt-scroll-cues-style">([\s\S]*?)<\/style>/)[1];
  for(const selector of required)assert.ok(script.includes(selector),selector);
  assert.match(css,/\.nt-scroll-edge\{[^}]*position:fixed;[^}]*pointer-events:auto/);
  assert.match(css,/\.nt-scroll-edge\[hidden\]\{display:none!important\}/);
  assert.match(css,/\.nt-scroll-edge svg\{width:28px;height:28px/);
  assert.match(script,/document\.addEventListener\('scroll',schedule,\{capture:true,passive:true\}\)/);
  assert.match(script,/document\.elementsFromPoint/);
  assert.match(script,/getClientRects\(\)\.length>0/);
  assert.match(css,/\.nt-disclosure-arrow,\.nt-trips-chevron\{width:24px!important;height:24px!important/);
 });
}

for(const [name,html] of [['host',host],['planner',planner]]){
 test(name+' scroll arrow click scrolls only its panel and stops propagation/default',()=>{
  const start=html.indexOf('function makeCue('),end=html.indexOf('function schedule()',start);
  assert.ok(start>=0&&end>start);
  const clicks=[],children=[];
  const document={createElement(tag){
   assert.equal(tag,'button');
   return {handlers:{},attrs:{},setAttribute(key,value){this.attrs[key]=value},addEventListener(key,fn){this.handlers[key]=fn}};
  }};
  const ctx=vm.createContext({document,window:{matchMedia:()=>({matches:false})}});
  vm.runInContext(html.slice(start,end),ctx);
  const panel={id:'panel',clientHeight:400,isConnected:true,scrollBy:opts=>clicks.push(opts)};
  const parent={appendChild:child=>children.push(child)};
  const down=ctx.makeCue(parent,panel,false),up=ctx.makeCue(parent,panel,true);
  assert.equal(down.type,'button');assert.equal(down.attrs['aria-controls'],'panel');
  let prevented=0,stopped=0;
  const event={preventDefault(){prevented++},stopPropagation(){stopped++}};
  down.handlers.click(event);assert.equal(clicks.length,0);
  down.hidden=false;up.hidden=false;
  down.handlers.click(event);up.handlers.click(event);
  assert.equal(clicks.length,2);assert.equal(clicks[0].top,320);assert.equal(clicks[1].top,-320);
  assert.equal(prevented,3);assert.equal(stopped,3);
  assert.equal(children.length,2);
  panel.isConnected=false;down.handlers.click(event);assert.equal(clicks.length,2);
 });
}
test('workspace keeps scroll buttons in a separate right-hand strip',()=>{
 assert.match(host,/#nt-workspace-scroll\{padding-inline-end:60px\}/);
 assert.match(host,/const x=rect\.left\+node\.clientLeft\+node\.clientWidth-28;/);
});

for(const [name,html] of [['host',host],['planner',planner]]){
 test(name+' scroll gutters reserve space and use visible panel edges',()=>{
  assert.match(html,/\[data-nt-scroll-gutter="true"\]\{padding-inline-end:60px!important\}/);
  assert.match(html,/node\.setAttribute\('data-nt-scroll-gutter','true'\)/);
  assert.match(html,/const x=rect\.left\+node\.clientLeft\+node\.clientWidth-28;/);
  assert.match(html,/const topEdge=Math\.max\(rect\.top\+node\.clientTop,topLimit\)/);
  assert.match(html,/const bottomEdge=Math\.min\(rect\.top\+node\.clientTop\+node\.clientHeight,bottomLimit\)/);
  assert.match(html,/document\.addEventListener\('animationend',schedule,true\)/);
 });
}
test('library uses only the common scroll buttons',()=>{
 assert.doesNotMatch(planner,/id="nt-trips-scroll-hint"|updateTripsScrollHint|activeTripsContent/);
 assert.match(planner,/const selector="[^"]*\.nt-trips-content/);
 assert.match(planner,/if\(open\)content\.scrollTop=0/);
});
