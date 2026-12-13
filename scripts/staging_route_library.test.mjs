// Testy adaptera tras konta (private-route-library.js) na makiecie klienta Supabase.
// Nie łączą się z bazą i nie zmieniają kodu aplikacji.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const createRouteLibrary=require('../staging-account-edit-preview-20261204/private-route-library.js');

const A='11111111-1111-4111-8111-111111111111';
const B='22222222-2222-4222-8222-222222222222';
const REV1='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REV2='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function route(id='r1',name='Trasa testowa'){
 return {id,name,data:{version:2,trip:{waypoints:[[59.1,17.5],[59.2,17.6]]},routes:{}},manualGaps:[]};
}

// Makieta: każde zapytanie zapisuje operacje, a odpowiedź daje funkcja respond(query).
function fakeDb({user=A,userError=null,respond=()=>({data:null,error:null}),onQuery}={}){
 const queries=[];
 const db={
  auth:{getUser:async()=>userError?{data:{user:null},error:userError}:{data:{user:user?{id:user}:null},error:null}},
  from(table){
   const q={table,ops:[]};
   queries.push(q);
   const b={};
   for(const m of ['select','eq','order','range','maybeSingle','insert','update','delete'])
    b[m]=(...args)=>{q.ops.push([m,...args]);return b;};
   b.then=(ok,fail)=>Promise.resolve().then(()=>{onQuery?.(q);return respond(q);}).then(ok,fail);
   return b;
  }
 };
 return {db,queries};
}
const op=(q,name)=>q.ops.filter(o=>o[0]===name);
const eqs=q=>Object.fromEntries(op(q,'eq').map(o=>[o[1],o[2]]));
const code=c=>err=>{assert.equal(err.code,c);return true;};

test('brak zalogowanego lub inny użytkownik: odmowa bez zapytania do bazy',async()=>{
 const {db,queries}=fakeDb();
 await assert.rejects(createRouteLibrary(()=>({db,userId:null})).list(A),code('ACCOUNT_CHANGED'));
 await assert.rejects(createRouteLibrary(()=>({db,userId:B})).list(A),code('ACCOUNT_CHANGED'));
 await assert.rejects(createRouteLibrary(()=>null).list(A),code('ACCOUNT_CHANGED'));
 assert.equal(queries.length,0);
});

test('serwer auth zwraca inne konto niż oczekiwane: odmowa',async()=>{
 const {db,queries}=fakeDb({user:B});
 await assert.rejects(createRouteLibrary(()=>({db,userId:A})).list(A),code('ACCOUNT_CHANGED'));
 assert.equal(queries.length,0);
});

test('błąd auth jest przekazywany dalej',async()=>{
 const err=new Error('auth down');
 const {db}=fakeDb({userError:err});
 await assert.rejects(createRouteLibrary(()=>({db,userId:A})).list(A),e=>e===err);
});

test('zmiana konta w trakcie zapytania: wynik odrzucony',async()=>{
 let ctx;
 const {db}=fakeDb({respond:()=>({data:[{route_id:'r1',item:route()}],error:null}),onQuery:()=>{ctx={db,userId:B};}});
 ctx={db,userId:A};
 await assert.rejects(createRouteLibrary(()=>ctx).list(A),code('ACCOUNT_CHANGED'));
});

test('podmiana klienta bazy przy tym samym ID: wynik odrzucony',async()=>{
 const other=fakeDb().db;
 let ctx;
 const {db}=fakeDb({respond:()=>({data:[],error:null}),onQuery:()=>{ctx={db:other,userId:A};}});
 ctx={db,userId:A};
 await assert.rejects(createRouteLibrary(()=>ctx).list(A),code('ACCOUNT_CHANGED'));
});

test('list filtruje po właścicielu i stronicuje po 100',async()=>{
 const rows=Array.from({length:150},(_,i)=>{const id='r'+String(i).padStart(3,'0');return {route_id:id,item:route(id)};});
 const {db,queries}=fakeDb({respond:q=>{const [,from,to]=op(q,'range')[0];return {data:rows.slice(from,to+1),error:null};}});
 const out=await createRouteLibrary(()=>({db,userId:A})).list(A);
 assert.equal(out.length,150);
 assert.equal(queries.length,2);
 for(const q of queries){assert.equal(q.table,'saved_routes');assert.equal(eqs(q).user_id,A);}
 assert.deepEqual(op(queries[1],'range')[0].slice(1),[100,199]);
});

