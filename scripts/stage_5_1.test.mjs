// Stage 5.1: focused offline regression tests; full browser and database tests remain separate.
import fs from 'node:fs';
import test from 'node:test';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const dir='staging-account-edit-preview-20261204/';
const planner=fs.readFileSync(dir+'planner.html','utf8');
const adapter=fs.readFileSync(dir+'library-adapter.js','utf8');
const integration=fs.readFileSync(dir+'library-integration.js','utf8');
const Data=require('../'+dir+'library-adapter.js');

const must=(v,message)=>{if(!v)throw Error(message);};
const extract=(name)=>{
 const start=planner.indexOf('function '+name+'('),end=planner.indexOf('\n}',start);
 must(start>=0&&end>start,'missing '+name);
 return planner.slice(start,end+2);
};
const lib=Data.createLibraryData({unpack:()=>({trip:{},routes:{}}),displaySegments:()=>[]});
const session=()=>({owner:'A',generation:1});
const account={list:async()=>[{id:'remote',name:'Trasa na koncie',data:{}}]};
test('5.1 D2: niedostępne i uszkodzone archiwum nie blokuje konta',async()=>{
 for(const storage of [null,{getItem(){throw Error('blocked');}},{getItem(){return '{broken';}}]){
  const r=await lib.load({library:account,session,storage});
  must(r.account.length===1&&r.device.length===0&&r.deviceError===true,'account hidden');
 }
});
test('5.1 D2: normalny odczyt i brak konta',async()=>{
 const r=await lib.load({library:account,session,storage:{getItem:()=>null}});
 must(r.account.length===1&&r.deviceError===false,'false warning');
 const signedOut=await lib.load({library:account,session:()=>({owner:null,generation:1}),storage:null});
 must(signedOut.account.length===0&&signedOut.deviceError===true,'signed out');
});
test('5.1 D2: zmiana sesji nadal odrzuca odpowiedź',async()=>{
 let gen=1,error;
 try{await lib.load({library:{list:async()=>{gen++;return[];}},session:()=>({owner:'A',generation:gen}),storage:null});}catch(e){error=e;}
 must(error&&error.code==='ACCOUNT_CHANGED','old session accepted');
});
test('5.1 D2: lista planera dostępna przy błędzie archiwum',()=>{
 const nodes={},calls=[];
 const el=id=>nodes[id]??(nodes[id]={open:false,replaceChildren(...args){this.children=args;},showModal(){this.open=true;},focus(){}});
 const run=new Function('el','document','readArchive','setTripsSection','refreshAccountRoutes','let busy=false;'+extract('showMyRoutes')+';return showMyRoutes;');
 run(el,{createElement:()=>({})},()=>{throw Error('blocked');},v=>calls.push(v),()=>calls.push('refresh'))('account');
 must(nodes['trips-dialog'].open&&nodes['nt-local-routes-count'].textContent==='?'&&calls.includes('refresh')&&calls.at(-1)==='account','account list blocked');
});
test('5.1 D2: otwarcie trasy z konta mimo błędu pamięci roboczej',()=>{
 const nodes={},toasts=[],calls=[];
 const el=id=>nodes[id]??(nodes[id]={close(){}});
 const source=extract('applyAccountRoute');
 const run=new Function('el','localStorage','showToast','calls',
 'let workingExpected="mine",workingPayload="mine",WORKING_KEY="draft",accountRouteOwner,accountEditing,accountRevision,accountOriginal,currentRouteId,editingRouteId,autoAttemptKey,trip,routes,showResults,closeBaseline,activeMode,pendingMode;'+
 'const setWorkingUnload=()=>{},clearAccountState=()=>{},resetHistory=()=>{},segments=()=>[],restoreManualGapDrafts=()=>{},planFingerprint=()=>"",closeEditor=()=>{},pick=()=>{},setSheet=()=>{},refresh=()=>calls.push("refresh"),fit=()=>{},updateEditButton=()=>{};'+
 source+';return ()=>{applyAccountRoute("A","remote",{revision:"r"},{item:{name:"Remote"},trip:{waypoints:[]},routes:{}},false);return accountRouteOwner;};');
 for(const storage of [{getItem(){throw Error('blocked');}},{getItem:()=>'mine',removeItem(){throw Error('blocked');}},{getItem:()=>'other',removeItem(){throw Error('must not delete');}}]){
  const owner=run(el,storage,(...x)=>toasts.push(x),calls)();
  must(owner==='A','account route not opened');
 }
 must(calls.length===3&&toasts[0][1]===true&&toasts[1][1]===true&&toasts[2][1]===false,'cleanup warning or another tab');
});
test('5.1 D1: konflikt nie przesądza usunięcia; brak trasy i powrót do zwykłego konfliktu',()=>{
 const nodes={};const el=id=>nodes[id]??(nodes[id]={open:false,showModal(){this.open=true;}});
 const show=new Function('el',extract('showAccountConflict')+';return showAccountConflict;')(el);
 show();must(nodes['account-conflict-title'].textContent.includes('usunięta')&&!nodes['account-conflict-reload'].disabled,'generic conflict');
 show(true);must(nodes['account-conflict-reload'].disabled&&nodes['account-conflict-reload'].hidden&&nodes['account-conflict-title'].textContent.includes('nie ma'),'missing route');
 show();must(!nodes['account-conflict-reload'].disabled&&!nodes['account-conflict-reload'].hidden,'reset missing state');
});
test('5.1 D4: granica 100 jednostek UTF-16 nie rozcina grafemów',()=>{
 const name=new Function(extract('truncateAccountRouteName')+'\n'+extract('accountCopyName')+';return accountCopyName;')();
 const prefix='a'.repeat(92);
 for(const emoji of ['😀','👨‍👩‍👧‍👦','🇸🇪','👍🏽','e\u0301'])must(name(prefix+emoji)===prefix+' (kopia)','split '+emoji);
 must(name('Szlak 😀')==='Szlak 😀 (kopia)','short name');
 must(name('a'.repeat(90)+'😀').length===100,'full emoji should fit');
});
test('5.1: składnia skryptów i połączenie obsługi błędów',()=>{
 for(const code of [adapter,integration])new Function(code);
 for(const m of planner.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))if(m[1].trim())new Function(m[1]);
 must(integration.includes('if (result.deviceError) notices.device'),'no device warning');
 must(planner.includes("if(e&&e.code==='ROUTE_NOT_FOUND')showAccountConflict(true);"),'no missing branch');
 must(planner.includes('const name=copy?accountCopyName(requested):requested;'),'helper unused');
});
