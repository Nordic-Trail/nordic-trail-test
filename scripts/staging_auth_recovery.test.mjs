import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import {createRequire} from 'node:module';
const passwordRules=createRequire(import.meta.url)('../staging-account-edit-preview-20261204/password-rules.js');

const root='staging-account-edit-preview-20261204';
const login=fs.readFileSync(root+'/index.html','utf8');
const recovery=fs.readFileSync(root+'/recovery.html','utf8');
const planner=fs.readFileSync(root+'/planner.html','utf8');
const scripts=html=>[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).filter(s=>s.trim());
test('all inline scripts parse, IDs are unique',()=>{
 for(const html of [login,recovery]){
  for(const s of scripts(html))new vm.Script(s);
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
 }
});
test('map session remains isolated and reset targets sibling recovery page',()=>{
 assert.match(login,/storage:window\.sessionStorage/);
 assert.match(login,/detectSessionInUrl:false/);
 assert.match(login,/resetPasswordForEmail\(email,\{redirectTo\}\)/);
 assert.ok(login.includes("new URL('./recovery.html',location.href)"));
 assert.match(recovery,/persistSession:false,autoRefreshToken:false,detectSessionInUrl:true/);
 assert.match(recovery,/storageKey:'nt-staging-recovery-only'/);
});
function mock(hash){
 const els=new Map();
 const el=id=>{if(!els.has(id))els.set(id,{value:'',type:'password',hidden:id==='recovery',textContent:'',disabled:false,events:{},setAttribute(){},addEventListener(n,f){this.events[n]=f;}});return els.get(id);};
 let event,timeout,updated=0,signedOut=0,cleared=0,options;
 const auth={onAuthStateChange(f){event=f;},async updateUser(){updated++;return {error:null};},async signOut(o){assert.equal(o.scope,'local');signedOut++;}};
 const context={document:{getElementById:el},window:{NTPasswordRules:passwordRules,supabase:{createClient(_u,_k,o){options=o;return {auth};}},addEventListener(){}},location:{hash,pathname:'/recovery.html'},history:{replaceState(){cleared++;}},URLSearchParams,setTimeout(f){timeout=f;return 1;},clearTimeout(){timeout=null;}};
 vm.runInNewContext(scripts(recovery).at(-1),context);
 return {el,fire:(type,session)=>event?.(type,session),expire:()=>timeout?.(),get updated(){return updated;},get signedOut(){return signedOut;},get cleared(){return cleared;},get options(){return options;}};
}
const valid='#type=recovery&access_token=fake&refresh_token=fake';
const session={user:{id:'test'}};
test('missing or non-recovery link cannot open password form',()=>{
 for(const hash of ['', '#type=signup&access_token=fake&refresh_token=fake','#type=recovery&access_token=fake']){
  const m=mock(hash);assert.equal(m.el('recovery').hidden,true);assert.equal(m.options,undefined);assert.equal(m.cleared,1);
 }
});
test('ordinary sign-in event is ignored, recovery opens form and clears URL',()=>{
 const m=mock(valid);m.fire('SIGNED_IN',session);assert.equal(m.el('recovery').hidden,true);
 m.fire('PASSWORD_RECOVERY',session);assert.equal(m.el('recovery').hidden,false);assert.equal(m.cleared,1);
 assert.equal(m.options.auth.persistSession,false);
});
test('timed-out recovery cannot reopen the form',()=>{
 const m=mock(valid);m.expire();m.fire('PASSWORD_RECOVERY',session);assert.equal(m.el('recovery').hidden,true);
});
test('password mismatch rejected; matching password updates once and signs out recovery session',async()=>{
 const m=mock(valid);m.fire('PASSWORD_RECOVERY',session);
 const submit=()=>m.el('recovery').events.submit({preventDefault(){}});
 m.el('new-password').value='example-test-password';m.el('repeat-password').value='different-test-password';
 await submit();assert.equal(m.updated,0);
 m.el('repeat-password').value=m.el('new-password').value;
 await submit();await submit();
 assert.equal(m.updated,1);assert.equal(m.signedOut,1);assert.equal(m.el('recovery').hidden,true);
 assert.equal(m.el('new-password').value,'');
});

