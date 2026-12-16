// Etap 5: „Usuń z konta” – testy Node bez sieci i bez Supabase.
// Prawdziwy adapter konta (private-route-library.js) związany z generacją sesji przez sessionLibrary() (etap 4e),
// na makiecie bazy z revision (DELETE i UPDATE warunkowe). Archiwum lokalne jest tylko czytane.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const RM=require('../staging-account-edit-preview-20261204/account-route-remove.js');
const S=require('../staging-account-edit-preview-20261204/account-route-save.js');
const T=require('../staging-account-edit-preview-20261204/route-integrity.js');
const createRouteLibrary=require('../staging-account-edit-preview-20261204/private-route-library.js');
const DIR='staging-account-edit-preview-20261204/';
const read=f=>fs.readFileSync(f,'utf8');

const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const REV1='00000000-0000-4000-8000-000000000001';
const clone=v=>JSON.parse(JSON.stringify(v));
const route=(id,name,extra={})=>Object.assign({id,name,createdAt:'2026-12-01T10:00:00.000Z',data:{version:2,trip:{waypoints:[]},routes:{}},manualGaps:[]},extra);

// Makieta bazy z revision. getUserHolds: kolejne wstrzymania getUser() (przed odczytem, przed DELETE).
// writeHold: DELETE wykonany w bazie, odpowiedź wstrzymana. loseDelete: DELETE wykonany, odpowiedź utracona.
function fakeDb(){
 const st={user:A,rows:new Map(),ops:[],getUserHolds:[],writeHold:null,loseDelete:0};
 const key=(o,id)=>o+'|'+id;
 st.put=(o,item,revision=REV1)=>st.rows.set(key(o,item.id),{item:clone(item),revision});
 st.row=(o,id)=>st.rows.get(key(o,id));
 const db={
  auth:{getUser:async()=>{st.ops.push('getUser');const h=st.getUserHolds.shift();if(h)await h();return {data:{user:st.user?{id:st.user}:null},error:null};}},
  from(){
   const q={op:'select',f:{}};
   const b={select:()=>b,order:()=>b,range:()=>b,maybeSingle:()=>b,eq:(k,v)=>{q.f[k]=v;return b;},
    delete:()=>{q.op='delete';return b;},then:(ok,fail)=>run(q).then(ok,fail)};
   return b;
  }
 };
 async function run(q){
  st.ops.push(q.op);
  const r=st.rows.get(key(q.f.user_id,q.f.route_id));
  if(q.op==='delete'){
   let res;
   if(!r||r.revision!==q.f.revision)res={data:[],error:null};
   else{st.rows.delete(key(q.f.user_id,q.f.route_id));res={data:[{route_id:q.f.route_id}],error:null};}
   if(st.writeHold){const h=st.writeHold;st.writeHold=null;await h();}
   if(st.loseDelete>0&&res.data.length){st.loseDelete--;return {data:null,error:{message:'network: odpowiedź utracona'}};}
   return res;
  }
  return {data:r?{route_id:q.f.route_id,item:clone(r.item),revision:r.revision}:null,error:null};
 }
 return {db,st};
}
function env(localItems=[],{confirm=()=>true}={}){
 const fake=fakeDb(),e={owner:A,generation:1,fake,confirms:[],archiveReads:0};
 e.archiveRaw=JSON.stringify({version:1,activeId:'keep',items:localItems});
 e.switch=o=>{e.owner=o;e.generation++;fake.st.user=o;};
 const o={createLibrary:getContext=>createRouteLibrary(getContext),context:()=>({db:fake.db,userId:e.owner}),session:()=>({owner:e.owner,generation:e.generation})};
 e.remover=RM.create({
  bind:owner=>{const lib=S.sessionLibrary(o,owner);return lib?{getVersioned:lib.getVersioned,remove:lib.remove}:null;},
  session:o.session,
  readArchive:()=>{e.archiveReads++;if(e.archiveRaw===null)throw Error('LOCAL_ARCHIVE_CORRUPTED');return JSON.parse(e.archiveRaw);},
  integrity:T,
  confirm:text=>{e.confirms.push(text);return confirm(text,e);}
 });
 return e;
}
const deletes=st=>st.ops.filter(x=>x==='delete').length;

