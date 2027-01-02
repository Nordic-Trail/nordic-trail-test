'use strict';
// Wspólne środowisko testowe dla kontroli prawdziwego index.html (UI22) w Chromium (etapy 4b i 4c).
// Strona jest serwowana z dysku pod adresem https://nordic.test, a Supabase zastępuje lokalna makieta.
// Zapytania do innych adresów są blokowane. Repozytorium, GitHub i baza Supabase pozostają bez zmian.
// Wymaga: playwright oraz lokalnej kopii Leaflet 1.9.4 (npm install --no-save leaflet@1.9.4 albo LEAFLET_DIR).
const path = require('node:path');
const fs = require('node:fs');
const { execSync } = require('node:child_process');

let chromium;
try { ({ chromium } = require('playwright')); }
catch (_) {
  try { ({ chromium } = require(path.join(execSync('npm root -g').toString().trim(), 'playwright'))); }
  catch (__) { console.error('Brak pakietu playwright. Zainstaluj: npm install --no-save playwright'); process.exit(2); }
}

const ROOT = path.join(__dirname, '..');
const APP = '/staging-account-edit-preview-20261204/index.html';
const ORIGIN = 'https://nordic.test';
// REG-01: NT_TERMS=1 uruchamia te same testy z włączoną bramką regulaminu i kontami, które już go zaakceptowały.
const TERMS = process.env.NT_TERMS === '1', CONFIG = 'registration:false,termsRequired:false';

function leafletDir() {
  const tries = [];
  if (process.env.LEAFLET_DIR) tries.push(process.env.LEAFLET_DIR);
  for (const base of [ROOT, process.cwd()]) {
    try { tries.push(path.join(path.dirname(require.resolve('leaflet/package.json', { paths: [base] })), 'dist')); } catch (_) {}
  }
  try { tries.push(path.join(execSync('npm root -g').toString().trim(), 'leaflet', 'dist')); } catch (_) {}
  return tries.find((d) => fs.existsSync(path.join(d, 'leaflet.js')) && fs.existsSync(path.join(d, 'leaflet.css')));
}
const LEAFLET = leafletDir();
if (!LEAFLET) { console.error('Brak lokalnej kopii Leaflet 1.9.4. Zainstaluj: npm install --no-save leaflet@1.9.4 lub ustaw LEAFLET_DIR.'); process.exit(2); }

