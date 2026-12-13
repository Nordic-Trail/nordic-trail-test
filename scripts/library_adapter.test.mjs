// Testy modułu danych biblioteki (etap 4a): staging-account-edit-preview-20261204/library-adapter.js
// Używają prawdziwego modelu tras (integration-model.js, routing-core.js). Bez sieci i bez Supabase.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const D=require('../staging-account-edit-preview-20261204/library-adapter.js');
const I=require('../staging-trips-integrated/integration-model.js');
const M=require('../staging-trips/route-model.js');
const R=require('../staging-trips/routing-core.js');
const PLANNER=fs.readFileSync('staging-account-edit-preview-20261204/planner.html','utf8');
const lib=D.createLibraryData({unpack:I.unpack,displaySegments:R.displaySegments});

const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';

// Trasa: start -> parking (samochód) -> punkt (pieszo). routedKeys: które odcinki są wyznaczone.
function makeItem(id,name,routed=['drive','walk']){
 let t=M.renameTrip(M.emptyTrip(),name);
 t=M.add(t,{lat:59.10,lon:17.50,name:'Start',kind:'start',mode:'none'});
 t=M.add(t,{lat:59.12,lon:17.56,name:'Parking',kind:'parking',mode:'drive'});
 t=M.add(t,{lat:59.13,lon:17.58,name:'Jezioro',kind:'stop',mode:'walk'});
 const routes={};
 for(const s of R.displaySegments(t,{})){
  if(!routed.includes(s.mode))continue;
  const mid={lat:(s.from.lat+s.to.lat)/2+0.004,lon:(s.from.lon+s.to.lon)/2};
  routes[s.key]={key:s.key,mode:s.mode,status:'routed',legalAccess:'unverified',points:[s.from,mid,s.to],km:s.mode==='drive'?5.25:1.5};
 }
 return {id,name,createdAt:'2026-12-01T10:00:00.000Z',updatedAt:'2026-12-01T10:00:00.000Z',data:I.pack(t,routes),manualGaps:[]};
}
// Pamięć przeglądarki, która rejestruje każdą próbę zapisu.
function storage(entries={}){
 const map=new Map(Object.entries(entries)),writes=[];
 return {writes,getItem:k=>map.has(k)?map.get(k):null,setItem:(k,v)=>{writes.push(['set',k]);map.set(k,v);},removeItem:k=>{writes.push(['remove',k]);map.delete(k);},clear:()=>writes.push(['clear'])};
}
const archive=items=>JSON.stringify({version:1,activeId:null,items});
// Sesja jak w aplikacji: { owner, generation }; generacja rośnie przy każdej zmianie konta.
const session=(owner,generation=1)=>()=>({owner,generation});
const fakeLibrary=(items,onList)=>({list:async owner=>{onList?.(owner);return JSON.parse(JSON.stringify(items));}});