test('list powyżej 1000 tras: jawny błąd zamiast obcięcia',async()=>{
 const {db}=fakeDb({respond:q=>{const [,from]=op(q,'range')[0];return {data:Array.from({length:100},(_,i)=>{const id='r'+(from+i);return {route_id:id,item:route(id)};}),error:null};}});
 await assert.rejects(createRouteLibrary(()=>({db,userId:A})).list(A),code('LIBRARY_LIMIT'));
});

test('list odrzuca uszkodzone dane z serwera',async()=>{
 const lib=data=>{const {db}=fakeDb({respond:()=>({data,error:null})});return createRouteLibrary(()=>({db,userId:A}));};
 await assert.rejects(lib([{route_id:'r1',item:{id:'r1'}}]).list(A),code('INVALID_ROUTE'));
 await assert.rejects(lib([{route_id:'inne',item:route('r1')}]).list(A),code('INVALID_RESPONSE'));
 await assert.rejects(lib(null).list(A),code('INVALID_RESPONSE'));
});

test('save odrzuca niepoprawną trasę przed zapytaniem',async()=>{
 const {db,queries}=fakeDb();
 const lib=createRouteLibrary(()=>({db,userId:A}));
 for(const bad of [null,{...route(),id:''},{...route(),name:'  '},{...route(),name:'x'.repeat(101)},{...route(),id:'x'.repeat(101)},
  {...route(),data:{...route().data,version:1}},{...route(),manualGaps:null},{...route(),data:{...route().data,routes:[]}}])
  await assert.rejects(lib.save(A,bad),code('INVALID_ROUTE'));
 assert.equal(queries.length,0);
});

test('save zapisuje z ID właściciela i kopią danych',async()=>{
 const {db,queries}=fakeDb();
 const src=route();
 assert.deepEqual(await createRouteLibrary(()=>({db,userId:A})).save(A,src),{status:'saved',id:'r1'});
 const [,row]=op(queries[0],'insert')[0];
 assert.equal(row.user_id,A);assert.equal(row.route_id,'r1');
 assert.notEqual(row.item,src);assert.deepEqual(row.item,src);
});

test('save: ten sam ID i identyczna treść to już zapisane (idempotencja)',async()=>{
 const same={manualGaps:[],data:{routes:{},trip:{waypoints:[[59.1,17.5],[59.2,17.6]]},version:2},name:'Trasa testowa',id:'r1'};
 const {db}=fakeDb({respond:q=>op(q,'insert').length?{error:{code:'23505'}}:{data:{item:same},error:null}});
 assert.deepEqual(await createRouteLibrary(()=>({db,userId:A})).save(A,route()),{status:'already_saved',id:'r1'});
});

test('save: ten sam ID i inna treść to konflikt, bez nadpisania',async()=>{
 const {db,queries}=fakeDb({respond:q=>op(q,'insert').length?{error:{code:'23505'}}:{data:{item:route('r1','Inna')},error:null}});
 await assert.rejects(createRouteLibrary(()=>({db,userId:A})).save(A,route()),code('ROUTE_ID_CONFLICT'));
 assert.equal(queries.some(q=>op(q,'update').length),false);
});

test('save: inny błąd bazy jest przekazywany',async()=>{
 const err={code:'42501',message:'denied'};
 const {db}=fakeDb({respond:()=>({error:err})});
 await assert.rejects(createRouteLibrary(()=>({db,userId:A})).save(A,route()),e=>e===err);
});

test('getVersioned: walidacja ID, brak trasy i poprawny odczyt',async()=>{
 const lib=respond=>{const {db}=fakeDb({respond});return createRouteLibrary(()=>({db,userId:A}));};
 await assert.rejects(lib().getVersioned(A,''),code('INVALID_ROUTE'));
 await assert.rejects(lib(()=>({data:null,error:null})).getVersioned(A,'r1'),code('ROUTE_NOT_FOUND'));
 await assert.rejects(lib(()=>({data:{route_id:'r1',item:route(),revision:'zly'},error:null})).getVersioned(A,'r1'),code('INVALID_RESPONSE'));
 const ok=await lib(()=>({data:{route_id:'r1',item:route(),revision:REV1},error:null})).getVersioned(A,'r1');
 assert.equal(ok.revision,REV1);assert.equal(ok.item.name,'Trasa testowa');
 assert.equal((await lib(()=>({data:{route_id:'r1',item:route(),revision:REV1},error:null})).get(A,'r1')).id,'r1');
});