// Makieta klienta Supabase (zamiast pliku UMD z CDN). Tylko odczyt; zapis warunkowy (update) tylko gdy test go włączy.
// Etap 4d: INSERT do saved_routes tylko gdy test włączy S.allowInsert. Klucz (user_id, route_id) i błąd 23505
// jak w PostgreSQL; S.holdInsert / S.holdUser wstrzymują odpowiedź, S.loseInsert gubi odpowiedź po udanym zapisie.
const FAKE_SUPABASE = `(function(){
 'use strict';
 const S=window.__ntFake={user:null,listeners:[],routes:{},holds:[],holdOwners:new Set(),writes:[],listCalls:[],
  getCalls:[],getHolds:[],holdGet:false,updates:[],allowUpdate:false,revs:{},revCounter:1,
  allowInsert:false,inserts:[],holdInsert:false,insertHolds:[],loseInsert:0,holdUser:false,userHolds:[],userCalls:0,
  holdUpdate:false,updateHolds:[],allowDelete:false,deletes:[],holdDelete:false,deleteHolds:[]};
 S.releaseDelete=()=>{const h=S.deleteHolds.splice(0);for(const r of h)r();};
 S.releaseUpdate=()=>{const h=S.updateHolds.splice(0);for(const r of h)r();};
 S.releaseInsert=()=>{const h=S.insertHolds.splice(0);for(const r of h)r();};
 S.releaseUser=()=>{const h=S.userHolds.splice(0);for(const r of h)r();};
 S.rev=(owner,id)=>S.revs[owner+'|'+id]||'00000000-0000-4000-8000-000000000001';
 S.bump=(owner,id)=>{S.revCounter++;const r='00000000-0000-4000-8000-'+String(S.revCounter).padStart(12,'0');S.revs[owner+'|'+id]=r;return r;};
 S.releaseGet=()=>{const h=S.getHolds.splice(0);for(const r of h)r();};
 const session=()=>S.user?{user:S.user,access_token:'test'}:null;
 S.emit=(event,s)=>{for(const f of S.listeners)f(event,s===undefined?session():s);};
 S.signIn=(u)=>{S.user=u;S.emit('SIGNED_IN');};
 // Bezpośrednia zmiana konta A -> B (bez stanu „wylogowany” pomiędzy): aplikacja odczyta nowe konto przez getUser().
 S.switchDirect=(u)=>{const prev=S.user;S.user=u;S.emit('USER_UPDATED',prev?{user:prev}:null);};
 S.signOutRemote=()=>{S.user=null;S.emit('SIGNED_OUT',null);};
 S.release=(reverse)=>{const h=S.holds.splice(0);if(reverse)h.reverse();for(const r of h)r();};
 S.releaseAt=(i)=>{const r=S.holds.splice(i,1)[0];if(r)r();};
 function query(table){
  const st={table,op:'select',f:{},single:false};
  const p=new Proxy({},{get(_,prop){
   if(prop==='then')return (res,rej)=>run(st).then(res,rej);
   return (...args)=>{
    if(prop==='eq')st.f[args[0]]=args[1];
    else if(['insert','update','upsert','delete'].includes(prop)){st.op=prop;st.payload=args[0];S.writes.push(table+':'+prop);}
    else if(prop==='maybeSingle'||prop==='single')st.single=true;
    return p;
   };
  }});
  return p;
 }
 async function run(st){
  if(st.table==='terms_acceptances'&&st.op==='select')return {data:[{user_id:st.f.user_id,version:'1.0'}],error:null};
  if(st.table==='terms_current'&&st.op==='select')return {data:{version:'1.0',lang:'pl',url:'regulamin-1.0-pl.html'},error:null};
  if(st.table==='saved_routes'&&st.op==='select'&&st.f.route_id!==undefined){
   // getVersioned(): jedna trasa z revision (etap 4c).
   const owner=st.f.user_id,id=st.f.route_id;S.getCalls.push(owner+'|'+id);
   const found=(S.routes[owner]||[]).find(item=>item.id===id);
   const row=found?{route_id:id,item:JSON.parse(JSON.stringify(found)),revision:S.rev(owner,id)}:null;
   if(S.holdGet)await new Promise(r=>S.getHolds.push(r));
   return {data:row,error:null};
  }
  if(st.table==='saved_routes'&&st.op==='select'){
   const owner=st.f.user_id;S.listCalls.push(owner);
   const rows=(S.routes[owner]||[]).map(item=>({route_id:item.id,item:JSON.parse(JSON.stringify(item))}));
   if(S.holdOwners.has(owner))await new Promise(r=>S.holds.push(r));
   return {data:rows,error:null};
  }
  if(st.table==='saved_routes'&&st.op==='update'&&S.allowUpdate){
   // Zapis warunkowy (compare-and-swap po revision), wyłącznie w makiecie.
   const owner=st.f.user_id,id=st.f.route_id,list=S.routes[owner]||[],i=list.findIndex(item=>item.id===id);
   S.updates.push({owner,id,revision:st.f.revision,user:S.user&&S.user.id});
   if(i<0||S.rev(owner,id)!==st.f.revision)return {data:null,error:null};
   list[i]=JSON.parse(JSON.stringify(st.payload.item));
   const revision=S.bump(owner,id);
   // Etap 4e: odpowiedź wstrzymana PO wykonaniu UPDATE w bazie (operacja wysłana, odpowiedź jeszcze nie wróciła).
   if(S.holdUpdate)await new Promise(r=>S.updateHolds.push(r));
   return {data:{route_id:id,item:JSON.parse(JSON.stringify(list[i])),revision},error:null};
  }
  if(st.table==='saved_routes'&&st.op==='insert'&&S.allowInsert){
   const p=JSON.parse(JSON.stringify(st.payload)),list=S.routes[p.user_id]=S.routes[p.user_id]||[];
   S.inserts.push({owner:p.user_id,id:p.route_id,user:S.user&&S.user.id});
   if(S.holdInsert)await new Promise(r=>S.insertHolds.push(r));
   if(list.some(item=>item.id===p.route_id))return {data:null,error:{code:'23505',message:'duplicate key value violates unique constraint "saved_routes_pkey"'}};
   list.push(p.item);
   if(S.loseInsert>0){S.loseInsert--;return {data:null,error:{message:'test: utracona odpowiedź'}};}
   return {data:null,error:null};
  }
  if(st.table==='saved_routes'&&st.op==='delete'&&S.allowDelete){
   // Etap 5: DELETE warunkowy (revision), wyłącznie w makiecie. holdDelete: odpowiedź wstrzymana PO wykonaniu w bazie.
   const owner=st.f.user_id,id=st.f.route_id,list=S.routes[owner]||[],i=list.findIndex(item=>item.id===id);
   S.deletes.push({owner,id,revision:st.f.revision,user:S.user&&S.user.id});
   let data=[];
   if(i>=0&&S.rev(owner,id)===st.f.revision){list.splice(i,1);data=[{route_id:id}];}
   if(S.holdDelete)await new Promise(r=>S.deleteHolds.push(r));
   return {data,error:null};
  }
  if(st.op!=='select')return {data:null,error:{message:'test: tylko odczyt'}};
  return {data:st.single?null:[],error:null};
 }
 window.supabase={createClient(){return {
  auth:{
   getUser:async()=>{S.userCalls++;if(S.holdUser){S.holdUser=false;await new Promise(r=>S.userHolds.push(r));}return {data:{user:S.user},error:null};},
   getSession:async()=>({data:{session:session()},error:null}),
   onAuthStateChange(cb){S.listeners.push(cb);return {data:{subscription:{unsubscribe(){}}}};},
   signInWithPassword:async()=>({data:null,error:{message:'test'}}),
   signOut:async()=>{S.user=null;S.emit('SIGNED_OUT',null);return {error:null};},
   resetPasswordForEmail:async()=>({data:null,error:null})
  },
  from:query,
  rpc:async()=>({data:[],error:null})
 };}};
})();`;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const A = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'anna@example.test' };
const B = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', email: 'bartek@example.test' };

