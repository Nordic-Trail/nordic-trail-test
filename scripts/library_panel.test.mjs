// Testy komponentu B4.3 (library-b4.3/library-panel.js) w Node.js, bez dodatkowych pakietów.
// Używają prostej makiety DOM. Nie zastępują testów w przeglądarce ani na telefonie.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const SRC=fs.readFileSync('library-b4.3/library-panel.js','utf8');
const CSS=fs.readFileSync('library-b4.3/library-panel.css','utf8');

class FakeNode{
 constructor(doc,tag){this.doc=doc;this.tagName=String(tag).toUpperCase();this.children=[];this.parent=null;this.attrs={};this.dataset={};this.listeners={};this.className='';this._text='';this.value='';this.offsetParent={};
  this.classList={add:c=>{this._cls.add(c);},remove:c=>{this._cls.delete(c);},contains:c=>this._cls.has(c)};this._cls=new Set();}
 setAttribute(k,v){this.attrs[k]=String(v);if(k==='value')this.value=String(v);}
 getAttribute(k){return k in this.attrs?this.attrs[k]:null;}
 removeAttribute(k){delete this.attrs[k];}
 get hidden(){return 'hidden' in this.attrs;}
 set hidden(v){if(v)this.attrs.hidden='';else delete this.attrs.hidden;}
 set tabIndex(v){this.attrs.tabindex=String(v);}
 get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
 set textContent(v){this._text=String(v);this.children=[];}
 addEventListener(t,f){(this.listeners[t]||=[]).push(f);}
 dispatch(t,e={}){for(const f of this.listeners[t]||[])f({target:this,preventDefault(){},...e});}
 append(...nodes){for(const n of nodes){const c=typeof n==='string'?Object.assign(new FakeNode(this.doc,'#text'),{_text:n}):n;c.parent=this;this.children.push(c);}}
 replaceChildren(...nodes){for(const c of this.children)c.parent=null;this.children=[];this.append(...nodes);}
 contains(n){for(;n;n=n.parent)if(n===this)return true;return false;}
 get isConnected(){return true;}
 all(){return this.children.flatMap(c=>[c,...c.all()]);}
 querySelectorAll(sel){
  const all=this.all().filter(n=>n.tagName!=='#TEXT');
  if(sel==='[data-lp-focus]')return all.filter(n=>n.dataset.lpFocus!==undefined);
  return all.filter(n=>(n.tagName==='BUTTON'||n.tagName==='INPUT')&&!('disabled' in n.attrs)&&n.attrs.tabindex!=='-1');
 }
 focus(){this.doc.activeElement=this;}
 setSelectionRange(){}
}
function setup(){
 const doc={activeElement:null,listeners:{},createElement:t=>new FakeNode(doc,t),createElementNS:(_,t)=>new FakeNode(doc,t),
  capture:{},
  addEventListener(t,f,c){(this.listeners[t]||=[]).push(f);this.capture[t]=c===true;},removeEventListener(t,f,c){if(c!==this.capture[t])return;this.listeners[t]=(this.listeners[t]||[]).filter(x=>x!==f);},
  key(key,target=doc.activeElement,shiftKey=false,extra={}){const e={key,target,shiftKey,stopped:false,prevented:false,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...extra};for(const f of [...(this.listeners.keydown||[])])f(e);return e;}};
 doc.body=new FakeNode(doc,'body');
 const ctx={document:doc,console:{error(){},log(){}},requestAnimationFrame:f=>f(),Promise,Error,Array,Object,String,Number};
 ctx.window=ctx;
 vm.runInNewContext(SRC,ctx);
 const mount=new FakeNode(doc,'div');
 return {doc,mount,LibraryPanel:ctx.LibraryPanel};
}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
const tick=()=>new Promise(r=>setImmediate(r));
const text=p=>p.root.textContent;
const byKey=(p,k)=>p.root.querySelectorAll('[data-lp-focus]').find(n=>n.dataset.lpFocus===k);
const tabsOf=p=>p.root.all().filter(n=>n.attrs.role==='tab').map(n=>n.textContent);
const R=(id,name,where='cloud')=>({id,name,distanceKm:12.5,where});

