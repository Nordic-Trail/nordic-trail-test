// Etap 4d: „Zapisz na koncie” – testy Node bez sieci i bez Supabase.
// Prawdziwy model tras (integration-model.js, routing-core.js), prawdziwy adapter konta (private-route-library.js)
// na makiecie bazy z kluczem głównym (user_id, route_id) i błędem 23505 jak w PostgreSQL.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const T=require('../staging-account-edit-preview-20261204/route-integrity.js');
const S=require('../staging-account-edit-preview-20261204/account-route-save.js');
const D=require('../staging-account-edit-preview-20261204/library-adapter.js');
const createRouteLibrary=require('../staging-account-edit-preview-20261204/private-route-library.js');
const I=require('../staging-trips-integrated/integration-model.js');
const M=require('../staging-trips/route-model.js');
const R=require('../staging-trips/routing-core.js');
const DIR='staging-account-edit-preview-20261204/';
const read=f=>fs.readFileSync(f,'utf8');

const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const clone=v=>JSON.parse(JSON.stringify(v));

// Trasa: start -> parking (samochód). Opcjonalnie odcinek pieszy z luką > 50 m i szkicem ręcznym.
function makeItem(id,name,lat=59.10){
 let t=M.renameTrip(M.emptyTrip(),name);
 t=M.add(t,{lat,lon:17.50,name:'Start',kind:'start',mode:'none'});
 t=M.add(t,{lat:lat+0.02,lon:17.56,name:'Cel',kind:'parking',mode:'drive'});
 const routes={};
 for(const s of R.displaySegments(t,{}))routes[s.key]={key:s.key,mode:s.mode,status:'routed',legalAccess:'unverified',points:[s.from,{lat:lat+0.01,lon:17.53},s.to],km:4.2};
 return {id,name,versionBase:id,versionNumber:1,createdAt:'2026-12-01T10:00:00.000Z',updatedAt:'2026-12-01T10:00:00.000Z',data:I.pack(t,routes),manualGaps:[]};
}
function walkGapItem(id='walk-gap'){
 let t=M.renameTrip(M.emptyTrip(),'Szkic pieszy');
 t=M.add(t,{lat:59.14,lon:17.50,name:'Start',kind:'start',mode:'none'});
 t=M.add(t,{lat:59.16,lon:17.56,name:'Cel',kind:'parking',mode:'walk'});
 const routes={};
 for(const s of R.displaySegments(t,{}))routes[s.key]={key:s.key,mode:s.mode,status:'routed',legalAccess:'unverified',points:[{lat:59.141,lon:17.50},{lat:59.15,lon:17.53},s.to],km:4.2};
 const data=I.pack(t,routes);
 return {id,name:'Szkic pieszy',versionBase:id,versionNumber:1,createdAt:'2026-12-01T10:00:00.000Z',updatedAt:'2026-12-01T10:00:00.000Z',
  data,manualGaps:[{segmentKey:Object.keys(data.routes)[0],side:'start',via:[{lat:59.1405,lon:17.5}]}]};
}
const DEPS={I,R};
const segKey=item=>Object.keys(item.data.routes)[0];
// Zestaw uszkodzeń (13b z etapu 4c + przypadki z audytu: lat 999, routes: null, szkic bez odcinka).
function corpus(){
 const base=makeItem('geo-ok','Geometria wzorcowa',59.12),k=segKey(base);
 const v=(id,f)=>{const r=clone(base);r.id=id;f(r);return r;};
 return [
  v('geo-point',r=>{r.data.routes[k].points[1]={lat:'x',lon:17.53};}),
  v('geo-lat999',r=>{r.data.routes[k].points[1]={lat:999,lon:17.53};}),
  v('routes-null',r=>{r.data.routes=null;}),
  v('geo-far',r=>{r.data.routes[k].points[0]={lat:60.5,lon:17.5};}),
  v('geo-km',r=>{r.data.routes[k].km=-1;}),
  v('geo-extra',r=>{r.data.routes['p8>p9']=clone(r.data.routes[k]);}),
  v('gap-orphan',r=>{r.manualGaps=[{segmentKey:'p1>p9',side:'start',via:[]}];}),
  v('gap-bad',r=>{r.manualGaps=[{segmentKey:1,side:'x',via:'abc'}];}),
  v('name-long',r=>{r.name='x'.repeat(101);}),
  v('data-bad',r=>{r.data={version:2,trip:{waypoints:'x'}};})
 ];
}