test('update wymaga poprawnej revision i filtruje po właścicielu, ID i revision',async()=>{
 const {db,queries}=fakeDb({respond:()=>({data:{route_id:'r1',item:route('r1','Nowa'),revision:REV2},error:null})});
 const lib=createRouteLibrary(()=>({db,userId:A}));
 await assert.rejects(lib.update(A,route(),'zly'),code('INVALID_REVISION'));
 assert.equal(queries.length,0);
 const saved=await lib.update(A,route('r1','Nowa'),REV1);
 assert.equal(saved.revision,REV2);
 assert.deepEqual(eqs(queries[0]),{user_id:A,route_id:'r1',revision:REV1});
 assert.deepEqual(Object.keys(op(queries[0],'update')[0][1]),['item']);
});

test('update: zmieniona wersja na serwerze to konflikt, nie nadpisanie',async()=>{
 const {db}=fakeDb({respond:()=>({data:null,error:null})});
 await assert.rejects(createRouteLibrary(()=>({db,userId:A})).update(A,route(),REV1),code('ROUTE_VERSION_CONFLICT'));
});

test('update: podejrzana odpowiedź serwera jest odrzucana',async()=>{
 const lib=data=>{const {db}=fakeDb({respond:()=>({data,error:null})});return createRouteLibrary(()=>({db,userId:A}));};
 await assert.rejects(lib({route_id:'r1',item:route('r1','Nowa'),revision:REV1}).update(A,route('r1','Nowa'),REV1),code('INVALID_RESPONSE'));
 await assert.rejects(lib({route_id:'r1',item:route('r1','Inna'),revision:REV2}).update(A,route('r1','Nowa'),REV1),code('INVALID_RESPONSE'));
});

test('adapter jest zamrożony i nie udostępnia nieznanych metod',()=>{
 const lib=createRouteLibrary(()=>null);
 assert.ok(Object.isFrozen(lib));
 assert.deepEqual(Object.keys(lib).sort(),['get','getVersioned','list','remove','save','update']);
});

test('remove: walidacja ID i revision przed zapytaniem',async()=>{
 const {db,queries}=fakeDb();
 const lib=createRouteLibrary(()=>({db,userId:A}));
 for(const id of ['',null,'x'.repeat(101)])await assert.rejects(lib.remove(A,id,REV1),code('INVALID_ROUTE'));
 await assert.rejects(lib.remove(A,'r1','zly'),code('INVALID_REVISION'));
 assert.equal(queries.length,0);
});
test('remove: właściciel, ID i revision w jednej operacji, potwierdzony wynik',async()=>{
 const {db,queries}=fakeDb({respond:()=>({data:[{route_id:'r1'}],error:null})});
 const lib=createRouteLibrary(()=>({db,userId:A}));
 assert.deepEqual(await lib.remove(A,'r1',REV1),{status:'deleted',id:'r1'});
 assert.equal(queries.length,1);
 assert.equal(queries[0].table,'saved_routes');
 assert.deepEqual(queries[0].ops,[['delete'],['eq','user_id',A],['eq','route_id','r1'],['eq','revision',REV1],['select','route_id']]);
});
test('remove: brak rekordu to konflikt, bez ponawiania operacji',async()=>{
 const {db,queries}=fakeDb({respond:()=>({data:[],error:null})});
 await assert.rejects(createRouteLibrary(()=>({db,userId:A})).remove(A,'r1',REV1),code('ROUTE_VERSION_CONFLICT'));
 assert.equal(queries.length,1);
});
test('remove: zmiana konta przed i podczas zapytania',async()=>{
 let ctx;
 const {db,queries}=fakeDb({respond:()=>({data:[{route_id:'r1'}],error:null}),onQuery:()=>{ctx={db,userId:B};}});
 ctx={db,userId:B};
 const lib=createRouteLibrary(()=>ctx);
 await assert.rejects(lib.remove(A,'r1',REV1),code('ACCOUNT_CHANGED'));
 assert.equal(queries.length,0);
 ctx={db,userId:A};
 await assert.rejects(lib.remove(A,'r1',REV1),code('ACCOUNT_CHANGED'));
 assert.equal(queries.length,1);
});
test('remove: błędy i nieprawidłowe odpowiedzi nie oznaczają sukcesu',async()=>{
 const lib=response=>{const {db}=fakeDb({respond:()=>response});return createRouteLibrary(()=>({db,userId:A}));};
 for(const data of [null,[{route_id:'inne'}],[{route_id:'r1'},{route_id:'r1'}]])
  await assert.rejects(lib({data,error:null}).remove(A,'r1',REV1),code('INVALID_RESPONSE'));
 const err={code:'42501',message:'denied'};
 await assert.rejects(lib({data:null,error:err}).remove(A,'r1',REV1),e=>e===err);
});