test('klucze archiwum lokalnego są te same i w tej samej kolejności co readArchive() w planerze',()=>{
 const constants=Object.fromEntries([...PLANNER.matchAll(/const ([A-Z_]+_KEY)='([^']+)'/g)].map(m=>[m[1],m[2]]));
 const body=PLANNER.match(/function readArchive\(\)\{\n const raw=([^;]+);/)[1];
 const order=[...body.matchAll(/localStorage\.getItem\(([A-Z_]+)\)/g)].map(m=>constants[m[1]]);
 assert.equal(order.length,8);
 assert.deepEqual([...D.ARCHIVE_KEYS],order);
 assert.match(PLANNER,/d\.items\.length>30\)throw Error\('Uszkodzone archiwum tras\.'\)/);
});

test('odczyt archiwum: pusty, starszy klucz, priorytet nowego klucza, uszkodzenia',()=>{
 assert.deepEqual(D.readLocalArchive(storage()).items,[]);
 const old=storage({[D.ARCHIVE_KEYS[5]]:archive([makeItem('t-old','Stara trasa')])});
 assert.equal(D.readLocalArchive(old).items[0].name,'Stara trasa','starszy klucz jest odczytywany');
 const both=storage({[D.ARCHIVE_KEYS[0]]:archive([makeItem('t-new','Nowa')]),[D.ARCHIVE_KEYS[3]]:archive([makeItem('t-old','Stara')])});
 assert.equal(D.readLocalArchive(both).items[0].name,'Nowa','nowy klucz ma pierwszeństwo jak w planerze');
 for(const bad of ['{nie json',JSON.stringify({version:2,items:[]}),JSON.stringify({version:1}),archive(Array.from({length:31},(_,i)=>makeItem('t'+i,'T'+i)))])
  assert.throws(()=>D.readLocalArchive(storage({[D.ARCHIVE_KEYS[0]]:bad})),e=>e.code==='LOCAL_ARCHIVE_CORRUPTED');
});

test('moduł niczego nie zapisuje ani nie usuwa w pamięci przeglądarki',async()=>{
 const s=storage({[D.ARCHIVE_KEYS[0]]:archive([makeItem('t-1','Lokalna')])});
 const before=s.getItem(D.ARCHIVE_KEYS[0]);
 await lib.load({library:fakeLibrary([makeItem('t-1','Lokalna')]),session:session(A),storage:s});
 lib.deviceRoutes(s);
 assert.deepEqual(s.writes,[]);
 assert.equal(s.getItem(D.ARCHIVE_KEYS[0]),before);
});

test('pełna wyznaczona trasa: dystans z sumy odcinków i miniatura z prawdziwej geometrii',()=>{
 const out=lib.toPanelItem(makeItem('t-1','Pełna'),'device');
 assert.equal(out.distanceKm,6.8);
 assert.ok(Array.isArray(out.path)&&out.path.length>=2&&out.path.length<=64);
 for(const [x,y] of out.path){assert.ok(x>=0&&x<=64&&y>=0&&y<=64);}
 assert.equal(out.path.length,5,'2 odcinki po 3 punkty, wspólny punkt styku liczony raz, bez dodatkowych punktów');
});

test('brakujący odcinek: bez dystansu i bez miniatury (bez sztucznego łączenia)',()=>{
 for(const routed of [['drive'],['walk'],[]]){
  const out=lib.toPanelItem(makeItem('t-p','Częściowa',routed),'device');
  assert.equal(out.distanceKm,undefined,String(routed));
  assert.equal(out.path,undefined,String(routed));
  assert.equal(out.name,'Częściowa');
 }
});

test('uszkodzony zapis jest pokazany (nie ukryty), bez wymyślonych danych',()=>{
 const item={...makeItem('t-b','Uszkodzona'),data:{version:2,trip:{nie:'poprawne'}}};
 const out=lib.toPanelItem(item,'device');
 assert.equal(out.broken,true);
 assert.equal(out.distanceKm,undefined);
 assert.equal(out.path,undefined);
 const s=storage({[D.ARCHIVE_KEYS[0]]:archive([item])});
 assert.equal(lib.deviceRoutes(s).items.length,1);
});

test('bez zalogowania: tylko sekcja „Na tym urządzeniu”, trasy bez właściciela',async()=>{
 let called=0;
 const s=storage({[D.ARCHIVE_KEYS[0]]:archive([makeItem('t-1','Lokalna')])});
 const res=await lib.load({library:fakeLibrary([],()=>called++),session:session(null),storage:s});
 assert.equal(called,0);
 assert.deepEqual(res.account,[]);
 assert.equal(res.device.length,1);
 const it=res.device[0];
 assert.equal(it.source,'device');assert.equal(it.where,'device');
 assert.equal('owner' in it,false);assert.equal('user_id' in it,false);assert.equal(it.accountCopy,undefined);
});

test('po zalogowaniu: dwie osobne sekcje, bez scalania i bez przypisywania właściciela trasom lokalnym',async()=>{
 const same=makeItem('t-same','Ta sama'),changed=makeItem('t-diff','Lokalna wersja'),onlyLocal=makeItem('t-local','Tylko lokalna');
 const remoteChanged={...changed,name:'Wersja z konta'};
 const s=storage({[D.ARCHIVE_KEYS[0]]:archive([same,changed,onlyLocal])});
 const res=await lib.load({library:fakeLibrary([same,remoteChanged,makeItem('t-cloud','Tylko na koncie')]),session:session(A),storage:s});
 assert.equal(res.owner,A);
 assert.deepEqual(res.account.map(x=>x.id),['account:t-same','account:t-diff','account:t-cloud']);
 assert.deepEqual(res.device.map(x=>x.id),['device:t-same','device:t-diff','device:t-local']);
 assert.deepEqual(res.device.map(x=>x.accountCopy),['same','different','none']);
 assert.deepEqual(res.account.find(x=>x.routeId==='t-diff').name,'Wersja z konta','wersja z konta nie jest nadpisana');
 assert.deepEqual(res.device.find(x=>x.routeId==='t-diff').name,'Lokalna wersja','wersja lokalna nie jest nadpisana');
 for(const it of res.device){assert.equal('owner' in it,false);assert.equal(it.source,'device');}
 const ids=[...res.account,...res.device].map(x=>x.id);
 assert.equal(new Set(ids).size,ids.length,'unikalne ID w panelu');
});

test('zmiana konta przed lub w trakcie pobierania: wynik odrzucony',async()=>{
 const s=storage();
 let called=0;
 let current={owner:A,generation:1};
 await assert.rejects(lib.load({library:fakeLibrary([makeItem('t-1','Konta A')],()=>{current={owner:B,generation:2};}),session:()=>current,storage:s}),e=>e.code==='ACCOUNT_CHANGED');
 await assert.rejects(lib.load({library:fakeLibrary([],()=>called++),session:()=>null,storage:s}),e=>e.code==='SESSION_UNAVAILABLE');
 assert.equal(called,0);
});

test('błędy adaptera konta są przekazywane, nie zamieniane na pustą listę',async()=>{
 const s=storage();
 const err=Object.assign(new Error('offline'),{code:'NETWORK'});
 await assert.rejects(lib.load({library:{list:async()=>{throw err;}},session:session(A),storage:s}),e=>e===err);
 await assert.rejects(lib.load({library:{list:async()=>null},session:session(A),storage:s}),e=>e.code==='INVALID_RESPONSE');
 await assert.rejects(lib.load({library:{list:async()=>[null]},session:session(A),storage:s}),e=>e.code==='INVALID_RESPONSE');
});

test('elementy spełniają kontrakt panelu B4.3 (id i name jako tekst)',async()=>{
 const s=storage({[D.ARCHIVE_KEYS[0]]:archive([makeItem('t-1','Lokalna')])});
 const res=await lib.load({library:fakeLibrary([makeItem('t-2','Konto')]),session:session(A),storage:s});
 for(const it of [...res.account,...res.device]){
  assert.ok(typeof it.id==='string'&&it.id.length>0);
  assert.equal(typeof it.name,'string');
  if('distanceKm' in it)assert.ok(Number.isFinite(it.distanceKm));
 }
});

test('miniatura: zachowane proporcje, punkt zdegenerowany bez miniatury',()=>{
 const p=D.thumbnail([{lat:59,lon:17},{lat:59,lon:17.2}]);
 assert.equal(p.length,2);
 assert.equal(p[0][1],p[1][1],'linia pozioma zostaje pozioma');
 assert.equal(D.thumbnail([{lat:59,lon:17},{lat:59,lon:17}]),undefined);
 const many=Array.from({length:500},(_,i)=>({lat:59+Math.sin(i/20)*0.01,lon:17+i*0.0002}));
 assert.ok(D.thumbnail(many).length<=64);
});

// ---- v2: testy regresyjne czterech problemów z kontroli 4a ----

test('v2/1: bardzo duża geometria (150 000 punktów) bez RangeError, miniatura uproszczona',()=>{
 const many=Array.from({length:150000},(_,i)=>({lat:59+Math.sin(i/2000)*0.05,lon:17+i*0.000002}));
 let path;
 assert.doesNotThrow(()=>{path=D.thumbnail(many);});
 assert.ok(path.length>=2&&path.length<=64);
 for(const [x,y] of path)assert.ok(x>=0&&x<=64&&y>=0&&y<=64);
 assert.equal(path[0][0],6,'pierwszy punkt na lewej krawędzi (zachowany)');
 assert.equal(path[path.length-1][0],58,'ostatni punkt na prawej krawędzi (zachowany)');
});

// Trasa z dwoma odcinkami, gdzie początek drugiego odcinka jest przesunięty o shiftM metrów od końca pierwszego.
function itemWithJoinGap(shiftM){
 let t=M.renameTrip(M.emptyTrip(),'Przerwa '+shiftM);
 t=M.add(t,{lat:59.10,lon:17.50,name:'Start',kind:'start',mode:'none'});
 t=M.add(t,{lat:59.12,lon:17.56,name:'Parking',kind:'parking',mode:'drive'});
 t=M.add(t,{lat:59.13,lon:17.58,name:'Jezioro',kind:'stop',mode:'walk'});
 const routes={},dLat=shiftM/111320;
 for(const s of R.displaySegments(t,{})){
  const from=s.mode==='walk'?{lat:s.from.lat+dLat,lon:s.from.lon}:s.from;
  routes[s.key]={key:s.key,mode:s.mode,status:'routed',legalAccess:'unverified',points:[from,{lat:(from.lat+s.to.lat)/2,lon:(from.lon+s.to.lon)/2+0.003},s.to],km:2};
 }
 return {id:'t-gap-'+shiftM,name:'Przerwa '+shiftM,data:I.pack(t,routes),manualGaps:[]};
}

test('v2/2: przerwa między odcinkami (model dopuszcza do 1 km) nie jest łączona w miniaturze',()=>{
 for(const shift of [500,900]){
  const item=itemWithJoinGap(shift);
  assert.equal(Object.keys(item.data.routes).length,2,'model tras przyjął oba odcinki');
  const out=lib.toPanelItem(item,'device');
  assert.equal(out.path,undefined,'brak sztucznego połączenia przy '+shift+' m');
  assert.equal(out.distanceKm,4,'dystans z rzeczywistych odcinków zostaje');
 }
 const near=lib.toPanelItem(itemWithJoinGap(10),'device');
 assert.ok(Array.isArray(near.path),'ciągła geometria (10 m) ma miniaturę');
 const joined=lib.toPanelItem(makeItem('t-1','Pełna'),'device');
 assert.equal(joined.path.length,5,'wspólny punkt styku odcinków tylko raz');
});

test('v2/3: nieprawidłowe wpisy lokalne są zliczane (nie ukrywane po cichu), archiwum bez zmian',async()=>{
 const items=[makeItem('t-ok','Dobra'),{id:'',name:'Bez ID'},{id:'t-x',name:''},null,'tekst',{id:'t-y'}];
 const s=storage({[D.ARCHIVE_KEYS[0]]:archive(items)});
 const before=s.getItem(D.ARCHIVE_KEYS[0]);
 const dev=lib.deviceRoutes(s);
 assert.equal(dev.items.length,1);
 assert.equal(dev.invalid,5);
 const res=await lib.load({library:null,session:session(null),storage:s});
 assert.equal(res.deviceInvalid,5);
 assert.deepEqual(res.device.map(x=>x.name),['Dobra']);
 assert.equal(s.getItem(D.ARCHIVE_KEYS[0]),before);
 assert.deepEqual(s.writes,[]);
 const clean=await lib.load({library:null,session:session(null),storage:storage({[D.ARCHIVE_KEYS[0]]:archive([makeItem('t-ok','Dobra')])})});
 assert.equal(clean.deviceInvalid,0);
});

test('v2/4: przełączenie konta A → B → A w trakcie pobierania odrzuca spóźnioną odpowiedź',async()=>{
 let current={owner:A,generation:1};
 const s=storage();
 const library={list:async owner=>{
  current={owner:B,generation:2};   // wylogowanie A, logowanie B
  current={owner:A,generation:3};   // ponowne logowanie A
  return [makeItem('t-1','Odpowiedź z poprzedniej sesji '+owner.slice(0,1))];
 }};
 await assert.rejects(lib.load({library,session:()=>current,storage:s}),e=>e.code==='ACCOUNT_CHANGED');
 const ok=await lib.load({library:fakeLibrary([makeItem('t-1','Aktualna')]),session:()=>current,storage:s});
 assert.equal(ok.generation,3);
 assert.deepEqual(ok.account.map(x=>x.name),['Aktualna']);
 for(const bad of [()=>({owner:A}),()=>({owner:A,generation:'1'}),()=>undefined])
  await assert.rejects(lib.load({library:fakeLibrary([]),session:bad,storage:s}),e=>e.code==='SESSION_UNAVAILABLE');
});