// ---------- Makieta bazy: tabela saved_routes z kluczem (user_id, route_id), 23505 przy duplikacie. ----------
function fakeDb(){
 const st={user:A,rows:new Map(),inserts:[],calls:[],getUserHold:null,insertHold:null,loseInsert:0,failInsert:0};
 const key=(o,id)=>o+'|'+id;
 st.row=(o,id)=>st.rows.get(key(o,id));
 st.put=(o,item)=>st.rows.set(key(o,item.id),clone(item));
 st.count=o=>[...st.rows.keys()].filter(k=>k.startsWith(o+'|')).length;
 const db={
  auth:{getUser:async()=>{st.calls.push('getUser');if(st.getUserHold)await st.getUserHold();return {data:{user:st.user?{id:st.user}:null},error:null};}},
  from(table){
   const q={table,op:'select',f:{}};
   const b={
    select:()=>b,order:()=>b,range:()=>b,maybeSingle:()=>{q.single=true;return b;},
    eq:(k,v)=>{q.f[k]=v;return b;},
    insert:p=>{q.op='insert';q.payload=p;return b;},
    then:(ok,fail)=>run(q).then(ok,fail)
   };
   return b;
  }
 };
 async function run(q){
  st.calls.push(q.op);
  if(q.op==='insert'){
   st.inserts.push(clone(q.payload));
   if(st.insertHold)await st.insertHold();
   if(st.failInsert>0){st.failInsert--;return {data:null,error:{message:'network'}};}
   const k=key(q.payload.user_id,q.payload.route_id);
   if(st.rows.has(k))return {data:null,error:{code:'23505',message:'duplicate key'}};
   st.rows.set(k,clone(q.payload.item));
   if(st.loseInsert>0){st.loseInsert--;return {data:null,error:{message:'network: odpowiedź utracona'}};}
   return {data:null,error:null};
  }
  if(q.op==='select'&&q.f.route_id!==undefined){
   const item=st.rows.get(key(q.f.user_id,q.f.route_id));
   return {data:item?{route_id:q.f.route_id,item:clone(item),revision:'00000000-0000-4000-8000-000000000001'}:null,error:null};
  }
  return {data:[],error:null};
 }
 return {db,st};
}

// Aplikacja w miniaturze: sesja z generacją (jak librarySession w index.html) i archiwum lokalne.
function app(items,{confirm=()=>true,fake=fakeDb()}={}){
 const env={owner:A,generation:1,archive:{version:1,activeId:'keep',items:clone(items)},confirms:[],archiveReads:0,archiveWrites:0,fake};
 env.switch=owner=>{env.owner=owner;env.generation++;fake.st.user=owner;};
 env.saver=S.create({
  createLibrary:getContext=>createRouteLibrary(getContext),
  context:()=>({db:fake.db,userId:env.owner}),
  session:()=>({owner:env.owner,generation:env.generation}),
  readArchive:()=>{env.archiveReads++;return clone(env.archive);},
  integrity:T,deps:DEPS,
  confirm:text=>{env.confirms.push(text);return confirm(text,env);}
 });
 return env;
}

