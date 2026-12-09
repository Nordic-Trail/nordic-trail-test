import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const root='staging-account-edit-preview-20261204';
const login=fs.readFileSync(root+'/index.html','utf8');
const recovery=fs.readFileSync(root+'/recovery.html','utf8');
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
 const context={document:{getElementById:el},window:{supabase:{createClient(_u,_k,o){options=o;return {auth};}},addEventListener(){}},location:{hash,pathname:'/recovery.html'},history:{replaceState(){cleared++;}},URLSearchParams,setTimeout(f){timeout=f;return 1;},clearTimeout(){timeout=null;}};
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