test('kod nie używa innerHTML ani eval',()=>{
 assert.doesNotMatch(SRC,/innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function/);
});

test('biblioteka zgodna z kolorystyką panelu głównego, nad kontrolkami Leaflet',()=>{
 for(const token of ['--lp-tint: 9, 24, 17;','--lp-alpha: .43;','--lp-blur: 2.5px;','--lp-fill: rgba(67, 91, 85, .30);',
  '--lp-card-line: rgba(195, 211, 200, .48);','border-radius: 24px;','saturate(90%)'])
  assert.ok(CSS.includes(token),token);
 assert.doesNotMatch(CSS,/\.lp\[data-map="light"\]\s*\{/,'jednakowe ustawienia obu tonów mapy');
 const z=Number(CSS.match(/\.lp \{[\s\S]*?z-index:\s*(\d+)/)[1]);
 assert.ok(z>1000,'z-index '+z);
});

test('bez loadera zakładka jest ukryta, bez fałszywego pustego stanu',async()=>{
 const {mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[]}});
 // 4b v2: przy jednej zakładce pasek zakładek jest ukryty (zakładka Trasy jest aktywna).
 assert.deepEqual(tabsOf(p),[]);
 assert.equal(p.state.tab,'routes');
 const q=new LibraryPanel({mount,loaders:{routes:async()=>[],points:async()=>[]}});
 assert.deepEqual(tabsOf(q),['Trasy','Punkty']);
 q.setTab('community');
 assert.equal(q.state.tab,'routes');
});

test('spóźniona odpowiedź po clear() (np. wylogowanie) nie pokazuje starych tras',async()=>{
 const {mount,LibraryPanel}=setup();
 const calls=[];
 const p=new LibraryPanel({mount,loaders:{routes:()=>{const d=deferred();calls.push(d);return d.promise;}}});
 const opening=p.open();
 p.clear();
 calls[0].resolve([R('a','Trasa poprzedniego konta')]);
 await opening;await tick();
 assert.doesNotMatch(text(p),/poprzedniego konta/);
 const refreshing=p.refresh();
 calls[1].resolve([R('b','Trasa nowego konta')]);
 await refreshing;
 assert.match(text(p),/nowego konta/);
});

test('starsze zapytanie kończące się później nie nadpisuje nowszego',async()=>{
 const {mount,LibraryPanel}=setup();
 const calls=[];
 const p=new LibraryPanel({mount,loaders:{routes:()=>{const d=deferred();calls.push(d);return d.promise;}}});
 p.open();
 p.refresh();
 calls[1].resolve([R('n','Nowe dane')]);await tick();
 calls[0].resolve([R('s','Stare dane')]);await tick();
 assert.match(text(p),/Nowe dane/);
 assert.doesNotMatch(text(p),/Stare dane/);
});

test('clear() na zamkniętym panelu czyści dane bez pobierania',async()=>{
 const {mount,LibraryPanel}=setup();
 let n=0;
 const p=new LibraryPanel({mount,loaders:{routes:async()=>{n++;return [R('a','Moja trasa')];}}});
 await p.open();
 p.close();
 await p.clear();
 assert.equal(n,1);
 assert.equal(Object.keys(p.state.data).length,0);
 assert.doesNotMatch(text(p),/Moja trasa/);
});