// ---------------------------- route-integrity.js ----------------------------
test('4d: poprawne trasy przechodzą kontrolę (zwykła i z pieszym szkicem ręcznym)',()=>{
 assert.ok(T.check(makeItem('ok','Dobra'),'ok',DEPS));
 assert.ok(T.check(walkGapItem(),'walk-gap',DEPS));
});
test('4d: uszkodzone zapisy (13b + lat 999, routes: null, szkic bez odcinka) są odrzucane; I.unpack() sam ich nie wykrywa',()=>{
 for(const item of corpus())assert.throws(()=>T.check(item,item.id,DEPS),/INVALID_ROUTE/,item.id);
 const c=corpus(),byId=id=>c.find(x=>x.id===id);
 for(const id of ['geo-point','geo-lat999','routes-null'])assert.equal(Object.keys(I.unpack(byId(id).data).routes).length,0,'I.unpack po cichu pomija ('+id+')');
 assert.throws(()=>T.check(makeItem('a','A'),'b',DEPS),/INVALID_ROUTE/,'ID musi się zgadzać');
});
test('4d: nazwa kopii z dopiskiem „ (kopia)” nigdy nie przekracza 100 znaków i nie rozcina znaków',()=>{
 assert.equal(T.copyName('Kungsleden'),'Kungsleden (kopia)');
 for(const name of ['a'.repeat(100),'a'.repeat(92),'a'.repeat(93),'😀'.repeat(50),'a'+'😀'.repeat(49),'ż'.repeat(100),'x'.repeat(91)+'   ']){
  const n=T.copyName(name);
  assert.ok(n.length<=100,name.length+' -> '+n.length);
  assert.ok(n.endsWith(' (kopia)'));
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(n),'bez rozciętej pary surogatów');
 }
});
test('4d: kopia K2 ma powtarzalne ID i treść; niezależne trasy o tej samej geometrii dają różne kopie',async()=>{
 const item=makeItem('t-1','Pętla');
 const a=await T.copyFor(item),b=await T.copyFor(JSON.parse(JSON.stringify(item)));
 const shuffled=Object.fromEntries(Object.entries(item).reverse());
 const c=await T.copyFor(shuffled);
 assert.equal(a.id,b.id);assert.equal(a.id,c.id,'kolejność kluczy nie ma znaczenia');
 assert.equal(T.canonical(a.item),T.canonical(c.item));
 assert.match(a.id,/^c-[0-9a-f]{64}$/);assert.ok(a.id.length<=100);
 assert.equal(a.item.name,'Pętla (kopia)');assert.equal(a.item.id,a.id);
 assert.equal(item.id,'t-1','rekord lokalny bez zmian');
 const twin=clone(item);twin.id='t-2';
 assert.notEqual((await T.copyFor(twin)).id,a.id,'inna trasa (inne ID), ta sama geometria: inna kopia');
 const edited=clone(item);edited.updatedAt='2026-12-02T10:00:00.000Z';
 assert.notEqual((await T.copyFor(edited)).id,a.id,'inna wersja: inna kopia');
});
test('4d: rozmiar rekordu liczony jak octet_length(item::text) w jsonb (spacje, UTF-8, liczby bez wykładnika)',()=>{
 assert.equal(T.itemBytes({a:1,b:[1,2],c:'ż'}),'{"a": 1, "b": [1, 2], "c": "ż"}'.length+1);
 assert.equal(T.itemBytes([1e-7]),'[0.0000001]'.length);
 assert.equal(T.itemBytes({x:1e21}),'{"x": 1000000000000000000000}'.length);
 const item=makeItem('big','Duża');
 const base=T.itemBytes(item);
 item.pad='a'.repeat(5000000-base-'"pad": "",'.length-1);
 assert.equal(T.itemBytes(item),5000000);assert.equal(T.withinSizeLimit(item),true);
 item.pad+='a';assert.equal(T.withinSizeLimit(item),false);
});