function createHarness(browser) {
  const errors = [], foreign = [];
  let plannerHold = null;

  async function newApp(options) {
    const { appQuery = '', ...contextOptions } = options || {}; // appQuery: np. '?ntdiag=scroll' (UI25-1.3)
    const context = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 860 } }, contextOptions));
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === ORIGIN) {
        const file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
        if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: '' });
        if (plannerHold && url.pathname.endsWith('/planner.html')) await plannerHold.promise;
        if (TERMS && url.pathname === APP) {
          const html = fs.readFileSync(file, 'utf8'); if (html.split(CONFIG).length !== 2) throw Error('REG-01: brak przełączników w index.html');
          return route.fulfill({ status: 200, contentType: TYPES['.html'], body: html.replace(CONFIG, 'registration:true,termsRequired:true') });
        }
        return route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
      }
      if (url.hostname === 'cdn.jsdelivr.net') {
        if (url.pathname.includes('@supabase/supabase-js')) return route.fulfill({ status: 200, contentType: TYPES['.js'], body: FAKE_SUPABASE });
        const m = url.pathname.match(/leaflet@1\.9\.4\/dist\/(.+)$/);
        if (m && fs.existsSync(path.join(LEAFLET, m[1]))) return route.fulfill({ status: 200, contentType: TYPES[path.extname(m[1])] || 'application/octet-stream', body: fs.readFileSync(path.join(LEAFLET, m[1])) });
      }
      if (url.hostname !== 'tile.openstreetmap.org') foreign.push(url.href);
      return route.abort();
    });
    // Tylko do odczytu w teście: zapamiętujemy instancje panelu (bez zmiany kodu aplikacji).
    await context.addInitScript(() => {
      let Real;
      Object.defineProperty(window, 'LibraryPanel', { configurable: true, get() { return Real; },
        set(v) { Real = class extends v { constructor(o) { super(o); (window.__panels = window.__panels || []).push(this); } }; } });
      window.NTLibraryIntegrationTest = { syncedAt: () => {
        const p = (window.__panels || []).find((x) => document.getElementById('nt-library-layer')?.contains(x.root));
        return p ? p.o.user.syncedAt : undefined;
      } };
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(ORIGIN + APP + appQuery);
    await page.waitForFunction(() => !!(window.__ntFake && window.NTPrivateRouteLibrary && window.NTPlannerLibraryEntry && window.LibraryPanel));
    // Dane testowe: prawdziwy model tras planera (ten sam co w aplikacji).
    await page.evaluate(() => {
      const M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
      window.mkRoute = (id, name, lat) => {
        let t = M.renameTrip(M.emptyTrip(), name);
        t = M.add(t, { lat, lon: 17.50, name: 'Start', kind: 'start', mode: 'none' });
        t = M.add(t, { lat: lat + 0.02, lon: 17.56, name: 'Cel', kind: 'parking', mode: 'drive' });
        const routes = {};
        for (const s of R.displaySegments(t, {})) routes[s.key] = { key: s.key, mode: s.mode, status: 'routed', legalAccess: 'unverified', points: [s.from, { lat: lat + 0.01, lon: 17.53 }, s.to], km: 4.2 };
        return { id, name, versionBase: id, versionNumber: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', data: I.pack(t, routes), manualGaps: [] };
      };
      // Archiwum tej przeglądarki: jedna poprawna trasa i jeden nieczytelny wpis (nie może zniknąć).
      localStorage.setItem(window.NTLibraryData.ARCHIVE_KEYS[0], JSON.stringify({ version: 1, activeId: null,
        items: [window.mkRoute('dev-1', 'Gnesta pętla lokalna', 59.05), { broken: true }] }));
      window.storageSnapshot = () => JSON.stringify(Object.entries(localStorage).sort());
      window.storageCalls = [];
      const orig = { set: Storage.prototype.setItem, remove: Storage.prototype.removeItem, clear: Storage.prototype.clear };
      Storage.prototype.setItem = function (k) { window.storageCalls.push('set:' + k); return orig.set.apply(this, arguments); };
      Storage.prototype.removeItem = function (k) { window.storageCalls.push('remove:' + k); return orig.remove.apply(this, arguments); };
      Storage.prototype.clear = function () { window.storageCalls.push('clear'); return orig.clear.apply(this, arguments); };
      window.otherEscape = 0;
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.otherEscape++; });
    });
    return { context, page };
  }

  const signIn = async (page, user) => {
    await page.evaluate((u) => window.__ntFake.signIn(u), user);
    await page.waitForFunction((id) => window.NTPrivateRouteLibrary.account() === id, user.id);
  };
  // Zmiana konta bez wylogowania. Z bramką regulaminu (NT_TERMS=1) planer poprzedniego konta musi się zamknąć i wyładować.
  // Jeśli był otwarty, otwieramy czysty planer nowego konta, żeby dalsze kontrole nadal wykrywały spóźnione skutki poprzedniej sesji.
  // reopen: false = test sam otwiera planer (np. gdy jego ładowanie jest wstrzymane).
  const reopenPlanner = async (page) => {
    await page.evaluate(() => { if (!window.NTPlannerLibraryEntry.plan()) throw Error('planer nie otworzył się dla nowego konta'); });
    await plannerReady(page); await page.waitForTimeout(300);
  };
  const plannerOpen = (page) => page.evaluate(() => !document.getElementById('nt-integrated-route-overlay').hidden);
  const switchDirect = async (page, user, { reopen = true } = {}) => {
    const open = TERMS && await plannerOpen(page);
    await page.evaluate((u) => window.__ntFake.switchDirect(u), user);
    await page.waitForFunction((id) => window.NTPrivateRouteLibrary.account() === id, user.id);
    if (!TERMS) return;
    if (await page.evaluate(() => !document.getElementById('nt-integrated-route-overlay').hidden || /planner\.html/.test(document.getElementById('nt-integrated-route-iframe').src))) throw Error('REG-01: planer poprzedniego konta nie został zamknięty i wyładowany');
    if (open && reopen) await reopenPlanner(page);
  };
  const reveal = (page) => page.evaluate(() => {
    document.getElementById('nt-library-details').open = true;
    document.getElementById('nt-library-open-btn').scrollIntoView({ block: 'center' });
  });
  const openPanel = async (page) => { await reveal(page); await page.click('#nt-library-open-btn'); };
  const names = (page) => page.locator('#nt-library-layer .lp__name').allTextContents();
  const layerOpen = (page) => page.evaluate(() => !document.getElementById('nt-library-layer').hidden);
  const settle = (page) => page.evaluate(() => new Promise((r) => setTimeout(r, 30)));
  const background = (page) => page.evaluate(() => ({
    inert: [...document.body.children].filter((n) => n.inert).map((n) => n.id || n.tagName),
    overflow: document.body.style.overflow,
    focus: document.activeElement && (document.activeElement.id || document.activeElement.tagName),
    expanded: document.getElementById('nt-library-open-btn').getAttribute('aria-expanded')
  }));

  // Planer (ramka planner.html): stan odczytywany wyłącznie do kontroli w teście.
  const plannerFrame = (page) => page.frames().find((f) => /\/planner\.html/.test(f.url()));
  async function plannerState(page) {
    const f = plannerFrame(page);
    if (!f) return null;
    try {
      return await f.evaluate(() => {
        if (typeof window.NTPlannerRouteState !== 'function') return null;
        const s = window.NTPlannerRouteState(), q = (id) => document.getElementById(id);
        return Object.assign({}, s, { editLabel: q('toggle-trip-editor').textContent.trim(), sheetPreview: q('planner-sheet').dataset.accountPreview,
          toast: q('save-toast').hidden ? '' : q('save-toast').textContent, tripsOpen: q('trips-dialog').open,
          waypoints: JSON.stringify(window.NTPlannerSearchBridge.getWaypoints()) });
      });
    } catch (_) { return null; }
  }
  const plannerReady = (page) => page.waitForFunction(() => { try { return typeof document.getElementById('nt-integrated-route-iframe').contentWindow.NTPlannerOpenRoute === 'function'; } catch (_) { return false; } }, null, { timeout: 15000 });
  // LIMIT-01A: stan bramki Valhalli w tej przeglądarce. gate(page) = odczyt; gate(page, zmiany) = zapis, np. upływ czasu bez czekania.
  const gate = (page, change) => page.evaluate((c) => new Promise((resolve, reject) => {
    const open = indexedDB.open('nt-valhalla-gate', 1); open.onupgradeneeded = () => open.result.createObjectStore('state'); open.onerror = () => reject(open.error);
    open.onsuccess = () => { const db = open.result, tx = db.transaction('state', 'readwrite'), store = tx.objectStore('state'), get = store.get('v1'); let out;
      get.onsuccess = () => { out = get.result; if (c) { out = { ...out, ...c }; store.put(out, 'v1'); } };
      tx.oncomplete = () => { db.close(); if (c) { const b = new BroadcastChannel('nt-valhalla-v1'); b.postMessage(0); setTimeout(() => { b.close(); resolve(out); }, 150); } else resolve(out); }; tx.onerror = () => reject(tx.error); };
  }), change || null);
  const endPause = async (page) => { for (let i = 0; i < 60 && (await gate(page))?.open; i++) await new Promise((r) => setTimeout(r, 50)); /* błąd połączenia zapisuje się po ok. 1 s */ await page.evaluate(() => localStorage.removeItem('nt-valhalla-gate-pause-v1')); return gate(page, { pauseUntil: 0, pauseCause: '' }); };
  return { newApp, gate, endPause, signIn, switchDirect, reopenPlanner, TERMS, reveal, openPanel, names, layerOpen, settle, background, errors, foreign,
    plannerFrame, plannerState, plannerReady,
    setPlannerHold(v) { plannerHold = v; } };
}

module.exports = { chromium, createHarness, A, B, ROOT, ORIGIN, APP };