test('błąd jest osobny dla zakładki i nie udaje pustej listy',async()=>{
 const {mount,LibraryPanel}=setup();
 let fail=true;
 const p=new LibraryPanel({mount,loaders:{routes:async()=>{if(fail)throw new Error('offline');return [R('a','Odzyskana')];},points:async()=>[{id:'p',name:'Punkt A'}]}});
 await p.open();
 assert.match(text(p),/Coś poszło nie tak/);
 assert.doesNotMatch(text(p),/Zaplanuj pierwszą trasę/);
 assert.equal(p.state.data.routes,undefined);
 p.setTab('points');await tick();
 assert.doesNotMatch(text(p),/Coś poszło nie tak/);
 assert.match(text(p),/Punkt A/);
 p.setTab('routes');await tick();
 assert.match(text(p),/Coś poszło nie tak/);
 fail=false;
 byKey(p,'retry').dispatch('click');await tick();
 assert.match(text(p),/Odzyskana/);
});

test('loader zwracający nie-tablicę to błąd, nie pusta lista',async()=>{
 const {mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,loaders:{routes:async()=>({oops:true})}});
 await p.open();
 assert.match(text(p),/Coś poszło nie tak/);
});

test('fokus zostaje na klikniętym filtrze po przerysowaniu',async()=>{
 const {doc,mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[R('a','A'),R('b','B','device')]}});
 await p.open();
 const chip=byKey(p,'chip-cloud');
 chip.focus();chip.dispatch('click');
 assert.equal(doc.activeElement.dataset.lpFocus,'chip-cloud');
 assert.notEqual(doc.activeElement,chip);
});

test('strzałki przełączają zakładki, fokus idzie za zakładką',async()=>{
 const {doc,mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[],points:async()=>[]}});
 await p.open();
 byKey(p,'tab-routes').focus();
 doc.key('ArrowRight');
 assert.equal(p.state.tab,'points');
 doc.key('ArrowRight');
 assert.equal(p.state.tab,'routes');
 assert.equal(byKey(p,'tab-routes').attrs.tabindex,'0');
 assert.equal(byKey(p,'tab-points').attrs.tabindex,'-1');
});

test('Escape zamyka panel i oddaje fokus',async()=>{
 const {doc,mount,LibraryPanel}=setup();
 const opener=doc.createElement('button');opener.focus();
 let closed=0;
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[]},onClose:()=>closed++});
 await p.open();
 doc.key('Escape');
 assert.ok(p.root.hidden);
 assert.equal(closed,1);
 assert.equal(doc.activeElement,opener);
});

test('karta: nazwa jako tekst, brak wymyślonych parametrów',async()=>{
 const {mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[{id:'x',name:'<b onclick=alert(1)>Trasa</b>',distanceKm:'12',ascentM:NaN,days:0,where:'cloud'}]}});
 await p.open();
 const card=p.root.all().find(n=>n.className==='lp__card');
 assert.ok(card.textContent.includes('<b onclick=alert(1)>Trasa</b>'));
 const meta=card.all().find(n=>n.className==='lp__meta');
 assert.equal(meta.textContent,'');
});

// ---- v2: testy regresyjne czterech problemów z kontroli w Chromium ----

test('v2/1: clear() nie uruchamia loadera; dane wracają tylko po refresh()',async()=>{
 const {mount,LibraryPanel}=setup();
 let n=0;
 const p=new LibraryPanel({mount,loaders:{routes:async()=>{n++;return [R('a','Trasa konta A')];},points:async()=>[]}});
 await p.open();
 assert.equal(n,1);
 p.clear();await tick();
 assert.equal(n,1,'clear() nie może wywołać loadera');
 assert.doesNotMatch(text(p),/Trasa konta A/);
 assert.doesNotMatch(text(p),/Zaplanuj pierwszą trasę|Coś poszło nie tak/,'bez fałszywego pustego stanu i błędu');
 p.close();await p.open();p.setTab('points');p.setTab('routes');await tick();
 assert.equal(n,1,'open() i zmiana zakładki po clear() też nic nie pobierają');
 await p.refresh();
 assert.equal(n,2);
 assert.match(text(p),/Trasa konta A/);
});