// ---------------------------- account-route-save.js ----------------------------
test('4d: zwykły zapis – jeden INSERT na bieżące konto, treść identyczna, archiwum lokalne tylko czytane',async()=>{
 const item=makeItem('dev-1','Gnesta'),env=app([item]);
 const r=await env.saver.save('dev-1');
 assert.equal(r.status,'saved');assert.equal(r.message,'Zapisano trasę na koncie.');
 assert.equal(env.fake.st.inserts.length,1);
 assert.equal(env.fake.st.inserts[0].user_id,A);
 assert.equal(T.canonical(env.fake.st.row(A,'dev-1')),T.canonical(item));
 assert.equal(env.archive.activeId,'keep');assert.equal(T.canonical(env.archive.items[0]),T.canonical(item));
 assert.equal(env.confirms.length,0,'bez pytania');
});
test('4d: trasa już jest na koncie (identyczna) – „już na koncie”, bez nowego wiersza',async()=>{
 const item=makeItem('dev-1','Gnesta'),env=app([item]);env.fake.st.put(A,item);
 const r=await env.saver.save('dev-1');
 assert.equal(r.status,'already_saved');assert.equal(env.fake.st.count(A),1);
});
test('4d: K2 – konflikt, „Anuluj” nic nie zmienia; „OK” zapisuje kopię; ponownie: „Ta wersja już jest na koncie.” bez pytania',async()=>{
 const item=makeItem('dev-1','Gnesta'),other=clone(item);other.name='Gnesta zmieniona na koncie';
 let answer=false;const env=app([item],{confirm:()=>answer});env.fake.st.put(A,other);
 let r=await env.saver.save('dev-1');
 assert.equal(r.status,'cancelled');assert.equal(env.fake.st.count(A),1);assert.equal(env.confirms.length,1);
 answer=true;r=await env.saver.save('dev-1');
 assert.equal(r.status,'copy_saved');assert.equal(env.fake.st.count(A),2);
 const copy=await T.copyFor(item),saved=env.fake.st.row(A,copy.id);
 assert.equal(T.canonical(saved),T.canonical(copy.item));assert.equal(saved.name,'Gnesta (kopia)');
 assert.equal(T.canonical(env.fake.st.row(A,'dev-1')),T.canonical(other),'wersja na koncie nienadpisana');
 r=await env.saver.save('dev-1');
 assert.equal(r.status,'copy_exists');assert.equal(env.confirms.length,2,'bez kolejnego pytania');assert.equal(env.fake.st.count(A),2);
 assert.equal(T.canonical(env.archive.items[0]),T.canonical(item),'trasa lokalna bez zmian');
});
test('4d: utrata odpowiedzi po udanym INSERT – ponowienie nie tworzy duplikatu (zwykły zapis i kopia K2)',async()=>{
 const item=makeItem('dev-1','Gnesta'),env=app([item]);
 env.fake.st.loseInsert=1;
 assert.equal((await env.saver.save('dev-1')).status,'error');
 assert.equal((await env.saver.save('dev-1')).status,'already_saved');
 assert.equal(env.fake.st.count(A),1);
 const item2=makeItem('dev-2','Druga'),env2=app([item2]),other=clone(item2);other.name='Inna';env2.fake.st.put(A,other);
 env2.fake.st.loseInsert=1;
 assert.equal((await env2.saver.save('dev-2')).status,'error');
 const r=await env2.saver.save('dev-2');
 assert.equal(r.status,'copy_exists');assert.equal(env2.fake.st.count(A),2,'jedna kopia');assert.equal(env2.confirms.length,1,'drugie pytanie zbędne');
});
test('4d: równoczesny zapis kopii z dwóch kart oraz po odświeżeniu aplikacji – jedna kopia',async()=>{
 const item=makeItem('dev-1','Gnesta'),other=clone(item);other.name='Inna';
 const fake=fakeDb();fake.st.put(A,other);
 // Dwie karty: osobne instancje aplikacji, wspólne konto i baza. Obie zdążą zapytać, zanim któraś zapisze.
 let release;const gate=new Promise(r=>{release=r;});let waiting=0;
 const tab=()=>app([item],{fake,confirm:()=>true});
 const t1=tab(),t2=tab();
 fake.st.insertHold=async()=>{waiting++;if(waiting>=2)release();await gate;};
 const results=await Promise.all([t1.saver.save('dev-1'),t2.saver.save('dev-1')]);
 // Pierwsze INSERT (to samo ID) obu kart kończą się konfliktem 23505, potem kopia K2.
 fake.st.insertHold=null;
 assert.deepEqual(results.map(r=>r.status).sort(),['copy_exists','copy_saved']);
 assert.equal(fake.st.count(A),2,'jedna kopia mimo dwóch kart');
 // Odświeżenie aplikacji: nowa instancja, ta sama wersja trasy – to samo ID kopii, bez pytania.
 const t3=tab();
 assert.equal((await t3.saver.save('dev-1')).status,'copy_exists');assert.equal(t3.confirms.length,0);
});
test('4d: A → B → A podczas weryfikacji konta przed INSERT – brak INSERT, brak komunikatu',async()=>{
 const item=makeItem('dev-1','Gnesta'),env=app([item]);
 env.fake.st.getUserHold=async()=>{env.fake.st.getUserHold=null;env.switch(B);env.switch(A);};
 const r=await env.saver.save('dev-1');
 assert.equal(r.status,'stale');assert.equal(r.silent,true);assert.equal(r.message,undefined);
 assert.equal(env.fake.st.inserts.length,0,'INSERT nie został wysłany');
});
test('4d: zmiana konta w trakcie INSERT, w trakcie pytania i przed zapisem kopii – bez komunikatu, nic na koncie B',async()=>{
 const item=makeItem('dev-1','Gnesta'),env=app([item]);
 env.fake.st.insertHold=async()=>{env.fake.st.insertHold=null;env.switch(B);};
 let r=await env.saver.save('dev-1');
 assert.equal(r.status,'stale');assert.equal(env.fake.st.count(B),0);assert.equal(env.fake.st.count(A),1,'zapis na koncie A z chwili kliknięcia');
 // Pytanie K2: zmiana konta A -> B -> A w trakcie pytania. Kopia nie jest zapisywana.
 const other=clone(item);other.name='Inna';
 const env2=app([item],{confirm:(_,e)=>{e.switch(B);e.switch(A);return true;}});env2.fake.st.put(A,other);
 r=await env2.saver.save('dev-1');
 assert.equal(r.status,'stale');assert.equal(env2.fake.st.count(A),1,'bez kopii');
 // Zmiana generacji po potwierdzeniu utworzenia kopii (INSERT kopii zakończony): bez komunikatu.
 const env3=app([item]);env3.fake.st.put(A,other);
 let n=0;env3.fake.st.insertHold=async()=>{if(++n===2){env3.fake.st.insertHold=null;env3.switch(B);}};
 r=await env3.saver.save('dev-1');
 assert.equal(r.status,'stale');assert.equal(r.silent,true);
});
test('4d: trasa zmieniona w innej karcie w trakcie pytania – nic nie jest zapisywane',async()=>{
 const item=makeItem('dev-1','Gnesta'),other=clone(item);other.name='Inna';
 const env=app([item],{confirm:(_,e)=>{e.archive.items[0].name='Zmieniona w innej karcie';return true;}});env.fake.st.put(A,other);
 const r=await env.saver.save('dev-1');
 assert.equal(r.status,'changed');assert.equal(env.fake.st.count(A),1);
});
test('4d: uszkodzony, zbyt duży lub brakujący rekord – odrzucony przed jakimkolwiek zapytaniem',async()=>{
 const items=corpus();const env=app(items);
 for(const item of items){const r=await env.saver.save(item.id);assert.equal(r.status,'invalid',item.id);assert.equal(r.error,true);}
 const big=makeItem('big','Duża');big.pad='a'.repeat(5000001);
 const env2=app([big]);assert.equal((await env2.saver.save('big')).status,'too_large');
 assert.equal((await env.saver.save('nie-ma')).status,'missing');
 assert.equal(env.fake.st.calls.length+env2.fake.st.calls.length,0,'bez zapytań do sieci');
});
test('4d: podwójne kliknięcie – jeden INSERT; bez konta – nic',async()=>{
 const item=makeItem('dev-1','Gnesta'),env=app([item]);
 const [a,b]=await Promise.all([env.saver.save('dev-1'),env.saver.save('dev-1')]);
 assert.deepEqual([a.status,b.status].sort(),['busy','saved']);assert.equal(env.fake.st.inserts.length,1);
 env.switch(null);
 const r=await env.saver.save('dev-1');assert.equal(r.status,'not_signed_in');assert.equal(r.silent,true);
});
test('4d: K2 – zmieniona kopia już na koncie: komunikat bez pytania i bez zapisu; długa nazwa kopii mieści się w limicie',async()=>{
 const item=makeItem('dev-1','Gnesta'),other=clone(item);other.name='Inna';
 const env=app([item]);env.fake.st.put(A,other);
 const copy=await T.copyFor(item),changed=clone(copy.item);changed.name='Kopia zmieniona';env.fake.st.put(A,changed);
 const r=await env.saver.save('dev-1');
 assert.equal(r.status,'copy_conflict');assert.equal(env.confirms.length,0);assert.equal(env.fake.st.inserts.length,1);
 const long=makeItem('dev-long','Ż'.repeat(100)),o2=clone(long);o2.name='Inna';
 const env2=app([long]);env2.fake.st.put(A,o2);
 assert.equal((await env2.saver.save('dev-long')).status,'copy_saved');
 const c2=await T.copyFor(long);assert.equal(env2.fake.st.row(A,c2.id).name.length,100);
});