test('5: usunięcie – świeży odczyt, potwierdzenie, jeden DELETE z revision z odczytu; archiwum lokalne bez zmian',async()=>{
 const item=route('acc-1','Kungsleden'),e=env([item]);e.fake.st.put(A,item,REV1);
 const raw=e.archiveRaw;
 const r=await e.remover.remove('acc-1');
 assert.equal(r.status,'deleted');assert.equal(r.message,'Usunięto trasę z konta.');
 assert.equal(e.fake.st.row(A,'acc-1'),undefined);assert.equal(deletes(e.fake.st),1);
 assert.equal(e.confirms.length,1);assert.equal(e.archiveRaw,raw,'archiwum lokalne bez zmian');
 assert.ok(!/localStorage|setItem|removeItem/.test(read(DIR+'account-route-remove.js')),'moduł nie zapisuje lokalnie');
});
test('5: „Anuluj” – zero DELETE; nazwa w pytaniu ze świeżego odczytu, nie z listy',async()=>{
 const e=env([],{confirm:()=>false});e.fake.st.put(A,route('acc-1','Nazwa na serwerze teraz'));
 const r=await e.remover.remove('acc-1');
 assert.equal(r.status,'cancelled');assert.equal(r.message,'Niczego nie usunięto.');
 assert.equal(deletes(e.fake.st),0);assert.ok(e.fake.st.row(A,'acc-1'));
 assert.match(e.confirms[0],/^Usunąć trasę „Nazwa na serwerze teraz” z konta\?/);
});
test('5: kopia lokalna – identyczna treść, kopia K2, inna wersja, brak, archiwum nieczytelne',async()=>{
 const item=route('acc-1','Kungsleden');
 // identyczna
 let e=env([item]);e.fake.st.put(A,item);await e.remover.remove('acc-1');
 assert.match(e.confirms[0],/Identyczna trasa jest zapisana w tej przeglądarce i pozostanie bez zmian\.$/);
 // to samo ID, inna wersja: ostrzeżenie o nieodwracalnym usunięciu
 const changed=clone(item);changed.name='Kungsleden (lokalnie zmieniona)';
 e=env([changed]);e.fake.st.put(A,item);await e.remover.remove('acc-1');
 assert.match(e.confirms[0],/W tej przeglądarce jest tylko inna wersja tej trasy\. Wersji z konta nie będzie można odzyskać\.$/);
 // brak
 e=env([]);e.fake.st.put(A,item);await e.remover.remove('acc-1');
 assert.match(e.confirms[0],/Nie potwierdzono kopii tej trasy w tej przeglądarce\. Usunięcia nie można cofnąć\.$/);
 // archiwum nieczytelne: brak potwierdzenia
 e=env([]);e.archiveRaw=null;e.fake.st.put(A,item);await e.remover.remove('acc-1');
 assert.match(e.confirms[0],/Usunięcia nie można cofnąć\.$/);
 // K2: na koncie kopia rekordu lokalnego (powtarzalne ID i identyczna treść)
 const local=route('t-loc','Tyresta'),copy=await T.copyFor(local);
 e=env([local]);e.fake.st.put(A,copy.item);await e.remover.remove(copy.id);
 assert.match(e.confirms[0],/Ta wersja jest zapisana w tej przeglądarce jako „Tyresta” i pozostanie bez zmian\.$/);
 // K2 zmieniona na koncie (to samo ID kopii, inna treść): kopia NIE jest potwierdzona
 const edited=clone(copy.item);edited.name='Tyresta (kopia) zmieniona';
 e=env([local]);e.fake.st.put(A,edited);await e.remover.remove(copy.id);
 assert.match(e.confirms[0],/Usunięcia nie można cofnąć\.$/);
});
test('5: identyczna geometria innej trasy lokalnej nie jest kopią (tylko ID i treść)',async()=>{
 const item=route('acc-1','Kungsleden'),twin=clone(item);twin.id='t-twin';
 const e=env([twin]);e.fake.st.put(A,item);await e.remover.remove('acc-1');
 assert.match(e.confirms[0],/Nie potwierdzono kopii/);
 // Kopia K2 bliźniaka ma inne ID niż trasa z konta.
 const tc=await T.copyFor(twin),ac=await T.copyFor(item);assert.notEqual(tc.id,ac.id);
});
test('5: konflikt revision (zmiana między odczytem a DELETE) – nic nie usunięte, komunikat obejmuje zmianę i wcześniejsze usunięcie',async()=>{
 const item=route('acc-1','Kungsleden');
 const e=env([],{confirm:(_,x)=>{x.fake.st.put(A,Object.assign(clone(item),{name:'Zmieniona gdzie indziej'}),'00000000-0000-4000-8000-000000000009');return true;}});
 e.fake.st.put(A,item);
 const r=await e.remover.remove('acc-1');
 assert.equal(r.status,'conflict');assert.equal(r.error,true);
 assert.equal(r.message,'Trasa na koncie zmieniła się albo została już usunięta (np. na innym urządzeniu). Ta operacja niczego nie usunęła.');
 assert.equal(e.fake.st.row(A,'acc-1').item.name,'Zmieniona gdzie indziej','wiersz bez zmian');
 // Usunięta w innym miejscu w trakcie pytania: ten sam komunikat.
 const e2=env([],{confirm:(_,x)=>{x.fake.st.rows.clear();return true;}});e2.fake.st.put(A,item);
 assert.equal((await e2.remover.remove('acc-1')).status,'conflict');
});
test('5: trasa już usunięta przed odczytem – komunikat, zero DELETE; utracona odpowiedź po udanym DELETE – ponowienie bezpieczne',async()=>{
 let e=env();
 let r=await e.remover.remove('acc-x');
 assert.equal(r.status,'missing');assert.equal(r.message,'Tej trasy nie ma już na koncie.');assert.equal(deletes(e.fake.st),0);assert.equal(e.confirms.length,0);
 e=env();e.fake.st.put(A,route('acc-1','K'));e.fake.st.loseDelete=1;
 r=await e.remover.remove('acc-1');
 assert.equal(r.status,'error');assert.equal(r.message,'Nie udało się potwierdzić usunięcia. Odśwież listę, aby sprawdzić stan.');
 r=await e.remover.remove('acc-1');
 assert.equal(r.status,'missing');assert.equal(deletes(e.fake.st),1,'bez drugiego DELETE');
});
test('5: zmiana sesji PRZED DELETE – A → B → A przy getUser() przed odczytem, przed DELETE i w trakcie pytania: zero DELETE, bez komunikatu',async()=>{
 const item=route('acc-1','K');
 // przed odczytem
 let e=env();e.fake.st.put(A,item);
 e.fake.st.getUserHolds.push(async()=>{e.switch(B);e.switch(A);});
 let r=await e.remover.remove('acc-1');
 assert.equal(r.status,'stale');assert.equal(r.silent,true);assert.equal(deletes(e.fake.st),0);assert.equal(e.confirms.length,0);
 // przed DELETE (drugie getUser)
 e=env();e.fake.st.put(A,item);
 e.fake.st.getUserHolds.push(null,async()=>{e.switch(B);e.switch(A);});
 r=await e.remover.remove('acc-1');
 assert.equal(r.status,'stale');assert.equal(deletes(e.fake.st),0);assert.ok(e.fake.st.row(A,'acc-1'));
 // w trakcie pytania
 e=env([],{confirm:(_,x)=>{x.switch(B);x.switch(A);return true;}});e.fake.st.put(A,item);
 r=await e.remover.remove('acc-1');
 assert.equal(r.status,'stale');assert.equal(deletes(e.fake.st),0);assert.ok(e.fake.st.row(A,'acc-1'));
});
test('5: zmiana sesji PO wysłaniu DELETE – usunięte na koncie z chwili kliknięcia, wynik odrzucony (bez komunikatu)',async()=>{
 const e=env();e.fake.st.put(A,route('acc-1','K'));e.fake.st.put(B,route('acc-1','K na B'));
 e.fake.st.writeHold=async()=>{e.switch(B);};
 const r=await e.remover.remove('acc-1');
 assert.equal(r.status,'stale');assert.equal(r.silent,true);
 assert.equal(e.fake.st.row(A,'acc-1'),undefined,'usunięte na koncie A');
 assert.ok(e.fake.st.row(B,'acc-1'),'konto B nietknięte');
});
test('5: inne konto przy bind() i brak konta – zero zapytań; podwójne kliknięcie – jeden DELETE',async()=>{
 const e=env();e.fake.st.put(A,route('acc-1','K'));
 e.switch(null);
 assert.equal((await e.remover.remove('acc-1')).status,'not_signed_in');
 assert.equal(e.fake.st.ops.length,0);
 e.switch(A);
 const [x,y]=await Promise.all([e.remover.remove('acc-1'),e.remover.remove('acc-1')]);
 assert.deepEqual([x.status,y.status].sort(),['busy','deleted']);assert.equal(deletes(e.fake.st),1);
});
test('5: pliki aplikacji – most bind() z remove, wersje modułów, akcja w podglądzie',()=>{
 const html=read(DIR+'index.html');
 assert.ok(html.includes('<script src="./account-route-remove.js?v=ui24-2"></script>'));
 assert.ok(html.includes('<script src="./library-integration.js?v=ui24-3"></script>'));
 assert.ok(html.includes('<script src="../library-b4.3/library-panel.js?v=ui24-3"></script>'));
 assert.ok(html.includes('library-panel.css?v=ui24-2'),'CSS kart UI24-2');
 assert.ok(html.includes('bind:owner=>window.NTSessionRouteLibrary.bind(owner)'));
 assert.ok(html.indexOf('account-route-remove.js')<html.indexOf('library-integration.js'));
 assert.ok(html.includes('window.NTPreviewRemoval'));
 assert.ok(!html.includes('removeRouteFromAccount:'));
 const rm=read(DIR+'account-route-remove.js');
 assert.ok(rm.includes('await library.remove(owner, routeId, saved.revision);'),'revision ze świeżego odczytu');
 assert.ok(!/\.update\(|\.save\(|upsert/.test(rm),'moduł tylko usuwa');
});

for(const scenario of ['cancel','changedBefore','changedDuring','logout','success']){
 test('UI24-2 preview '+scenario,async()=>{
  const item=route('acc-1','Kungsleden'),e=env([item]),raw=e.archiveRaw;
  e.fake.st.put(A,item,REV1);
  let asked=0;
  const r=await e.remover.remove(item.id,{
   revision:scenario==='changedBefore'?'old':REV1,valid:()=>true,
   ask:async text=>{
    asked++;assert.match(text,/Kungsleden/);
    if(scenario==='logout'){e.switch(B);e.switch(A);}
    if(scenario==='changedDuring')e.fake.st.put(A,item,'00000000-0000-4000-8000-000000000002');
    return scenario!=='cancel';
   }
  });
  assert.equal(asked,scenario==='changedBefore'?0:1);
  assert.equal(r.status,({cancel:'cancelled',changedBefore:'conflict',changedDuring:'conflict',logout:'stale',success:'deleted'})[scenario]);
  assert.equal(!!e.fake.st.row(A,item.id),scenario!=='success');
  assert.equal(e.archiveRaw,raw);
 });
}
