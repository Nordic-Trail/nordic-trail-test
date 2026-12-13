// Etap 4e: zapis edytowanej trasy z konta a zmiana sesji – testy Node bez sieci i bez Supabase.
// Prawdziwy adapter konta (private-route-library.js) związany z generacją sesji przez sessionLibrary()
// (account-route-save.js), na makiecie bazy z revision (UPDATE warunkowy) i kluczem (user_id, route_id).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const S=require('../staging-account-edit-preview-20261204/account-route-save.js');
const createRouteLibrary=require('../staging-account-edit-preview-20261204/private-route-library.js');
const DIR='staging-account-edit-preview-20261204/';
const read=f=>fs.readFileSync(f,'utf8');

const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const REV1='00000000-0000-4000-8000-000000000001';
const clone=v=>JSON.parse(JSON.stringify(v));
const route=(id,name)=>({id,name,data:{version:2,trip:{waypoints:[]},routes:{}},manualGaps:[]});

// Makieta bazy: wiersze z revision; UPDATE tylko przy zgodnym revision; 23505 przy duplikacie.
// getUserHold: przed wysłaniem operacji. writeHold: operacja wykonana w bazie, odpowiedź wstrzymana.
function fakeDb(){
 const st={user:A,rows:new Map(),ops:[],getUserHold:null,writeHold:null,rev:1};
 const key=(o,id)=>o+'|'+id;
 const nextRev=()=>'00000000-0000-4000-8000-'+String(++st.rev).padStart(12,'0');
 st.put=(o,item,revision=REV1)=>st.rows.set(key(o,item.id),{item:clone(item),revision});
 st.row=(o,id)=>st.rows.get(key(o,id));
 const db={
  auth:{getUser:async()=>{st.ops.push('getUser');if(st.getUserHold){const h=st.getUserHold;st.getUserHold=null;await h();}return {data:{user:st.user?{id:st.user}:null},error:null};}},
  from(){
   const q={op:'select',f:{}};
   const b={select:()=>b,order:()=>b,range:()=>b,maybeSingle:()=>b,eq:(k,v)=>{q.f[k]=v;return b;},
    insert:p=>{q.op='insert';q.payload=p;return b;},update:p=>{q.op='update';q.payload=p;return b;},
    then:(ok,fail)=>run(q).then(ok,fail)};
   return b;
  }
 };
 async function run(q){
  st.ops.push(q.op);
  let res;
  if(q.op==='insert'){
   const k=key(q.payload.user_id,q.payload.route_id);
   if(st.rows.has(k))res={data:null,error:{code:'23505'}};
   else{st.rows.set(k,{item:clone(q.payload.item),revision:nextRev()});res={data:null,error:null};}
  }else if(q.op==='update'){
   const r=st.rows.get(key(q.f.user_id,q.f.route_id));
   if(!r||r.revision!==q.f.revision)res={data:null,error:null};
   else{r.item=clone(q.payload.item);r.revision=nextRev();res={data:{route_id:q.f.route_id,item:clone(r.item),revision:r.revision},error:null};}
  }else{
   const r=st.rows.get(key(q.f.user_id,q.f.route_id));
   res={data:r?{route_id:q.f.route_id,item:clone(r.item),revision:r.revision}:null,error:null};
  }
  if(q.op!=='select'&&st.writeHold){const h=st.writeHold;st.writeHold=null;await h();}
  return res;
 }
 return {db,st};
}
function env(){
 const fake=fakeDb(),e={owner:A,generation:1,fake};
 e.switch=o=>{e.owner=o;e.generation++;fake.st.user=o;};
 e.o={createLibrary:getContext=>createRouteLibrary(getContext),context:()=>({db:fake.db,userId:e.owner}),session:()=>({owner:e.owner,generation:e.generation})};
 e.bind=owner=>S.sessionLibrary(e.o,owner);
 return e;
}
const writes=st=>st.ops.filter(x=>x==='update'||x==='insert').length;