test('v2/2: strzałki, Home i End przenoszą fokus na nową zakładkę',async()=>{
 const {doc,mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[],points:async()=>[],community:async()=>[]}});
 await p.open();
 byKey(p,'tab-routes').focus();
 const check=id=>{
  assert.equal(p.state.tab,id);
  assert.equal(doc.activeElement.dataset.lpFocus,'tab-'+id);
  for(const t of ['routes','points','community']){
   assert.equal(byKey(p,'tab-'+t).attrs['aria-selected'],String(t===id));
   assert.equal(byKey(p,'tab-'+t).attrs.tabindex,t===id?'0':'-1');
  }
 };
 doc.key('ArrowRight');check('points');
 doc.key('ArrowRight');check('community');
 doc.key('ArrowRight');check('routes');
 doc.key('ArrowLeft');check('community');
 doc.key('Home');check('routes');
 doc.key('End');check('community');
 const q=new LibraryPanel({mount,loaders:{routes:async()=>[],points:async()=>[]}});
 await q.open();byKey(q,'tab-routes').focus();doc.key('ArrowRight');
 assert.equal(q.state.tab,'points','tylko dostępne zakładki');
 doc.key('ArrowRight');
 assert.equal(q.state.tab,'routes','tylko dostępne zakładki (bez Społeczności)');
 const one=new LibraryPanel({mount,loaders:{routes:async()=>[]}});
 await one.open();doc.key('ArrowRight',one.root);
 assert.equal(one.state.tab,'routes','jedna zakładka: strzałki nic nie zmieniają');
});

test('v2/3: fokus karty trasy wraca po stabilnym ID po odświeżeniu listy',async()=>{
 const {doc,mount,LibraryPanel}=setup();
 let data=[R('a','A'),R('b','B'),R('c','C')];
 const calls=[];
 const p=new LibraryPanel({mount,loaders:{routes:()=>{const d=deferred();calls.push(d);return d.promise;}}});
 const opening=p.open();calls[0].resolve(data);await opening;
 byKey(p,'open-b').focus();
 const refreshing=p.refresh();
 assert.ok(p.root.contains(doc.activeElement),'podczas ładowania fokus zostaje w panelu');
 calls[1].resolve([R('x','X'),R('a','A'),R('b','B')]);await refreshing;
 assert.equal(doc.activeElement.dataset.lpFocus,'open-b','ta sama trasa po ID, mimo zmiany kolejności');
});

test('v2/3: gdy trasa zniknęła, fokus trafia na element zastępczy w panelu',async()=>{
 const {doc,mount,LibraryPanel}=setup();
 const calls=[];
 // Dwie zakładki: widoczny pasek zakładek (zamiennik fokusu). Wariant z jedną zakładką: test 4b v2 poniżej.
 const p=new LibraryPanel({mount,loaders:{routes:()=>{const d=deferred();calls.push(d);return d.promise;},points:async()=>[]}});
 const opening=p.open();calls[0].resolve([R('a','A'),R('b','B'),R('c','C')]);await opening;
 byKey(p,'open-b').focus();
 let r=p.refresh();calls[1].resolve([R('a','A'),R('c','C')]);await r;
 assert.equal(doc.activeElement.dataset.lpFocus,'open-c','sąsiednia karta');
 r=p.refresh();calls[2].resolve([]);await r;
 assert.ok(p.root.contains(doc.activeElement),'fokus w panelu, nie na body');
 assert.notEqual(doc.activeElement,doc.body);
 assert.equal(doc.activeElement.dataset.lpFocus,'tab-routes');
});

test('v2/4: null, undefined i nie-tablica to błąd danych, [] to brak tras',async()=>{
 for(const bad of [null,undefined,{},'trasy',42]){
  const {mount,LibraryPanel}=setup();
  const p=new LibraryPanel({mount,loaders:{routes:async()=>bad}});
  await p.open();
  assert.match(text(p),/Coś poszło nie tak/,String(bad));
  assert.ok(byKey(p,'retry'),'przycisk Spróbuj ponownie');
  assert.doesNotMatch(text(p),/Zaplanuj pierwszą trasę/);
 }
 const {mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[]}});
 await p.open();
 assert.match(text(p),/Zaplanuj pierwszą trasę/);
 assert.doesNotMatch(text(p),/Coś poszło nie tak/);
});