// ---------------------------- library-adapter.js (accountCopy) ----------------------------
function storage(items){const v=JSON.stringify({version:1,activeId:null,items});return {getItem:k=>k===D.ARCHIVE_KEYS[0]?v:null,setItem(){throw Error('zapis');},removeItem(){throw Error('zapis');}};}
const lib=items=>({list:async()=>clone(items)});
test('4d: adapter – accountCopy rozpoznaje kopię K2 tylko po powtarzalnym ID i identycznej treści',async()=>{
 const data=D.createLibraryData({unpack:I.unpack,displaySegments:R.displaySegments,copyFor:T.copyFor});
 const a=makeItem('dev-a','A'),b=makeItem('dev-b','B'),c=makeItem('dev-c','C'),twin=clone(a);twin.id='dev-twin';
 const otherA=clone(a);otherA.name='A na koncie';
 const copyA=await T.copyFor(a),copyB=await T.copyFor(b),changedB=clone(copyB.item);changedB.name='zmieniona';
 // Konto: inna wersja A + kopia K2 A; inna wersja B + zmieniona kopia B; C identyczna; brak bliźniaka (ta sama geometria co A).
 const otherB=clone(b);otherB.name='B na koncie';
 const res=await data.load({library:lib([otherA,copyA.item,otherB,changedB,c]),session:()=>({owner:A,generation:1}),storage:storage([a,b,c,twin])});
 const by=id=>res.device.find(x=>x.routeId===id).accountCopy;
 assert.equal(by('dev-a'),'copy');assert.equal(by('dev-b'),'different');assert.equal(by('dev-c'),'same');
 assert.equal(by('dev-twin'),'none','identyczna geometria innej trasy nie oznacza zapisu');
 // Zmiana generacji w trakcie liczenia kopii: wynik odrzucony.
 let gen=1;const slow=D.createLibraryData({unpack:I.unpack,displaySegments:R.displaySegments,copyFor:async x=>{gen=2;return T.copyFor(x);}});
 await assert.rejects(slow.load({library:lib([otherA]),session:()=>({owner:A,generation:gen}),storage:storage([a])}),/ACCOUNT_CHANGED/);
 // Bez copyFor: zachowanie z etapu 4a.
 const plain=D.createLibraryData({unpack:I.unpack,displaySegments:R.displaySegments});
 const r2=await plain.load({library:lib([otherA,copyA.item]),session:()=>({owner:A,generation:1}),storage:storage([a])});
 assert.equal(r2.device[0].accountCopy,'different');
});