test('4e: sessionLibrary() – inne konto lub brak konta: null i zero zapytań',()=>{
 const e=env();
 assert.equal(e.bind(B),null);assert.equal(e.bind(null),null);assert.equal(e.bind(undefined),null);
 e.switch(null);assert.equal(e.bind(A),null);
 assert.equal(e.fake.st.ops.length,0);
 assert.equal(S.sessionLibrary(null,A),null);
});
test('4e: regresja – UPDATE z aktualnym revision działa; stary revision daje ROUTE_VERSION_CONFLICT i nie nadpisuje',async()=>{
 const e=env();e.fake.st.put(A,route('acc-1','Stara'));
 const lib=e.bind(A);
 const saved=await lib.update(A,route('acc-1','Nowa'),REV1);
 assert.equal(saved.item.name,'Nowa');assert.notEqual(saved.revision,REV1);
 await assert.rejects(e.bind(A).update(A,route('acc-1','Inna'),REV1),e=>e.code==='ROUTE_VERSION_CONFLICT');
 assert.equal(e.fake.st.row(A,'acc-1').item.name,'Nowa','bez nadpisania');
});
test('4e: zmiana sesji PRZED wysłaniem (A → B → A podczas getUser) – UPDATE nie zostaje wysłany',async()=>{
 const e=env();e.fake.st.put(A,route('acc-1','Stara'));
 const lib=e.bind(A);
 e.fake.st.getUserHold=async()=>{e.switch(B);e.switch(A);};
 await assert.rejects(lib.update(A,route('acc-1','Nowa'),REV1),x=>x.code==='ACCOUNT_CHANGED');
 assert.equal(writes(e.fake.st),0,'bez UPDATE');
 assert.equal(e.fake.st.row(A,'acc-1').item.name,'Stara');
});
test('4e: zmiana sesji PRZED wysłaniem kopii (A → B → A podczas getUser) – INSERT nie zostaje wysłany',async()=>{
 const e=env();const lib=e.bind(A);
 e.fake.st.getUserHold=async()=>{e.switch(B);e.switch(A);};
 await assert.rejects(lib.save(A,route('t-copy','Kopia')),x=>x.code==='ACCOUNT_CHANGED');
 assert.equal(writes(e.fake.st),0,'bez INSERT');
 assert.equal(e.fake.st.row(A,'t-copy'),undefined);
});
test('4e: zmiana sesji PO wysłaniu UPDATE/INSERT – operacja dotyczy konta z chwili kliknięcia, spóźniona odpowiedź jest odrzucona',async()=>{
 const e=env();e.fake.st.put(A,route('acc-1','Stara'));
 let lib=e.bind(A);
 e.fake.st.writeHold=async()=>{e.switch(B);e.switch(A);};
 await assert.rejects(lib.update(A,route('acc-1','Nowa'),REV1),x=>x.code==='ACCOUNT_CHANGED');
 assert.equal(writes(e.fake.st),1,'UPDATE był już wysłany');
 assert.equal(e.fake.st.row(A,'acc-1').item.name,'Nowa','zapis na koncie A (z chwili kliknięcia)');
 lib=e.bind(A);
 e.fake.st.writeHold=async()=>{e.switch(B);};
 await assert.rejects(lib.save(A,route('t-copy','Kopia')),x=>x.code==='ACCOUNT_CHANGED');
 assert.equal(e.fake.st.row(B,'t-copy'),undefined,'nic na koncie B');
 assert.ok(e.fake.st.row(A,'t-copy'));
});
test('4e: adapter związany z sesją nie działa po zmianie generacji nawet dla tego samego konta',async()=>{
 const e=env();const lib=e.bind(A);
 e.switch(B);e.switch(A);
 await assert.rejects(lib.save(A,route('x','X')),x=>x.code==='ACCOUNT_CHANGED');
 await assert.rejects(lib.getVersioned(A,'x'),x=>x.code==='ACCOUNT_CHANGED');
 assert.equal(e.fake.st.ops.length,0,'bez zapytań');
});
test('4e: commitAccountRoute() zapisuje przez NTSessionRouteLibrary.bind(owner), nie przez globalny adapter',()=>{
 const p=read(DIR+'planner.html');
 const body=p.slice(p.indexOf('async function commitAccountRoute'),p.indexOf("el('account-conflict-copy')"));
 assert.ok(body.includes('window.parent.NTSessionRouteLibrary?.bind(owner)'));
 assert.ok(!body.includes('accountLibrary()'),'bez globalnego adaptera');
 assert.ok(body.includes('bridge.update(owner,item,accountRevision)'),'revision bez zmian');
 assert.ok(body.includes("if(e.code==='ROUTE_VERSION_CONFLICT')"),'obsługa konfliktu bez zmian');
 assert.ok(body.indexOf('if(!bridge)')<body.indexOf('accountSaving=true'),'bez adaptera: nic nie jest wysyłane');
 const html=read(DIR+'index.html');
 assert.ok(html.includes('window.NTSessionRouteLibrary=Object.freeze({'));
 // Etap 5: most udostępnia też warunkowe remove (z revision) dla „Usuń z konta”.
 assert.ok(html.includes('return lib?Object.freeze({save:lib.save,update:lib.update,getVersioned:lib.getVersioned,remove:lib.remove}):null;'),'tylko save, update, getVersioned, remove');
 const save=read(DIR+'account-route-save.js');
 assert.ok(save.includes('const library = sessionLibrary(o, owner);'),'saver 4d używa wspólnej funkcji');
 assert.equal((save.match(/o\.createLibrary\(/g)||[]).length,1,'jedno miejsce tworzenia adaptera (bez powielania)');
});