// ---- v3: testy regresyjne trzech niedociągnięć z kontroli v2 ----

test('v3/1: clear() usuwa inicjał i informację o synchronizacji poprzedniego użytkownika',async()=>{
 const {mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,user:{name:'Marek',syncedAt:Date.now()},syncLabel:'Zsynchronizowano z kontem',loaders:{routes:async()=>[]}});
 await p.open();
 const avatar=()=>p.root.all().find(n=>n.className==='lp__avatar').textContent;
 const sync=()=>p.root.all().find(n=>n.className==='lp__sync').textContent;
 assert.equal(avatar(),'M');
 assert.match(sync(),/Zsynchronizowano/);
 p.clear();
 assert.equal(avatar(),'?');
 assert.equal(sync(),'');
 assert.doesNotMatch(text(p),/Marek|Zsynchronizowano/);
 p.setUser({name:'Ola',syncedAt:Date.now()});
 assert.equal(avatar(),'O');
 assert.match(sync(),/Zsynchronizowano przed chwilą/);
});

test('v3/2: niepoprawny element tablicy (np. [null]) daje komunikat błędu, nie błąd JavaScript',async()=>{
 const cases=[[null],[undefined],[42],['trasa'],[[]],[{name:'Bez id'}],[{id:'',name:'Puste id'}],[{id:'a'}],[{id:'a',name:7}],[R('a','OK'),null]];
 for(const bad of cases){
  const {mount,LibraryPanel}=setup();
  const p=new LibraryPanel({mount,loaders:{routes:async()=>bad}});
  await p.open();
  assert.match(text(p),/Coś poszło nie tak/,JSON.stringify(bad));
  assert.ok(byKey(p,'retry'));
 }
 const {mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[{id:1,name:'Liczbowe ID',path:[[1,'x'],null]},{id:'b',name:'Zła geometria',path:'abc'}]}});
 await p.open();
 assert.match(text(p),/Liczbowe ID/);
 assert.match(text(p),/Zła geometria/);
 assert.equal(p.root.all().filter(n=>n.tagName==='POLYLINE').length,0,'uszkodzona geometria nie jest rysowana');
});

test('v3/3: gdy fokus jest poza otwartym panelem, Tab i Shift+Tab wracają do panelu',async()=>{
 const {doc,mount,LibraryPanel}=setup();
 const background=doc.createElement('button');
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[R('a','A')]},onImportGpx:()=>{}});
 await p.open();
 background.focus();
 doc.key('Tab');
 assert.ok(p.root.contains(doc.activeElement),'Tab');
 assert.equal(doc.activeElement.dataset.lpFocus,'close','pierwszy element panelu');
 background.focus();
 doc.key('Tab',background,true);
 assert.ok(p.root.contains(doc.activeElement),'Shift+Tab');
 assert.equal(doc.activeElement.dataset.lpFocus,'gpx','ostatni element panelu');
 p.close();
 background.focus();
 doc.key('Tab');
 assert.equal(doc.activeElement,background,'zamknięty panel nie przechwytuje Tab');
});

// ---------- Etap 4b: nowe opcje komponentu ----------
const SECTIONS=[{id:'account',title:'Na koncie',empty:'Brak tras na koncie.'},{id:'device',title:'Na tym urządzeniu',empty:'Brak tras w tej przeglądarce.'}];
const S=(id,name,section,where=section==='account'?'cloud':'device')=>({id,name,section,where,distanceKm:3});
const headers=p=>p.root.all().filter(n=>n.className==='lp__section').map(n=>n.textContent);
const cls=(p,c)=>p.root.all().filter(n=>n.className===c);

