'use strict';
// Etap 4b: kontrola panelu „Moje trasy” w PRAWDZIWYM index.html (UI22) w przeglądarce Chromium (Playwright).
// Uruchomienie z katalogu repozytorium:
//   node scripts/library_integration_chromium_check.cjs
// Wymaga:
//   - pakietu playwright (np. `npm install --no-save playwright`); przeglądarkę można wskazać: CHROME_PATH=/usr/bin/google-chrome
//   - lokalnej kopii Leaflet 1.9.4 (np. `npm install --no-save leaflet@1.9.4` albo LEAFLET_DIR=/ścieżka/do/leaflet/dist)
// Bez sieci: strona jest serwowana z dysku pod adresem https://nordic.test, a Supabase zastępuje lokalna makieta
// (tylko odczyt; każda próba zapisu jest odnotowana i test ją wykrywa). Zapytania do innych adresów są blokowane.
// Repozytorium, GitHub i baza Supabase pozostają bez zmian.
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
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

// Makieta klienta Supabase (zamiast pliku UMD z CDN). Tylko odczyt.
const FAKE_SUPABASE = `(function(){
 'use strict';
 const S=window.__ntFake={user:null,listeners:[],routes:{},holds:[],holdOwners:new Set(),writes:[],listCalls:[]};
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
    else if(['insert','update','upsert','delete'].includes(prop)){st.op=prop;S.writes.push(table+':'+prop);}
    else if(prop==='maybeSingle'||prop==='single')st.single=true;
    return p;
   };
  }});
  return p;
 }
 async function run(st){
  if(st.table==='saved_routes'&&st.op==='select'){
   const owner=st.f.user_id;S.listCalls.push(owner);
   const rows=(S.routes[owner]||[]).map(item=>({route_id:item.id,item:JSON.parse(JSON.stringify(item))}));
   if(S.holdOwners.has(owner))await new Promise(r=>S.holds.push(r));
   return {data:rows,error:null};
  }
  if(st.op!=='select')return {data:null,error:{message:'test: tylko odczyt'}};
  return {data:st.single?null:[],error:null};
 }
 window.supabase={createClient(){return {
  auth:{
   getUser:async()=>({data:{user:S.user},error:null}),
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

let passed = 0;
async function check(name, fn) {
  await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 30000))]);
  passed++; console.log('PASS: ' + name);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [], foreign = [];
  let plannerHold = null;

  async function newApp(options) {
    const context = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 860 } }, options || {}));
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === ORIGIN) {
        const file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
        if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: '' });
        if (plannerHold && url.pathname.endsWith('/planner.html')) await plannerHold.promise;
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
    await page.goto(ORIGIN + APP);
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
  const switchDirect = async (page, user) => {
    await page.evaluate((u) => window.__ntFake.switchDirect(u), user);
    await page.waitForFunction((id) => window.NTPrivateRouteLibrary.account() === id, user.id);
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

  const { context, page } = await newApp();

  await check('1. przycisk „Moje trasy” (bez dodatkowego poziomu); bez konta otwiera logowanie, nie panel', async () => {
    assert.equal(await page.locator('#nt-library-open-btn').count(), 1);
    assert.equal(await page.locator('#nt-library-local-btn, #nt-library-account-btn').count(), 0);
    assert.equal(await page.locator('#nt-library-open-btn').textContent(), 'Moje trasy');
    assert.equal(await page.locator('#nt-library-routes-details').count(), 0, 'bez dodatkowego poziomu');
    await openPanel(page);
    assert.equal(await layerOpen(page), false);
    assert.equal(await page.evaluate(() => document.getElementById('nt-account-dialog').open), true, 'okno logowania');
    assert.deepEqual(await page.evaluate(() => window.__ntFake.listCalls), []);
    await page.evaluate(() => document.getElementById('nt-account-dialog').close());
    // „Moje trasy” wygląda jak sąsiednie „Moje punkty” (ta sama hierarchia Mojej biblioteki).
    const look = await page.evaluate(() => {
      const a = getComputedStyle(document.getElementById('nt-library-open-btn'));
      const b = getComputedStyle(document.querySelector('#nt-my-points-details>summary'));
      return ['fontSize', 'fontWeight', 'color', 'backgroundColor', 'paddingLeft'].map((k) => [k, a[k], b[k]]);
    });
    for (const [k, a, b] of look) assert.equal(a, b, k);
    await page.locator('#nt-library-panel').screenshot({ path: path.join(require('node:os').tmpdir(), 'nt-4b-library-card.png') });
  });

  let before;
  await check('2. panel: sekcje, ostrzeżenie o nieczytelnym zapisie, bez filtrów, plakietek i e-maila; tło inert', async () => {
    await signIn(page, A);
    await page.evaluate((id) => { window.__ntFake.routes[id] = [window.mkRoute('acc-1', 'Kungsleden konto Anny', 59.2)]; }, A.id);
    before = await background(page);
    const snap = await page.evaluate(() => { window.storageCalls.length = 0; return window.storageSnapshot(); });
    await openPanel(page);
    await page.waitForSelector('#nt-library-layer .lp__name');
    assert.equal(await layerOpen(page), true);
    assert.deepEqual(await page.locator('#nt-library-layer .lp__section').allTextContents(), ['Na koncie', 'Na tym urządzeniu']);
    const groups = await page.locator('#nt-library-layer .lp__group').allTextContents();
    assert.match(groups[0], /Kungsleden konto Anny/); assert.doesNotMatch(groups[0], /Gnesta/);
    assert.match(groups[1], /Gnesta pętla lokalna/);
    assert.equal(await page.locator('#nt-library-layer .lp__notice').textContent(), 'Nie da się odczytać 1 zapisu w tej przeglądarce. Niczego nie usunięto.');
    assert.equal(await page.locator('#nt-library-layer .lp__chips, #nt-library-layer .lp__badge').count(), 0);
    assert.equal(await page.locator('#nt-library-layer').getByText('Importuj GPX').count(), 0);
    assert.equal(await page.locator('#nt-library-layer .lp__title').textContent(), 'Moje trasy');
    assert.equal(await page.locator('#nt-library-layer .lp__avatar').textContent(), 'A');
    assert.equal(await page.locator('#nt-library-layer .lp__tabs, #nt-library-layer [role="tab"]').count(), 0, 'jedna zakładka: bez paska zakładek');
    assert.match(await page.locator('#nt-library-layer .lp__sync').textContent(), /^Zsynchronizowano/);
    assert.doesNotMatch(await page.locator('#nt-library-layer').textContent(), /@|anna/);
    assert.match(await page.locator('#nt-library-layer .lp__meta').first().textContent(), /km/);
    assert.ok(await page.locator('#nt-library-layer polyline').count() >= 1, 'miniatura z prawdziwej geometrii');
    const bg = await background(page);
    assert.ok(bg.inert.includes('MAIN') || bg.inert.length >= 3, 'tło inert: ' + bg.inert.join(','));
    assert.ok(!bg.inert.includes('nt-library-layer'));
    assert.equal(bg.overflow, 'hidden');
    assert.equal(bg.expanded, 'true');
    assert.equal(await page.evaluate(() => window.storageSnapshot()), snap, 'localStorage bez zmian');
    assert.deepEqual(await page.evaluate(() => window.storageCalls), [], 'brak zapisów do localStorage');
    assert.deepEqual(await page.evaluate(() => window.__ntFake.writes), [], 'brak zapisów do Supabase');
  });

  await check('3. izolacja stylów strony i czytelność mapy (lekkie tło, panel w kolumnie)', async () => {
    const st = await page.evaluate(() => {
      const cs = (sel) => getComputedStyle(document.querySelector('#nt-library-layer ' + sel));
      const close = document.querySelector('#nt-library-layer .lp__close').getBoundingClientRect();
      const lp = document.querySelector('#nt-library-layer .lp').getBoundingClientRect();
      const layer = getComputedStyle(document.getElementById('nt-library-layer'));
      return { headPos: cs('.lp__head').position, headPad: cs('.lp__head').paddingTop, closeW: close.width, closeH: close.height,
        closeMargin: cs('.lp__close').marginTop, moreWeight: cs('.lp__more').fontWeight, backdrop: cs('.nt-library-backdrop').backgroundColor,
        lpWidth: lp.width, lpLeft: lp.left, z: Number(layer.zIndex), tint: getComputedStyle(document.querySelector('#nt-library-layer .lp')).getPropertyValue('--lp-tint').trim(),
        map: document.querySelector('#nt-library-layer .lp').dataset.map };
    });
    assert.equal(st.headPos, 'static'); assert.equal(st.headPad, '0px');
    assert.equal(Math.round(st.closeW), 44); assert.equal(Math.round(st.closeH), 44); assert.equal(st.closeMargin, '0px');
    assert.notEqual(st.moreWeight, '750', 'globalne font-weight przycisków nie przecieka');
    const alpha = Number((st.backdrop.match(/rgba\([^)]*,\s*([\d.]+)\)/) || [])[1]);
    assert.ok(alpha > 0 && alpha <= 0.2, 'przyciemnienie tła ' + st.backdrop);
    assert.ok(st.lpWidth <= 440 && st.lpLeft < 20, 'panel w kolumnie po lewej, mapa widoczna obok (' + st.lpWidth + ')');
    assert.ok(st.z > 2600, 'nad planerem i jego nagłówkiem');
    assert.equal(st.map, 'light'); assert.equal(st.tint, '20, 42, 35', 'kolorystyka B4.3 bez zmian');
    await page.screenshot({ path: path.join(require('node:os').tmpdir(), 'nt-4b-desktop.png') });
  });

  await check('4. Escape zamyka tylko panel; inert, przewijanie i fokus wracają', async () => {
    await page.keyboard.press('Escape');
    assert.equal(await layerOpen(page), false);
    assert.equal(await page.evaluate(() => window.otherEscape), 0, 'Escape nie dotarł do innych elementów');
    const bg = await background(page);
    assert.deepEqual(bg.inert, before.inert); assert.equal(bg.overflow, before.overflow);
    assert.equal(bg.focus, 'nt-library-open-btn'); assert.equal(bg.expanded, 'false');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.otherEscape), 1, 'po zamknięciu Escape działa normalnie');
  });

  await check('5. każde otwarcie odświeża dane (zmiany z planera); kliknięcie tła zamyka', async () => {
    const calls = await page.evaluate(() => window.__ntFake.listCalls.length);
    await page.evaluate((id) => { window.__ntFake.routes[id].push(window.mkRoute('acc-2', 'Nowa trasa z planera', 59.3)); }, A.id);
    await openPanel(page);
    await page.waitForFunction(() => [...document.querySelectorAll('#nt-library-layer .lp__name')].some((n) => n.textContent === 'Nowa trasa z planera'));
    assert.equal(await page.evaluate(() => window.__ntFake.listCalls.length), calls + 1);
    await page.mouse.click(1000, 400);
    assert.equal(await layerOpen(page), false);
    assert.deepEqual((await background(page)).inert, before.inert);
  });

  await check('6. bezpośrednia zmiana A → B przy otwartym panelu: spóźniona odpowiedź A nie zmienia interfejsu', async () => {
    await page.evaluate((b) => { window.__ntFake.routes[b] = [window.mkRoute('b-1', 'Trasa Bartka', 59.4)]; window.__ntFake.holdOwners.add('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); }, B.id);
    await openPanel(page);
    await page.waitForFunction(() => window.__ntFake.holds.length === 1);
    await switchDirect(page, B);
    await page.waitForFunction(() => [...document.querySelectorAll('#nt-library-layer .lp__name')].some((n) => n.textContent === 'Trasa Bartka'));
    assert.equal(await layerOpen(page), true, 'panel otwarty dla nowego konta');
    await page.evaluate(() => window.__ntFake.release());
    await sleep(150);
    const n = await names(page);
    assert.ok(!n.some((x) => /Anny|z planera/.test(x)), 'brak tras konta A: ' + n.join(', '));
    assert.equal(await page.locator('#nt-library-layer .lp__avatar').textContent(), 'B');
    assert.equal(await page.locator('#nt-library-layer .lp__notice').count(), 1, 'jedno ostrzeżenie (nowa sesja)');
  });

  await check('7. A → B → A: odpowiedź z pierwszej sesji A (nawet spóźniona) jest odrzucana', async () => {
    await switchDirect(page, A);
    await page.waitForFunction(() => window.__ntFake.holds.length === 1);   // nowe pobranie A czeka
    await page.evaluate(() => { window.__ntFake.holdOwners.add('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'); });
    await switchDirect(page, B);
    await page.waitForFunction(() => window.__ntFake.holds.length === 2);
    await page.evaluate((id) => { window.__ntFake.routes[id] = [window.mkRoute('acc-9', 'Trasa Anny po zmianie', 59.6)]; }, A.id);
    await switchDirect(page, A);
    await page.waitForFunction(() => window.__ntFake.holds.length === 3);
    await page.evaluate(() => window.__ntFake.release(true));  // najnowsza odpowiedź najpierw, stare później
    await page.waitForFunction(() => [...document.querySelectorAll('#nt-library-layer .lp__name')].some((n) => n.textContent === 'Trasa Anny po zmianie'));
    await sleep(150);
    const n = await names(page);
    assert.ok(!n.some((x) => /Bartka|Kungsleden|z planera/.test(x)), 'tylko aktualne dane: ' + n.join(', '));
    assert.equal(await page.locator('#nt-library-layer .lp__avatar').textContent(), 'A');
    await page.evaluate(() => window.__ntFake.holdOwners.clear());
  });

  await check('8. wylogowanie przy otwartym panelu: panel zamknięty, dane usunięte, tło przywrócone', async () => {
    assert.equal(await layerOpen(page), true);
    await page.evaluate(() => window.__ntFake.signOutRemote());
    await page.waitForFunction(() => window.NTPrivateRouteLibrary.account() === null);
    assert.equal(await layerOpen(page), false);
    assert.equal(await page.locator('#nt-library-layer .lp__name').count(), 0, 'brak danych poprzedniego konta w DOM');
    const bg = await background(page);
    assert.deepEqual(bg.inert, before.inert); assert.equal(bg.overflow, before.overflow);
  });

  await check('9. trasa z sekcji „Na tym urządzeniu” otwiera listę tras przeglądarki w planerze', async () => {
    await signIn(page, A);
    await openPanel(page);
    await page.waitForSelector('#nt-library-layer .lp__name');
    await page.locator('#nt-library-layer .lp__more[aria-label="Otwórz Gnesta pętla lokalna"]').click();
    assert.equal(await layerOpen(page), false, 'panel zamknięty przed planerem');
    await page.waitForFunction(() => !document.getElementById('nt-integrated-route-overlay').hidden);
    await page.waitForFunction(() => { try { return document.getElementById('nt-integrated-route-iframe').contentDocument.getElementById('trips-dialog').open; } catch (_) { return false; } }, null, { timeout: 15000 });
    assert.deepEqual((await background(page)).inert, before.inert, 'panel nie zostawił inert');
    await page.evaluate(() => document.getElementById('nt-close-planner-btn').click());
    await page.waitForFunction(() => document.getElementById('nt-integrated-route-overlay').hidden);
  });

  await check('10. zmiana konta (A → B oraz A → B → A) unieważnia oczekujące otwarcie listy w planerze', async () => {
    for (const path of [[B], [B, A]]) {
      // Ramka planera musi ładować się od nowa: wylogowanie ustawia about:blank.
      await page.evaluate(() => window.__ntFake.signOutRemote());
      await page.waitForFunction(() => window.NTPrivateRouteLibrary.account() === null);
      await signIn(page, A);
      let release; plannerHold = { promise: new Promise((r) => { release = r; }) };
      await openPanel(page);
      await page.waitForSelector('#nt-library-layer .lp__name');
      await page.locator('#nt-library-layer .lp__more').first().click();
      await page.waitForFunction(() => !document.getElementById('nt-integrated-route-overlay').hidden);
      for (const u of path) await switchDirect(page, u);
      release(); plannerHold = null;
      await page.waitForFunction(() => { try { return !!document.getElementById('nt-integrated-route-iframe').contentWindow.NTPlannerSearchBridge; } catch (_) { return false; } }, null, { timeout: 15000 });
      await sleep(600);
      const opened = await page.evaluate(() => { try { return document.getElementById('nt-integrated-route-iframe').contentDocument.getElementById('trips-dialog').open; } catch (_) { return null; } });
      assert.equal(opened, false, 'lista tras nie otworzyła się po zmianie konta (' + path.length + ')');
      await page.evaluate(() => document.getElementById('nt-close-planner-btn').click());
    }
  });

  await check('11. „Zaplanuj trasę” zamyka panel i otwiera planer', async () => {
    await page.evaluate(() => { if (!document.getElementById('nt-integrated-route-overlay').hidden) document.getElementById('nt-close-planner-btn').click(); });
    await openPanel(page);
    await page.locator('#nt-library-layer .lp__btn--primary').click();
    assert.equal(await layerOpen(page), false);
    await page.waitForFunction(() => !document.getElementById('nt-integrated-route-overlay').hidden);
    await page.evaluate(() => document.getElementById('nt-close-planner-btn').click());
  });

  await check('12. telefon (390×844): panel mieści się na ekranie, przycisk zamknięcia 44 px', async () => {
    const phone = await newApp({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    await signIn(phone.page, A);
    await phone.page.evaluate((id) => { window.__ntFake.routes[id] = [window.mkRoute('acc-1', 'Kungsleden konto Anny', 59.2)]; }, A.id);
    await reveal(phone.page);
    await phone.page.locator('#nt-library-open-btn').tap();
    await phone.page.waitForSelector('#nt-library-layer .lp__name');
    const box = await phone.page.evaluate(() => {
      const r = document.querySelector('#nt-library-layer .lp').getBoundingClientRect();
      const c = document.querySelector('#nt-library-layer .lp__close').getBoundingClientRect();
      return { l: r.left, r: r.right, t: r.top, b: r.bottom, cw: c.width, ch: c.height };
    });
    assert.ok(box.l >= 0 && box.r <= 390 && box.t >= 0 && box.b <= 844, JSON.stringify(box));
    assert.equal(Math.round(box.cw), 44); assert.equal(Math.round(box.ch), 44);
    await sleep(500);
    await phone.page.screenshot({ path: path.join(require('node:os').tmpdir(), 'nt-4b-phone.png') });
    await phone.page.locator('#nt-library-layer .lp__close').tap();
    assert.equal(await layerOpen(phone.page), false);
    await phone.context.close();
  });

  await check('13. czas synchronizacji: spóźniona odpowiedź starszego zapytania (ta sama sesja) go nie zmienia', async () => {
    const p2 = page;
    await p2.evaluate(() => { if (!document.getElementById('nt-integrated-route-overlay').hidden) document.getElementById('nt-close-planner-btn').click(); });
    await p2.evaluate((id) => window.__ntFake.holdOwners.add(id), A.id);
    await openPanel(p2);                                   // zapytanie 1 (starsze) czeka
    await p2.waitForFunction(() => window.__ntFake.holds.length === 1);
    assert.equal(await p2.locator('#nt-library-layer .lp__sync').textContent(), '', 'podczas pobierania bez „Tryb offline”');
    await p2.keyboard.press('Escape');
    await openPanel(p2);                                   // zapytanie 2 (nowsze) czeka
    await p2.waitForFunction(() => window.__ntFake.holds.length === 2);
    await p2.evaluate(() => window.__ntFake.releaseAt(1));  // nowsze kończy się pierwsze
    await p2.waitForFunction(() => document.querySelector('#nt-library-layer .lp__name'));
    const newer = await p2.evaluate(() => window.NTLibraryIntegrationTest.syncedAt());
    assert.ok(Number.isFinite(newer));
    await sleep(60);
    await p2.evaluate(() => window.__ntFake.releaseAt(0));  // starsze kończy się później (z późniejszym czasem)
    await sleep(150);
    assert.equal(await p2.evaluate(() => window.NTLibraryIntegrationTest.syncedAt()), newer, 'czas synchronizacji z nowszego zapytania');
    await p2.evaluate(() => window.__ntFake.holdOwners.clear());
    await p2.keyboard.press('Escape');
  });

  await check('14. bez błędów JavaScript, bez zapisów i bez połączeń poza makietą', async () => {
    assert.deepEqual(errors, [], 'błędy strony: ' + errors.join('; '));
    assert.deepEqual(await page.evaluate(() => window.__ntFake.writes), [], 'brak zapisów do Supabase');
    assert.ok(!foreign.some((u) => /supabase\.co/.test(u)), 'brak połączeń z prawdziwym Supabase');
    assert.ok(await page.evaluate(() => {
      const raw = localStorage.getItem(window.NTLibraryData.ARCHIVE_KEYS[0]);
      return JSON.parse(raw).items.length === 2;
    }), 'archiwum lokalne (z nieczytelnym wpisem) nienaruszone');
  });

  await context.close();
  await browser.close();
  if (foreign.length) console.log('Zablokowane adresy (poza mapą OSM): ' + [...new Set(foreign)].join(', '));
  console.log('Chromium (integracja 4b): ' + passed + '/14 PASS');
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