// ---------------------------- powiązania w plikach aplikacji ----------------------------
test('4d: index.html ładuje moduły przed adapterem i panelem; kontekst zapisu zależy od generacji sesji',()=>{
 const html=read(DIR+'index.html');
 const pos=f=>html.indexOf('src="./'+f);
 assert.ok(pos('route-integrity.js')>0&&pos('route-integrity.js')<pos('account-route-save.js')&&pos('account-route-save.js')<pos('library-adapter.js'));
 assert.ok(html.includes('session:librarySessionState,\n        readArchive:'),'saver używa tej samej sesji z generacją');
 assert.ok(html.includes("saveRouteToAccount:routeSaver?(routeId=>routeSaver.save(routeId)):undefined"));
 const save=read(DIR+'account-route-save.js');
 assert.ok(save.includes('if (!live()) return null;'),'kontekst adaptera znika po zmianie generacji');
 assert.ok(!/localStorage|setItem|removeItem/.test(save),'moduł zapisu nie zapisuje w pamięci przeglądarki');
 assert.ok(!/\.update\(|\.remove\(|upsert/.test(save),'bez nadpisywania i usuwania na koncie');
});
test('4d v2: copyRouteToAccount() w planerze zapisuje przez wspólny mechanizm 4d, nie przez globalny adapter konta',()=>{
 const p=read(DIR+'planner.html');
 const body=p.slice(p.indexOf('async function copyRouteToAccount'),p.indexOf('function setTripsSection'));
 assert.ok(body.includes('window.parent.NTLocalRouteAccountSave'));
 assert.ok(body.includes('saver.save(id,{expectedOwner:owner,allowCopy:false,'));
 assert.ok(body.includes('confirmFirst:item=>confirm(\'Zapisać kopię trasy „\'+item.name+'),'dotychczasowe pytanie zachowane');
 assert.ok(!/bridge\.save|accountLibrary\(\)\.save|\.save\(owner/.test(body),'bez bezpośredniego save() adaptera konta');
 assert.ok(!body.includes('I.unpack(item.data)'));
 const html=read(DIR+'index.html');
 assert.ok(html.includes('window.NTLocalRouteAccountSave=Object.freeze({'));
 assert.ok(html.includes('save:(routeId,options)=>routeSaver?routeSaver.save(routeId,options)'));
});

// ---------------------------- 4d v2: stara lista planera przez ten sam mechanizm ----------------------------
const OLD={allowCopy:false};
test('4d v2 (audyt): A → B → A przy wstrzymanym getUser() w ścieżce starej listy – brak INSERT',async()=>{
 const item=makeItem('dev-1','Gnesta'),env=app([item]);
 env.fake.st.getUserHold=async()=>{env.fake.st.getUserHold=null;env.switch(B);env.switch(A);};
 const r=await env.saver.save('dev-1',{...OLD,expectedOwner:A,confirmFirst:()=>true});
 assert.equal(r.status,'stale');assert.equal(r.silent,true);
 assert.equal(env.fake.st.inserts.length,0,'INSERT nie został wysłany');
 assert.equal(env.fake.st.count(A),0);
});
test('4d v2: pytanie starej listy – przed jakimkolwiek zapytaniem; „Anuluj” nic nie wysyła; „OK” zapisuje',async()=>{
 const item=makeItem('dev-1','Gnesta');
 let seen=null,answer=false;const env=app([item]);
 const confirmFirst=x=>{seen={name:x.name,calls:env.fake.st.calls.length};return answer;};
 let r=await env.saver.save('dev-1',{...OLD,expectedOwner:A,confirmFirst});
 assert.equal(r.status,'cancelled');assert.equal(seen.name,'Gnesta');assert.equal(seen.calls,0,'pytanie przed siecią');
 assert.equal(env.fake.st.calls.length,0,'po „Anuluj” bez zapytań');
 answer=true;r=await env.saver.save('dev-1',{...OLD,expectedOwner:A,confirmFirst});
 assert.equal(r.status,'saved');assert.equal(env.fake.st.inserts.length,1);
 assert.equal(T.canonical(env.fake.st.row(A,'dev-1')),T.canonical(item));
});
test('4d v2: zmiana konta lub generacji w trakcie pytania starej listy – bez zapytań i bez komunikatu',async()=>{
 const item=makeItem('dev-1','Gnesta'),env=app([item]);
 const r=await env.saver.save('dev-1',{...OLD,expectedOwner:A,confirmFirst:()=>{env.switch(B);env.switch(A);return true;}});
 assert.equal(r.status,'stale');assert.equal(r.silent,true);assert.equal(env.fake.st.calls.length,0);
});
test('4d v2: rekord lokalny zmieniony lub usunięty w innej karcie w trakcie pytania – nic nie jest zapisywane',async()=>{
 const item=makeItem('dev-1','Gnesta'),env=app([item]);
 let r=await env.saver.save('dev-1',{...OLD,expectedOwner:A,confirmFirst:()=>{env.archive.items[0].name='Zmieniona';return true;}});
 assert.equal(r.status,'changed');assert.equal(env.fake.st.calls.length,0);
 const env2=app([item]);
 r=await env2.saver.save('dev-1',{...OLD,expectedOwner:A,confirmFirst:()=>{env2.archive.items=[];return true;}});
 assert.equal(r.status,'changed');assert.equal(env2.fake.st.calls.length,0);
 // Zmiana w pytaniu dotyczy tylko kopii przekazanej do pytania, nie rekordu zapisywanego.
 const env3=app([item]);
 r=await env3.saver.save('dev-1',{...OLD,expectedOwner:A,confirmFirst:x=>{x.name='zmieniona w pytaniu';return true;}});
 assert.equal(r.status,'saved');assert.equal(env3.fake.st.row(A,'dev-1').name,'Gnesta');
});
test('4d v2: lista planera pokazana dla innego konta niż bieżące – bez pytania i bez zapytań',async()=>{
 const item=makeItem('dev-1','Gnesta'),env=app([item]);let asked=0;
 const r=await env.saver.save('dev-1',{...OLD,expectedOwner:B,confirmFirst:()=>{asked++;return true;}});
 assert.equal(r.status,'stale');assert.equal(asked,0);assert.equal(env.fake.st.calls.length,0);
});
test('4d v2: stara lista bez K2 – konflikt daje komunikat, bez kopii i bez drugiego pytania; uszkodzony rekord bez pytania',async()=>{
 const item=makeItem('dev-1','Gnesta'),other=clone(item);other.name='Inna';
 const env=app([item]);env.fake.st.put(A,other);let asked=0;
 const r=await env.saver.save('dev-1',{...OLD,expectedOwner:A,confirmFirst:()=>{asked++;return true;}});
 assert.equal(r.status,'conflict');assert.equal(r.error,true);assert.equal(asked,1);assert.equal(env.confirms.length,0);
 assert.equal(env.fake.st.count(A),1);assert.equal(env.fake.st.inserts.length,1,'tylko próba z tym samym ID');
 const bad=corpus().find(x=>x.id==='geo-lat999'),env2=app([bad]);let asked2=0;
 assert.equal((await env2.saver.save('geo-lat999',{...OLD,expectedOwner:A,confirmFirst:()=>{asked2++;return true;}})).status,'invalid');
 assert.equal(asked2,0);assert.equal(env2.fake.st.calls.length,0);
});
test('4d: integracja włącza akcję tylko dla sekcji urządzenia i przekazuje copyFor do adaptera',()=>{
 const s=read(DIR+'library-integration.js');
 assert.ok(s.includes("item.section !== 'device'"));
 assert.ok(s.includes("item.accountCopy === 'same' || item.accountCopy === 'copy'"));
 assert.ok(s.includes('copyFor: Integrity'));
});