test('4b: domyślnie panel działa jak wcześniej (filtry, plakietki, Importuj GPX z obsługą)',async()=>{
 const {mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[R('a','A','device')]},onImportGpx:()=>{}});
 await p.open();
 assert.equal(cls(p,'lp__chips').length,1);
 assert.match(text(p),/Offline na urządzeniu/);
 assert.ok(byKey(p,'gpx'));
 assert.equal(headers(p).length,0,'bez opcji sections nie ma nagłówków sekcji');
});

test('4b: showFilters:false i showBadges:false ukrywają filtry i plakietki, kod zostaje',async()=>{
 const {mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,showFilters:false,showBadges:false,loaders:{routes:async()=>[R('a','Trasa lokalna','device'),R('b','Trasa konta','cloud')]}});
 await p.open();
 assert.equal(cls(p,'lp__chips').length,0);
 assert.equal(cls(p,'lp__badge').length,0);
 assert.doesNotMatch(text(p),/Offline|W chmurze/);
 p.state.filter='device';p.renderList();
 assert.match(text(p),/Trasa lokalna/);assert.match(text(p),/Trasa konta/,'ukryty filtr nie zawęża listy');
 assert.match(SRC,/const FILTERS = \[/);assert.match(SRC,/const BADGE = \{/);
});

test('4b: bez onImportGpx nie ma przycisku Importuj GPX',async()=>{
 const {mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[]}});
 await p.open();
 assert.equal(byKey(p,'gpx'),undefined);
 assert.ok(byKey(p,'plan'));
 assert.equal(cls(p,'lp__actions lp__actions--single').length,1);
});

test('4b: sekcje mają nagłówki, własne puste teksty, a wyszukiwarka działa w obu',async()=>{
 const {mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,sections:SECTIONS,showFilters:false,showBadges:false,
  loaders:{routes:async()=>[S('account:1','Kungsleden','account'),S('device:2','Gnesta pętla','device'),S('account:3','Gnesta rower','account')]}});
 await p.open();
 assert.deepEqual(headers(p),['Na koncie','Na tym urządzeniu']);
 const groups=cls(p,'lp__group');
 assert.match(groups[0].textContent,/Kungsleden/);assert.match(groups[0].textContent,/Gnesta rower/);
 assert.doesNotMatch(groups[0].textContent,/Gnesta pętla/);
 assert.match(groups[1].textContent,/Gnesta pętla/);
 p.state.query='gnesta';p.renderList();
 assert.match(text(p),/Gnesta pętla/);assert.match(text(p),/Gnesta rower/);assert.doesNotMatch(text(p),/Kungsleden/);
 p.state.query='kungs';p.renderList();
 assert.match(cls(p,'lp__group')[1].textContent,/Brak wyników\./);
 const q=new LibraryPanel({mount,sections:SECTIONS,loaders:{routes:async()=>[]}});
 await q.open();
 assert.match(text(q),/Brak tras na koncie\./);assert.match(text(q),/Brak tras w tej przeglądarce\./);
});

test('4b: komunikat sekcji (np. nieczytelne zapisy) jest widoczny także przy wyszukiwaniu',async()=>{
 const {mount,LibraryPanel}=setup();
 const msg='2 zapisów w tej przeglądarce nie da się odczytać. Nie zostały usunięte.';
 const p=new LibraryPanel({mount,sections:SECTIONS,loaders:{routes:async()=>({items:[S('device:1','A','device')],notices:{device:msg}})}});
 await p.open();
 const n=cls(p,'lp__notice');
 assert.equal(n.length,1);assert.equal(n[0].textContent,msg);assert.equal(n[0].attrs.role,'status');
 assert.match(cls(p,'lp__group')[1].textContent,new RegExp(msg));
 p.state.query='zzz';p.renderList();
 assert.equal(cls(p,'lp__notice').length,1);
});