// REG-01: rejestracja istnieje w kodzie, ale działa wyłącznie przy obu przełącznikach. Pełny przebieg: reg01_registration.test.mjs.
test('registration is switched off by default and the form stays a preview until both switches are on',()=>{
 const form=login.match(/<form id="nt-register-form"[^>]*>[\s\S]*?<\/form>/)?.[0];
 assert.ok(form);
 assert.match(form,/<button[^>]*id="nt-register-submit"[^>]*disabled/);
 assert.doesNotMatch(form,/type="checkbox"/,'regulamin: po pierwszym logowaniu, nie w formularzu');
 assert.match(login,/REGISTRATION_OPEN=TERMS_REQUIRED&&window\.NTAccountConfig\?\.registration===true/);
 assert.match(login,/if\(!REGISTRATION_OPEN\|\|[^\n]*\)return;[\s\S]{0,900}?\.auth\.signUp\(/);
 assert.equal(login.split('.auth.signUp(').length,2);
});
test('routing preference remains separate from registration',()=>{
 const form=login.match(/<form id="nt-register-form"[^>]*>[\s\S]*?<\/form>/)?.[0];
 const about=login.match(/<section class="card" id="nt-about-app">[\s\S]*?<\/section>/)?.[0];
 assert.ok(form&&about);
 assert.doesNotMatch(form,/nt-main-route-consent/);
 assert.match(about,/id="nt-main-route-consent"/);
 for(const label of ['Regulamin aplikacji','Polityka prywatności','Ustawienia prywatności i zgód','Licencje i źródła danych','Kontakt'])assert.ok(about.includes(label));
 assert.ok(login.includes('nt-account-edit-preview-20261204:nt-staging-routing-consent-v1'));
});
test('registration preview clears credentials and leaves ordinary login available',()=>{
 const block=login.slice(login.indexOf('  function clearRegistrationPreview(){'),login.indexOf('  function setActiveUser(user){'));
 assert.match(block,/el\('nt-register-email'\)\.value=''/);
 assert.match(block,/el\('password'\)\.value=''/);
 assert.match(block,/show\('login-form',!visible\)/);
 assert.match(block,/show\('nt-register-form',visible\)/);
 assert.match(login,/el\('nt-account-dialog'\)\.addEventListener\('close',resetLoginDisplay\)/);
 assert.match(login,/db\.auth\.signInWithPassword\(\{email,password\}\)/);
});

test('workspace point panels default to collapsed and private points remain hidden until login',()=>{
 assert.match(login,/<section class="card" id="draft-card" hidden>\s*<details id="nt-my-points-details">/);
 assert.match(login,/<section class="card" id="public-points-panel">\s*<details id="nt-public-points-details">/);
 assert.match(login,/el\('nt-my-points-details'\)\.open=true;/);
 assert.match(login,/show\('draft-card',false\)/);
 assert.match(login,/show\('draft-card',true\)/);
 for(const id of ['refresh-btn','refresh-mine-btn','points','my-points','map-status','draft-status'])assert.ok(login.includes('id="'+id+'"'));
});
test('About precedes collapsed technical notices and important test warnings are retained',()=>{
 const about=login.indexOf('<section class="card" id="nt-about-app">');
 const notes=login.indexOf('<section class="card" id="nt-staging-info">');
 assert.ok(about>=0&&notes>about);
 assert.match(login,/<section class="card" id="nt-staging-info"><details><summary/);
 assert.ok(login.indexOf('Twórz wyłącznie fikcyjne punkty testowe',notes)>notes);
 assert.ok(login.indexOf('nie udostępniaj haseł ani kluczy tajnych',notes)>notes);
});

function logoutMock({signOutError=false,sessionRemaining=false,sessionError=false,throws=false,restoredUser=false}={}){
 const els=new Map(),timers=new Map();let nextTimer=0,signOutCalls=0,sessionCalls=0;
 const el=id=>{if(!els.has(id))els.set(id,{hidden:true,textContent:'',events:{},replaceChildren(){},addEventListener(n,f){this.events[n]=f;}});return els.get(id);};
 const notices=login.slice(login.indexOf('  let logoutNoticeTimer=null;'),login.indexOf('  let markers=null,map=null;'));
 const handler=login.slice(login.indexOf("  el('logout-btn').addEventListener"),login.indexOf("  el('refresh-btn').addEventListener"));
 assert.ok(notices.includes('function showLogoutNotice')&&handler.includes('signOut'));
 const context={el,window:{setTimeout(f,ms){assert.equal(ms,3000);timers.set(++nextTimer,f);return nextTimer;},clearTimeout(id){timers.delete(id);}},
 message(id,value,error){Object.assign(el(id),{hidden:false,textContent:value,error});},
 db:{auth:{async signOut(options){assert.equal(options.scope,'local');signOutCalls++;if(throws)throw Error('offline');return {error:signOutError?{}:null};},async getSession(){sessionCalls++;return {error:sessionError?{}:null,data:{session:sessionRemaining?{}:null}};}}},
 moderationBusy:false,loggingOut:false,activeUser:{id:'test'},seq:0,
 setActiveUser(user){context.activeUser=user;},clearSelection(){},clearAdminQueue(){},show(id,v){el(id).hidden=!v;},syncAccountEntry(){},async updateSession(){if(restoredUser)context.activeUser={id:'test'};}
 };
 vm.runInNewContext(notices+'\n'+handler,context);
 return {el,timers,click:()=>el('logout-btn').events.click(),get signOutCalls(){return signOutCalls;},get sessionCalls(){return sessionCalls;}};
}
test('confirmed local logout shows success for exactly three seconds',async()=>{
 const m=logoutMock();await m.click();
 assert.equal(m.signOutCalls,1);assert.equal(m.sessionCalls,1);
 const notice=m.el('nt-logout-notice');
 assert.equal(notice.textContent,'Wylogowano pomyślnie.');assert.equal(notice.hidden,false);
 assert.equal(m.timers.size,1);[...m.timers.values()][0]();
 assert.equal(notice.hidden,true);assert.equal(notice.textContent,'');
});
test('failed or unconfirmed logout never shows success and keeps error visible',async()=>{
 for(const options of [{signOutError:true},{sessionRemaining:true},{sessionError:true},{throws:true},{restoredUser:true}]){
  const m=logoutMock(options);await m.click();const notice=m.el('nt-logout-notice');
  assert.equal(notice.error,true);assert.equal(notice.hidden,false);
  assert.match(notice.textContent,/Nie udało się potwierdzić wylogowania/);assert.equal(m.timers.size,0);
 }
});
test('duplicate logout click does not trigger a second request',async()=>{
 const m=logoutMock();await Promise.all([m.click(),m.click()]);assert.equal(m.signOutCalls,1);
});


test('private point confirmation explains optional publication and does not expire',()=>{
 const dialog=login.match(/<dialog id="nt-point-saved-dialog"[^>]*>[\s\S]*?<\/dialog>/)?.[0];
 assert.ok(dialog);
 assert.match(dialog,/Punkt jest widoczny tylko dla Ciebie/);
 assert.match(dialog,/Weryfikacja jest wymagana wyłącznie wtedy, gdy chcesz udostępnić punkt publicznie/);
 assert.match(dialog,/Przejdź do moich punktów/);
 assert.match(dialog,/Wróć do mapy/);
 const source=login.slice(login.indexOf('  function closePointSavedDialog(){'),login.indexOf('  function setActiveUser(user){'));
 assert.ok(source.includes('dialog.showModal()'));
 assert.doesNotMatch(source,/setTimeout|\.rpc\(|\.insert\(/);
 const save=login.slice(login.indexOf("  el('draft-form').addEventListener"),login.indexOf("  el('refresh-mine-btn').addEventListener"));
 assert.match(save,/if\(activeUser\?\.id!==userId\)return;\s*if\(draft\?\.publish\)showPointSavedDialog\(userId,true\);\s*else if\(draft\)message\([^;]+;\s*else showPointSavedDialog\(userId\);/);
});
test('private point confirmation opens only for saving user; actions do not publish',()=>{
 const elements=new Map();let mapCalls=0,workspaceCalls=0,mineCalls=0,dismissed=0;
 const el=id=>{if(!elements.has(id))elements.set(id,{open:false,events:{},showModal(){this.open=true;},close(){this.open=false;},addEventListener(n,f){this.events[n]=f;},click(){if(id==='open-workspace-btn')workspaceCalls++;if(id==='jump-mine-btn')mineCalls++;}});return elements.get(id);};
 const source=login.slice(login.indexOf('  function closePointSavedDialog(){'),login.indexOf('  function setActiveUser(user){'));
 const context={el,activeUser:{id:'owner'},dismissMapNotice(){dismissed++;},revealMapViewport(){mapCalls++;},openMyPointsSection(){mineCalls++;}};
 vm.runInNewContext(source,context);
 const dialog=el('nt-point-saved-dialog');
 context.showPointSavedDialog('another-user');assert.equal(dialog.open,false);
 context.showPointSavedDialog('owner');assert.equal(dialog.open,true);assert.equal(dismissed,1);
 el('nt-point-saved-mine').events.click();assert.equal(dialog.open,false);assert.equal(workspaceCalls,1);assert.equal(mineCalls,1);assert.equal(mapCalls,0);
 context.showPointSavedDialog('owner');el('nt-point-saved-map').events.click();assert.equal(dialog.open,false);assert.equal(mapCalls,1);
 context.showPointSavedDialog('owner',true);assert.equal(dialog.open,true);assert.equal(el('nt-point-saved-title').textContent,'Miejsce zostało przesłane');assert.equal(el('nt-point-saved-mine').hidden,true);assert.equal(el('nt-place-sent-text').hidden,false);context.closePointSavedDialog();context.showPointSavedDialog('owner');assert.equal(el('nt-point-saved-mine').hidden,false);assert.equal(el('nt-place-sent-text').hidden,true);context.closePointSavedDialog();
 context.activeUser=null;context.showPointSavedDialog('owner');assert.equal(dialog.open,false);
 assert.match(login,/if\(previous!==owner\)\{\s*closePointSavedDialog\(\);/);
});


test('pending moderation list starts collapsed and counts all pending rows',()=>{
 assert.match(login,/<details id="nt-admin-queue-details"><summary[^>]*><span id="nt-admin-queue-count"/);
 assert.match(login,/el\('nt-admin-queue-count'\)\.textContent='Oczekujące punkty \('\+rows\.length\+'\)'/);
 assert.match(login,/clearAdminQueue\(adminVerifiedUserId===userId&&activeUser\?\.id===userId\)/);
});
test('queue reset clears rows and closes list except for same verified administrator refresh',()=>{
 const elements=new Map();let hidden=false,verified='admin';
 const el=id=>{if(!elements.has(id))elements.set(id,{open:true,textContent:'old',replaceChildren(){this.cleared=true;}});return elements.get(id);};
 const source=login.slice(login.indexOf('  function clearAdminQueue('),login.indexOf('  function displayAdminQueue('));
 const context={el,show(id,v){if(id==='admin-queue-card')hidden=!v;},adminVerifiedUserId:verified,moderationBusy:false};
 vm.runInNewContext(source,context);
 context.clearAdminQueue(true);
 assert.equal(el('nt-admin-queue-details').open,true);
 assert.equal(el('admin-queue-list').cleared,true);
 assert.equal(context.adminVerifiedUserId,null);
 assert.equal(hidden,true);
 context.clearAdminQueue();
 assert.equal(el('nt-admin-queue-details').open,false);
 assert.equal(el('nt-admin-queue-count').textContent,'Oczekujące punkty');
});


function pointFormMock(){
 const els=new Map(),buttons=['gate','closed','place'].map(kind=>({dataset:{kind},attrs:{},setAttribute(n,v){this.attrs[n]=v;}}));
 const el=id=>{if(!els.has(id))els.set(id,{value:'',open:false,hidden:false,disabled:false,textContent:'',events:{},children:[],replaceChildren(){this.children=[];this.value='';},appendChild(o){this.children.push(o);if(this.children.length===1)this.value=o.value;},addEventListener(n,f){this.events[n]=f;}});return els.get(id);};
 const statuses=login.match(/  const pointStatuses=[^\n]+/)[0];
 const form=login.slice(login.indexOf('  function refreshStatusOptions(){'),login.indexOf('  function keepSelectionVisible(){'));
 const context={el,document:{createElement(){return {};},querySelectorAll(){return buttons;}},show(id,v){el(id).hidden=!v;},writingDraft:false,editingDraft:null,selectedPoint:{lat:1,lon:2}};
 vm.runInNewContext(statuses+'\n'+form,context);
 const choose=kind=>{el('point-kind').value=kind;context.refreshStatusOptions();context.syncPointKindSelection();};
 return {el,buttons,context,choose};
}
test('UI19 place defaults to neutral status and remains savable without description',()=>{
 const m=pointFormMock();m.choose('place');
 assert.equal(m.el('point-status').value,'Nieokreślony');
 assert.equal(m.el('nt-point-status-details').open,false);
 assert.equal(m.el('nt-point-status-summary').textContent,'Status (opcjonalnie)');
 assert.equal(m.el('save-draft-btn').disabled,false);
 assert.equal(m.el('kind-picker').hidden,false);
 assert.equal(m.buttons[2].attrs['aria-pressed'],'true');
 assert.equal(m.el('nt-point-name-fields').hidden,false);assert.equal(m.el('nt-point-name').disabled,false);
 m.el('point-status').value='Dostępne';m.el('point-status').events.change();
 assert.match(m.el('nt-point-status-summary').textContent,/Dostępne/);
 m.el('point-status').value='Nieokreślony';m.el('point-status').events.change();
 assert.equal(m.el('save-draft-btn').disabled,false);
});
test('UI19 switching point types never carries neutral place status into road or gate',()=>{
 const m=pointFormMock();m.choose('place');
 for(const [kind,status] of [['gate','Nieznany'],['closed','Do sprawdzenia']]){
  m.choose(kind);assert.equal(m.el('point-status').value,'');
  assert.equal(m.el('nt-point-name-fields').hidden,true);assert.equal(m.el('nt-point-name').disabled,true);
  assert.equal(m.el('nt-point-status-details').open,true);
  assert.equal(m.el('save-draft-btn').disabled,true);
  assert.ok(!m.el('point-status').children.some(o=>o.value==='Nieokreślony'));
  m.el('point-status').value=status;m.el('point-status').events.change();
  assert.equal(m.el('save-draft-btn').disabled,false);
 }
 m.choose('');assert.equal(m.el('sheet-fields').hidden,true);assert.equal(m.el('save-draft-btn').disabled,true);
});
test('UI19 save keeps new points private and passes selected status to insert and edit RPC',async()=>{
 const source=login.slice(login.indexOf("  el('draft-form').addEventListener"),login.indexOf("  el('refresh-mine-btn').addEventListener"));
 const els=new Map(),inserts=[],edits=[];
 const el=id=>{if(!els.has(id))els.set(id,{value:'',hidden:false,events:{},addEventListener(n,f){this.events[n]=f;}});return els.get(id);};
 el('point-kind').value='place';el('point-status').value='Nieokreślony';
 const context={el,activeUser:{id:'owner'},selectedPoint:{lat:1,lon:2},writingDraft:false,submittingDraft:false,editingDraft:null,pointStatuses:{place:['Nieokreślony','Dostępne','Niedostępne']},
 db:{auth:{async getUser(){return {data:{user:{id:'owner'}}};}},from(name){assert.equal(name,'map_points');return {insert(v){inserts.push(v);return {select(){return {async single(){return {data:{id:42}};}};}};}};},async rpc(name,args){edits.push({name,args});return {};}},
 message(){},clearSelection(){},async loadMyPoints(){},showPointSavedDialog(){},syncPointKindSelection(){}};
 vm.runInNewContext(source,context);const save=()=>el('draft-form').events.submit({preventDefault(){}});
 await save();assert.equal(inserts.length,1);assert.equal(inserts[0].status,'Nieokreślony');assert.equal(inserts[0].visibility,'private');assert.equal(inserts[0].review_status,'draft');assert.equal(inserts[0].note,null);assert.equal(inserts[0].name,null);
 el('nt-point-name').value='  Parking nad jeziorem  ';await save();assert.equal(inserts[1].name,'Parking nad jeziorem');
 el('nt-point-name').value='x'.repeat(101);await save();assert.equal(inserts.length,2);
 el('nt-point-name').value='Nowa nazwa';
 context.editingDraft={id:42,ownerId:'owner'};await save();assert.equal(edits.length,1);assert.equal(edits[0].name,'update_private_map_point_v2');assert.equal(edits[0].args.p_status,'Nieokreślony');assert.equal(edits[0].args.p_name,'Nowa nazwa');
});

test('UI19 point titles use names without inventing availability',()=>{
 const m=pointFormMock();
 assert.equal(m.context.pointDisplayTitle({kind:'place',name:'Parking',status:'Nieokreślony'}),'Parking');
 assert.equal(m.context.pointDisplayTitle({kind:'place',name:null,status:'Nieokreślony'}),'Miejsce');
 assert.equal(m.context.pointDisplayTitle({kind:'place',name:'Parking',status:'Dostępne'}),'Parking — Dostępne');
 assert.equal(m.context.pointDisplayTitle({kind:'gate',status:'Zamknięty'}),'Szlaban — Zamknięty');
});
test('UI19 unnamed place opens editor instead of submitting; named place uses review RPC',async()=>{
 const source=login.slice(login.indexOf('  async function submitDraft('),login.indexOf("  el('draft-form').addEventListener"));
 const calls=[],messages=[],els=new Map();let confirms=0;
 const el=id=>{if(!els.has(id))els.set(id,{focus(){}});return els.get(id);};
 const context={el,activeUser:{id:'owner'},submittingDraft:false,writingDraft:false,editingDraft:null,
 db:{auth:{async getUser(){return {data:{user:{id:'owner'}}};}},async rpc(name,args){calls.push({name,args});return {};}},
 async openDraftEditor(id,ownerId,publish){context.editingDraft={id,ownerId,publish};},message(...args){messages.push(args);},confirm(){confirms++;return true;},async loadMyPoints(){},revealMapViewport(){},showPointSavedDialog(ownerId,sent){assert.equal(ownerId,'owner');assert.equal(sent,true);}};
 vm.runInNewContext(source,context);const button={disabled:false};
 const place={id:42,kind:'place',review_status:'draft',name:null};
 await context.submitDraft(place,button,'owner');
 assert.equal(calls.length,0);assert.equal(confirms,0);assert.equal(context.editingDraft.id,42);
 assert.equal(context.editingDraft.publish,true);
 context.editingDraft=null;await context.submitDraft({...place,name:'   '},button,'owner');assert.equal(calls.length,0);
 context.editingDraft=null;await context.submitDraft({...place,name:'Parking'},button,'owner');
 assert.equal(confirms,1);assert.equal(calls.length,1);assert.equal(calls[0].name,'submit_map_point_for_review');
 assert.equal(calls[0].args.p_point_id,'42');
});

test('UI19 description stays visible directly after place name without accordion',()=>{
 const form=login.match(/<form id="draft-form">[\s\S]*?<\/form>/)[0];
 assert.match(form,/<label for="point-note">Dodaj opis \(opcjonalnie\)<\/label>\s*<input id="point-note" maxlength="120"/);
 assert.ok(form.indexOf('id="nt-point-name"')<form.indexOf('id="point-note"'));
 assert.ok(form.indexOf('id="point-note"')<form.indexOf('id="nt-point-status-details"'));
 assert.doesNotMatch(login,/note-details/);
 assert.match(login,/#point-sheet label\[for="nt-point-name"\],#point-sheet label\[for="point-note"\]\{font-size:15\.5px;font-weight:600/);
});

test('UI19 publication form requires a nonblank name and returns to optional on ordinary edit',()=>{
 const m=pointFormMock();m.context.editingDraft={id:42,ownerId:'owner',publish:true};m.choose('place');
 assert.equal(m.el('nt-point-name-label').textContent,'Nazwa miejsca (wymagana)');
 assert.match(m.el('nt-point-name-hint').textContent,/mapy społeczności/);
 assert.equal(m.el('nt-point-name').required,true);assert.equal(m.el('save-draft-btn').textContent,'Wyślij');
 assert.equal(m.el('save-draft-btn').disabled,true);assert.ok(m.buttons.every(b=>b.disabled));
 m.el('nt-point-name').value='  ';m.el('nt-point-name').events.input();assert.equal(m.el('save-draft-btn').disabled,true);
 m.el('nt-point-name').value='Parking';m.el('nt-point-name').events.input();assert.equal(m.el('save-draft-btn').disabled,false);
 m.context.editingDraft={id:42,ownerId:'owner'};m.context.syncPointKindSelection();
 assert.equal(m.el('nt-point-name').required,false);assert.equal(m.el('nt-point-name-label').textContent,'Nazwa miejsca (opcjonalnie)');assert.equal(m.el('save-draft-btn').textContent,'Zapisz zmiany');assert.ok(m.buttons.every(b=>!b.disabled));
});
test('UI19 publish saves the existing place then submits it; no success dialog on failure',async()=>{
 const source=login.slice(login.indexOf("  el('draft-form').addEventListener"),login.indexOf("  el('refresh-mine-btn').addEventListener"));
 const els=new Map(),calls=[],dialogs=[],messages=[];let fail=false,cleared=0;
 const el=id=>{if(!els.has(id))els.set(id,{value:'',hidden:false,events:{},addEventListener(n,f){this.events[n]=f;}});return els.get(id);};
 el('point-kind').value='place';el('point-status').value='Nieokreślony';
 const context={el,activeUser:{id:'owner'},selectedPoint:{lat:1,lon:2},writingDraft:false,submittingDraft:false,editingDraft:{id:42,ownerId:'owner',publish:true},pointStatuses:{place:['Nieokreślony']},
 db:{auth:{async getUser(){return {data:{user:{id:'owner'}}};}},async rpc(name,args){calls.push({name,args});return name==='submit_map_point_for_review'&&fail?{error:{message:'failure'}}:{};}},
 message(...args){messages.push(args);},clearSelection(){cleared++;},async loadMyPoints(){},showPointSavedDialog(...args){dialogs.push(args);},syncPointKindSelection(){}};
 vm.runInNewContext(source,context);const save=()=>el('draft-form').events.submit({preventDefault(){}});
 await save();assert.equal(calls.length,0);
 el('nt-point-name').value='Parking';fail=true;await save();assert.equal(calls.length,2);assert.equal(dialogs.length,0);assert.equal(cleared,0);assert.match(messages.at(-1)[1],/Nie udało się potwierdzić wysłania/);
 fail=false;await save();assert.equal(calls[2].name,'update_private_map_point_v2');assert.equal(calls[2].args.p_name,'Parking');assert.equal(calls[3].name,'submit_map_point_for_review');assert.equal(calls[3].args.p_point_id,'42');assert.equal(cleared,1);assert.deepEqual(dialogs,[['owner',true]]);
});

test('UI20 one shared library contains routes and own points, community stays separate',()=>{
 const library=login.slice(login.indexOf('<section class="card" id="nt-library-panel">'),login.indexOf('<section class="card" id="public-points-panel">'));
 // Etap 4b v2: „Moje trasy” to jeden przycisk, który bezpośrednio otwiera panel B4.3
 // (sekcje „Na koncie” i „Na tym urządzeniu”), bez dodatkowego poziomu rozwijania.
 assert.doesNotMatch(login,/id="nt-library-routes-details"/);
 assert.match(library,/<button type="button" id="nt-library-open-btn"[^>]*aria-haspopup="dialog"[^>]*>Moje trasy<\/button>/);
 assert.ok(library.indexOf('id="nt-library-open-btn"')<library.indexOf('id="nt-my-points-details"'),'Moje trasy przed Moimi punktami');
 assert.doesNotMatch(login,/id="nt-library-local-btn"|id="nt-library-account-btn"/);
 assert.match(login,/el\('nt-library-open-btn'\)\.addEventListener\('click',\(\)=>\{[\s\S]{0,200}libraryUi\.open\(\)/);
 assert.match(login,/<div id="nt-library-layer" hidden><\/div>/);
 assert.ok(library.includes('id="nt-my-points-details"'));
 assert.doesNotMatch(login,/id="jump-mine-btn"|id="nt-main-library-btn"/);
 assert.match(login,/el\('nt-library-details'\)\.open=true;\s*el\('nt-my-points-details'\)\.open=true;/);
 assert.match(login,/el\('nt-my-points-filter'\)\.value='all';/);
});
test('UI20 point filter shows each publication state without changing the saved list',()=>{
 const items=['draft','approved','pending','rejected'].map(reviewStatus=>({dataset:{reviewStatus},hidden:false}));
 const select={value:'all',addEventListener(){}},empty={hidden:true};
 const context={el(id){return {'nt-my-points-filter':select,'my-points':{children:items},'nt-my-points-empty':empty}[id];}};
 const source=login.slice(login.indexOf('  function filterMyPoints(){'),login.indexOf('  async function loadMyPoints('));
 vm.runInNewContext(source,context);
 for(const status of ['draft','approved','pending','rejected']){
  select.value=status;context.filterMyPoints();
  assert.equal(items.filter(x=>!x.hidden).length,1);assert.equal(items.find(x=>!x.hidden).dataset.reviewStatus,status);assert.equal(empty.hidden,true);
 }
 select.value='all';context.filterMyPoints();assert.equal(items.filter(x=>!x.hidden).length,4);
 items.pop();select.value='rejected';context.filterMyPoints();assert.equal(empty.hidden,false);
});
test('UI20 route shortcuts request the selected archive with recovery taking priority',()=>{
 assert.match(login,/bridge\.openRoutes\(section\)/);
 assert.match(login,/working-recovery-dialog'\)\?\.open\)return;/);
 assert.match(planner,/function showMyRoutes\(section=null\)/);
 assert.match(planner,/if\(section==='local'\|\|section==='account'\)setTripsSection\(section\)/);
 for(const source of scripts(planner))new vm.Script(source);
});


test('UI21 private point preview checks ownership, renders text safely and clears on logout',async()=>{
 const source=login.slice(login.indexOf('  function clearPrivatePointPreview(){'),login.indexOf('  let deletePointTarget=null'));
 const filters=[],markers=[],messages=[];let removed=0,reads=0,release=null,signalRead=null;
 const p={id:42,user_id:'owner',visibility:'private',review_status:'draft',kind:'place',name:'<b>test</b>',note:'<img>',lat:59,lon:18};
 const db={auth:{async getUser(){return {data:{user:{id:'owner'}}};}},from(name){reads++;assert.equal(name,'map_points');return {select(){return this;},eq(k,v){filters.push([k,v]);return this;},async single(){if(signalRead!==null)return new Promise(resolve=>{release=resolve;signalRead();});return {data:p};}};}};
 const context={db,activeUser:{id:'owner'},seq:1,privatePointRequest:0,privatePointMarker:null,writingDraft:false,submittingDraft:false,editingDraft:null,selectedPoint:null,
 map:{removeLayer(){removed++;},closePopup(){},invalidateSize(){},getZoom(){return 10;},setView(coords,zoom){assert.deepEqual(Array.from(coords),[59,18]);assert.equal(zoom,15);}},
 L:{divIcon(o){return o;},marker(){const marker={bindPopup(popup){this.popup=popup;return this;},addTo(){markers.push(this);return this;},openPopup(){this.opened=true;}};return marker;}},
 document:{createElement(){return {children:[],appendChild(v){this.children.push(v);}};}},
 pointDisplayTitle(p){return p.name;},revealMapViewport(){},message(...args){messages.push(args);}};
 vm.runInNewContext(source,context);const button={disabled:false};
 await context.showPrivatePoint(42,'other',button);assert.equal(reads,0);
 await context.showPrivatePoint(42,'owner',button);
 assert.deepEqual(filters,[['id',42],['user_id','owner'],['visibility','private'],['review_status','draft']]);
 assert.equal(markers.length,1);assert.equal(markers[0].opened,true);
 assert.equal(markers[0].popup.children[0].textContent,'<b>test</b>');
 assert.equal(markers[0].popup.children[2].textContent,'<img>');
 context.clearPrivatePointPreview();assert.equal(removed,1);assert.equal(context.privatePointMarker,null);
 p.user_id='other';await context.showPrivatePoint(42,'owner',button);assert.equal(markers.length,1);assert.equal(messages.length,1);
 p.user_id='owner';const started=new Promise(resolve=>{signalRead=resolve;});
 const pending=context.showPrivatePoint(42,'owner',button);
 await started;assert.equal(typeof release,'function');
 context.activeUser=null;context.clearPrivatePointPreview();release({data:p});await pending;
 assert.equal(markers.length,1);assert.equal(button.disabled,false);
 assert.match(login,/if\(previous!==owner\)\{\s*closePointSavedDialog\(\);\s*clearPrivatePointPreview\(\);/);
});

test('UI21 delete dialog is explicit, cancellable, owner-only and verifies deletion',async()=>{
 const source=login.slice(login.indexOf('  let deletePointTarget=null'),login.indexOf('  function filterMyPoints(){'));
 const elements=new Map(),filters=[],messages=[];
 let deletes=0,cleared=0,refreshes=0,mode='ok',authOwner='owner',signal=null,release=null;
 const el=id=>{if(!elements.has(id))elements.set(id,{open:false,hidden:false,disabled:false,textContent:'',events:{},showModal(){this.open=true;},close(){this.open=false;},addEventListener(n,f){this.events[n]=f;}});return elements.get(id);};
 const db={auth:{async getUser(){return {data:{user:{id:authOwner}}};}},from(name){assert.equal(name,'map_points');return {delete(){deletes++;return this;},eq(k,v){filters.push([k,v]);return this;},select(cols){assert.equal(cols,'id');return this;},async single(){if(signal)return new Promise(resolve=>{release=resolve;signal();});return mode==='ok'?{data:{id:42}}:{error:{message:'failure'}};}};}};
 const context={el,db,activeUser:{id:'owner'},writingDraft:false,submittingDraft:false,editingDraft:null,selectedPoint:null,pointDisplayTitle(){return 'Miejsce';},clearPrivatePointPreview(){cleared++;},async loadMyPoints(){refreshes++;},message(...args){messages.push(args);}};
 vm.runInNewContext(source,context);
 const dialog=el('nt-delete-point-dialog'),p={id:42,name:'TEST UI21',review_status:'draft',visibility:'private'};
 context.requestDeletePoint(p,'other');assert.equal(dialog.open,false);
 for(const review_status of ['approved','pending','rejected']){context.requestDeletePoint({...p,review_status},'owner');assert.equal(dialog.open,false);}
 context.requestDeletePoint({...p,visibility:'public'},'owner');assert.equal(dialog.open,false);
 context.requestDeletePoint(p,'owner');assert.equal(dialog.open,true);
 assert.equal(el('nt-delete-point-text').textContent,'Czy chcesz usunąć punkt „TEST UI21”?');
 el('nt-delete-point-cancel').events.click();assert.equal(dialog.open,false);
 await context.confirmDeletePoint();assert.equal(deletes,0);
 context.requestDeletePoint(p,'owner');authOwner='other';await context.confirmDeletePoint();assert.equal(deletes,0);assert.equal(el('nt-delete-point-error').hidden,false);
 context.closeDeletePointDialog();authOwner='owner';
 context.requestDeletePoint(p,'owner');mode='fail';await context.confirmDeletePoint();assert.equal(deletes,1);assert.equal(cleared,0);assert.equal(refreshes,0);assert.equal(dialog.open,true);assert.equal(el('nt-delete-point-error').hidden,false);
 context.closeDeletePointDialog();filters.length=0;mode='ok';
 context.requestDeletePoint(p,'owner');await context.confirmDeletePoint();
 assert.deepEqual(filters,[['id','42'],['user_id','owner'],['visibility','private'],['review_status','draft']]);
 assert.equal(deletes,2);assert.equal(cleared,1);assert.equal(refreshes,1);assert.equal(dialog.open,false);assert.equal(messages.at(-1)[1],'Usunięto punkt.');
 const started=new Promise(resolve=>{signal=resolve;});
 context.requestDeletePoint(p,'owner');const pending=context.confirmDeletePoint();await started;
 assert.equal(el('nt-delete-point-confirm').disabled,true);
 context.activeUser=null;context.closeDeletePointDialog();release({data:{id:42}});await pending;
 assert.equal(refreshes,1);assert.equal(dialog.open,false);
 assert.match(login,/clearPrivatePointPreview\(\);\s*closeDeletePointDialog\(\);\s*el\('nt-my-points-filter'\)/);
 const markup=login.match(/<dialog id="nt-delete-point-dialog"[\s\S]*?<\/dialog>/)[0];
 assert.match(markup,/Usunąć punkt\?/);assert.doesNotMatch(markup,/nie można cofnąć/i);
});


test('UI22 hierarchy uses white titles, indentation and open backgrounds without added shadows',()=>{
 const css=login.match(/<style id="nt-ui22-panel-detailing">([\s\S]*?)<\/style>/)?.[1];
 assert.ok(css);
 assert.match(css,/font-size:19\.5px;font-weight:600;color:#F7F9F6/);
 assert.match(css,/font-size:16\.5px;font-weight:500/);
 assert.match(css,/details\[open\]>summary\.nt-workspace-summary\{background:/);
 assert.match(css,/margin-inline-start:12px;padding-inline-start:8px/);
 assert.match(css,/#draft-status:not\(\.error\)\{background:transparent;border:0/);
 assert.match(css,/@media\(max-width:380px\)/);
 for(const match of css.matchAll(/box-shadow:([^;}]+)/g))assert.equal(match[1],'none');
});
test('UI22 coordinates are directly visible and updated on selection and edit',()=>{
 assert.match(login,/<p id="selected-coords" role="status">Nie wybrano współrzędnych\.<\/p>/);
 assert.doesNotMatch(login,/point-coords-details|Położenie punktu · szczegóły/);
 assert.equal([...login.matchAll(/textContent='Położenie: '\+lat\.toFixed\(6\)\+', '\+lon\.toFixed\(6\)/g)].length,2);
 assert.match(login,/textContent='Nie wybrano współrzędnych\.'/);
 assert.match(login,/#point-sheet #selected-coords\{font-size:13\.5px;font-weight:400[^}]*background:transparent;border:0/);
});

test('Subtle typography preserves system font, weights and map symbols',()=>{
 assert.match(login,/font:15\.5px system-ui,-apple-system,Arial,sans-serif/);
 assert.match(login,/letter-spacing:0\.2px/);
 assert.match(login,/#point-sheet #selected-coords\{font-size:13\.5px;font-weight:400[^}]*text-shadow:none/);
 assert.match(login,/\.leaflet-control-attribution\{font-size:10px!important/);
});