test('4b: spóźniony komunikat i lista po clear() lub nowszym refresh() nie zmieniają interfejsu',async()=>{
 const {mount,LibraryPanel}=setup();
 const calls=[];
 const p=new LibraryPanel({mount,sections:SECTIONS,loaders:{routes:()=>{const d=deferred();calls.push(d);return d.promise;}}});
 const opened=p.open();
 p.clear();
 calls[0].resolve({items:[S('account:1','Stara trasa konta A','account')],notices:{device:'Stary komunikat A'}});
 await opened;await tick();
 assert.doesNotMatch(text(p),/Stara trasa|Stary komunikat/);
 assert.equal(cls(p,'lp__notice').length,0);
 const r1=p.refresh();const r2=p.refresh();
 calls[2].resolve({items:[S('account:2','Nowa B','account')]});
 await r2;
 calls[1].resolve({items:[S('account:3','Spóźniona','account')],notices:{device:'Spóźniony komunikat'}});
 await r1;await tick();
 assert.match(text(p),/Nowa B/);
 assert.doesNotMatch(text(p),/Spóźnion/);
 assert.equal(cls(p,'lp__notice').length,0);
 p.clear();
 assert.equal(p.state.notices.routes,undefined,'clear() usuwa komunikaty');
});

test('4b: niepoprawna sekcja lub komunikat to kontrolowany błąd, nie ciche pominięcie',async()=>{
 for(const bad of [
  [S('a','A','account'),{id:'b',name:'B'}],
  [S('a','A','account'),S('b','B','inna')],
  {items:[S('a','A','account')],notices:{inna:'x'}},
  {items:[S('a','A','account')],notices:{device:42}},
  {items:[S('a','A','account')],notices:{device:'  '}},
  {items:[S('a','A','account')],notices:null},
  {items:null},
  {items:[null]}
 ]){
  const {mount,LibraryPanel}=setup();
  const p=new LibraryPanel({mount,sections:SECTIONS,loaders:{routes:async()=>bad}});
  await p.open();
  assert.match(text(p),/Coś poszło nie tak/,JSON.stringify(bad));
  assert.equal(p.state.data.routes,undefined);
  assert.equal(cls(p,'lp__notice').length,0);
 }
});

test('4b: Escape zamyka tylko panel (capture, stopPropagation), jeden onClose, IME ignorowane',async()=>{
 const {doc,mount,LibraryPanel}=setup();
 let closed=0;
 const p=new LibraryPanel({mount,loaders:{routes:async()=>[]},onClose:()=>closed++});
 await p.open();
 assert.equal(doc.capture.keydown,true,'nasłuch w fazie capture');
 const ime=doc.key('Escape',doc.activeElement,false,{isComposing:true});
 assert.equal(p.root.hidden,false);assert.equal(ime.stopped,false);
 const e=doc.key('Escape');
 assert.equal(p.root.hidden,true);assert.equal(e.stopped,true);assert.equal(e.prevented,true);
 assert.equal(closed,1);
 assert.equal((doc.listeners.keydown||[]).length,0,'nasłuch usunięty z tą samą flagą capture');
 p.close();
 assert.equal(closed,1,'close() na zamkniętym panelu nic nie robi');
 const after=doc.key('Escape');
 assert.equal(after.stopped,false,'zamknięty panel nie blokuje Escape innych elementów');
});

// ---------- Etap 4b v2 ----------
test('4b v2: pasek zakładek tylko przy co najmniej dwóch zakładkach; pojawia się automatycznie',async()=>{
 const {mount,LibraryPanel}=setup();
 const one=new LibraryPanel({mount,loaders:{routes:async()=>[]}});
 await one.open();
 assert.equal(cls(one,'lp__tabs').length,0,'jedna zakładka: brak paska');
 const list=one.root.all().find(n=>n.attrs.id==='lp-list');
 assert.equal(list.attrs.role,'region');assert.equal(list.attrs['aria-label'],'Trasy');
 assert.equal(list.attrs['aria-labelledby'],undefined,'brak odwołania do nieistniejącej zakładki');
 const two=new LibraryPanel({mount,loaders:{routes:async()=>[],points:async()=>[]}});
 await two.open();
 assert.equal(cls(two,'lp__tabs').length,1);
 assert.deepEqual(tabsOf(two),['Trasy','Punkty']);
 assert.equal(two.root.all().find(n=>n.attrs.id==='lp-list').attrs.role,'tabpanel');
 const three=new LibraryPanel({mount,loaders:{routes:async()=>[],points:async()=>[],community:async()=>[]}});
 assert.deepEqual(tabsOf(three),['Trasy','Punkty','Społeczność']);
});

test('4b v2: jedna zakładka – gdy trasa zniknęła, fokus zostaje w panelu (nie na body)',async()=>{
 const {doc,mount,LibraryPanel}=setup();
 const calls=[];
 const p=new LibraryPanel({mount,loaders:{routes:()=>{const d=deferred();calls.push(d);return d.promise;}}});
 const opening=p.open();calls[0].resolve([R('a','A')]);await opening;
 byKey(p,'open-a').focus();
 const r=p.refresh();calls[1].resolve([]);await r;
 assert.ok(p.root.contains(doc.activeElement));
 assert.notEqual(doc.activeElement,doc.body);
});

test('4b v2: syncedAt z odpowiedzi ustawiany tylko przy jej zatwierdzeniu; spóźniona starsza odpowiedź go nie cofa',async()=>{
 const {mount,LibraryPanel}=setup();
 const calls=[];
 const p=new LibraryPanel({mount,user:{name:'A',syncedAt:null},loaders:{routes:()=>{const d=deferred();calls.push(d);return d.promise;}}});
 const opening=p.open();
 calls[0].resolve({items:[R('a','A')],syncedAt:1000});await opening;
 assert.equal(p.o.user.syncedAt,1000);
 // Dwa zapytania w tej samej sesji: nowsze kończy się pierwsze, starsze później.
 const r1=p.refresh();const r2=p.refresh();
 calls[2].resolve({items:[R('b','Nowsza')],syncedAt:3000});await r2;
 assert.equal(p.o.user.syncedAt,3000);
 calls[1].resolve({items:[R('c','Starsza')],syncedAt:2000});await r1;await tick();
 assert.equal(p.o.user.syncedAt,3000,'starsza odpowiedź nie zmienia czasu synchronizacji');
 assert.match(text(p),/Nowsza/);assert.doesNotMatch(text(p),/Starsza/);
 // Po clear() spóźniona odpowiedź także nie ustawia czasu.
 const r3=p.refresh();p.clear();
 calls[3].resolve({items:[],syncedAt:9000});await r3;await tick();
 assert.notEqual(p.o.user.syncedAt,9000);
 // Błąd nie zmienia czasu, niepoprawny czas to błąd danych.
 p.setUser({name:'A',syncedAt:3000});
 const r4=p.refresh();calls[4].reject(new Error('offline'));await r4;
 assert.equal(p.o.user.syncedAt,3000);
 const r5=p.refresh();calls[5].resolve({items:[],syncedAt:'teraz'});await r5;
 assert.match(text(p),/Coś poszło nie tak/);
 assert.equal(p.o.user.syncedAt,3000);
});

test('4b v2: syncedAt === null nie pokazuje „Tryb offline”; brak syncedAt zachowuje dawny tekst',async()=>{
 const {mount,LibraryPanel}=setup();
 const p=new LibraryPanel({mount,user:{name:'A',syncedAt:null},loaders:{routes:async()=>[]}});
 assert.equal(cls(p,'lp__sync')[0].textContent,'');
 p.setUser({name:'A'});
 assert.equal(cls(p,'lp__sync')[0].textContent,'Tryb offline');
});

test('4b v2: demo osadza dokładnie aktualny CSS i JS komponentu',()=>{
 const demo=fs.readFileSync('library-b4.3/library-panel-demo.html','utf8');
 assert.equal(demo.split(SRC).length-1,1,'JS komponentu w demo = library-panel.js');
 assert.equal(demo.split(CSS).length-1,1,'CSS komponentu w demo = library-panel.css');
 assert.ok(demo.includes("syncedAt === null"));
});
