'use strict';
// ROADREF-02: „Dodaj numery dróg” w PRAWDZIWYM index.html + planner.html (Chromium). Konto i serwer Valhalla zastępują makiety; nic nie wychodzi do sieci.
// node scripts/roadref02_numbers_chromium_check.cjs   (LEAFLET_DIR, CHROME_PATH, SHOTS_DIR, ONLY; wymaga playwright i leaflet)
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium, createHarness, A, B } = require('./nt_app_harness.cjs');
const { encode } = require('../staging-account-edit-preview-20261204/planner-road-audit.js');
const R = require('../staging-trips/routing-core.js');
const SHOTS = process.env.SHOTS_DIR || '', ONLY = process.env.ONLY || ''; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NS = 'nt-account-edit-preview-20261204:', CONSENT = NS + 'nt-staging-routing-consent-v1', NOTICE = NS + 'nt-routing-geometry-notice-v1';
const gpx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/roadref02_trace_226_e4_139.json'), 'utf8')), GPX = R.decodePolyline6(gpx.shape);
const GPX_SIGNS = [['road', '226', 0, 83], ['road', 'E4,E20', 283, 383], ['road', 'E4', 383, 583], ['exit', '139', 583, 593]];
const P = (lat, lon, mode = 'drive') => ({ lat, lon, mode }), line = (n) => Array.from({ length: n + 1 }, (_, i) => P(60, 15 + i * 0.22));
const strip = (routes) => JSON.stringify(Object.fromEntries(Object.entries(routes).map(([k, { signs, ...r }]) => [k, r])));
let passed = 0, total = 0;

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  async function check(name, fn) {
    if (ONLY && !name.includes(ONLY)) return; total++;
    try { await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 120000))]); passed++; console.log('PASS: ' + name); }
    catch (e) { console.log('FAIL: ' + name + '\n  ' + (e.stack || e)); }
  }
  // answer(nr, geometria) → 'ok' | 'none' (bez numerów) | 'shift' (inna geometria) | 'gap' | 'junk' | 'hold' (odpowiedź na żądanie) | 'net' | kod HTTP.
  async function open(points, { answer = () => 'ok', view = {}, consent = true, notice = true, geometry = null, km = 20, edit = true, local = false, hook = false } = {}) {
    const { context, page } = await h.newApp(view), sent = [], other = [], held = [];
    // Tylko w teście: dostęp do stanu planera, aby zmienić trasę mimo blokad interfejsu.
    if (hook) await context.route('**/planner.html*', (r) => { const src = fs.readFileSync(path.join(__dirname, '../staging-account-edit-preview-20261204/planner.html'), 'utf8'), at = ' let numbersOp=null;'; assert.equal(src.split(at).length, 2);
      return r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: src.replace(at, at + "window.__ntTestChange=k=>{const w=trip.waypoints.map(p=>({...p})),key=Object.keys(routes)[0];if(k==='punkt')w[1].lat+=0.001;if(k==='tryb')w[1].mode='walk';if(k==='inna trasa')currentRouteId='inna';if(k==='geometria')routes={...routes,[key]:{...routes[key],points:routes[key].points.map((p,i)=>i===1?{...p,lat:p.lat+0.001}:p)}};else trip={...trip,waypoints:w};};") }); });
    await context.route('https://valhalla1.openstreetmap.de/**', async (route) => {
      const req = route.request(), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (!req.url().endsWith('/trace_attributes')) { other.push(req.url()); return route.fulfill({ status: 500, headers, body: 'x' }); }
      const body = JSON.parse(req.postData()); sent.push({ at: Date.now(), body });
      const a = answer(sent.length, body), pts = R.decodePolyline6(body.encoded_polyline), n = pts.length - 1;
      const reply = (kind) => {
        if (geometry) return JSON.stringify(gpx);
        const shape = kind === 'shift' ? encode(pts.map((p, i) => (i === 1 ? { lat: p.lat + 1e-5, lon: p.lon } : p)), R) : body.encoded_polyline;
        const names = kind === 'none' ? ['Lillgatan'] : ['E 4', 'E 04'];
        return kind === 'junk' ? '<html>' : JSON.stringify({ shape, edges: [{ begin_shape_index: 0, end_shape_index: 1, names }, { begin_shape_index: kind === 'gap' ? 2 : 1, end_shape_index: n, names }] });
      };
      const send = (kind) => route.fulfill({ status: 200, headers: { ...headers, 'content-type': 'application/json' }, body: reply(kind) }).catch(() => 'przerwane');
      if (a === 'hold') { held.push(() => send('ok')); return; }
      if (a === 'net') return route.abort('failed');
      if (typeof a === 'number') return route.fulfill({ status: a, headers, body: '{"error":"x"}' });
      return send(a);
    });
    await h.signIn(page, A);
    await page.evaluate(([owner, pts, geo, km, keys, local]) => {
      const M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
      let t = M.renameTrip(M.emptyTrip(), 'Trasa testowa');
      pts.forEach((p, i) => { t = M.add(t, { lat: p.lat, lon: p.lon, name: 'P' + (i + 1), kind: i === 0 ? 'start' : i === pts.length - 1 ? 'finish' : 'stop', mode: i ? p.mode : 'none' }); });
      const routes = {};
      for (const s of R.displaySegments(t, {})) routes[s.key] = { key: s.key, mode: s.mode, status: 'routed', legalAccess: 'unverified', points: geo || [s.from, { lat: (s.from.lat + s.to.lat) / 2 + 0.01, lon: (s.from.lon + s.to.lon) / 2 }, s.to], km };
      const item = { ...window.mkRoute(local ? 'dev-9' : 'acc-1', 'Trasa testowa', 59.2), data: I.pack(t, routes) };
      window.__ntFake.allowUpdate = true;
      if (local) { window.__ntFake.routes[owner] = []; localStorage.setItem(window.NTLibraryData.ARCHIVE_KEYS[0], JSON.stringify({ version: 1, activeId: null, items: [item] })); } else window.__ntFake.routes[owner] = [item];
      for (const [k, v] of keys) if (v) localStorage.setItem(k, v); else localStorage.removeItem(k);
    }, [A.id, points, geometry, km, [[CONSENT, consent && 'granted'], [NOTICE, notice && 'accepted']], local]);
    const saved = () => page.evaluate((o) => window.__ntFake.routes[o][0].data, A.id), before = local ? null : await saved();
    const f = () => h.plannerFrame(page), click = (id) => f().evaluate((x) => document.getElementById(x).click(), id);
    const state = () => f().evaluate(() => {
      const q = (id) => document.getElementById(id), n = q('add-road-numbers');
      return { card: !q('road-numbers-card').hidden, run: !n.hidden && !n.disabled, label: n.textContent, stop: !q('cancel-road-numbers').hidden, info: q('road-numbers-status').textContent, status: q('auto-route-status').hidden ? '' : q('auto-route-status').textContent,
        km: q('drive-km').textContent.split(' OSM')[0], undo: !q('quick-undo').disabled, redo: !q('quick-redo').disabled, dirty: window.NTPlannerRouteState().dirty, signs: document.querySelectorAll('.nt-road-sign-box').length, recalc: q('route-button-label').textContent, prompt: q('sheet-prompt').textContent, budget: q('route-budget-status').textContent };
    });
    const until = async (fn, label, ms = 40000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(40); } throw new Error('nie doczekano: ' + label + ' ' + JSON.stringify(await state().catch(() => null))); };
    const openCard = async () => {
      if (local) { await page.evaluate(() => window.NTPlannerLibraryEntry.openRoute({ source: 'device', routeId: 'dev-9', owner: null })); }
      else { await h.openPanel(page); const card = '#nt-library-layer .lp__more[aria-label="Otwórz Trasa testowa"]'; await page.waitForSelector(card); await page.locator(card).click(); }
      await until(async () => { const s = await h.plannerState(page); return s && s.routeId === (local ? 'dev-9' : 'acc-1') && s.preview; }, 'podgląd');
    };
    await openCard(); const preview = await state();
    await f().evaluate(() => { window.__asked = []; window.confirm = (t) => { window.__asked.push(t); return window.__say !== false; }; });
    if (edit) { await click('toggle-trip-editor'); await until(async () => (await h.plannerState(page)).editing, 'edycja'); }
    const idle = async () => { await until(async () => !(await state()).stop, 'koniec'); return state(); };
    const add = async () => { await click('add-road-numbers'); return idle(); };
    const save = async () => { await f().evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Zapisz/.test(b.textContent.trim()) && !b.disabled && b.getClientRects().length && !b.closest('dialog')).click()); await until(async () => !(await h.plannerState(page)).dirty, 'zapis'); };
    return { context, page, f, sent, other, held, state, click, add, idle, saved, before, preview, until, save, openCard, shot: (n) => SHOTS && page.screenshot({ path: path.join(SHOTS, n + '.png') }) };
  }
  const signsOf = (data) => Object.values(data.routes).map((r) => (r.signs || []).map((s) => [s.t, s.refs.join(), s.from, s.to]));

  await check('prawdziwa trasa (604 punkty): numery dodane, trasa bez zmian, jeden krok Cofnij, zapis i ponowne otwarcie', async () => {
    const x = await open([GPX[0], P(GPX.at(-1).lat, GPX.at(-1).lon)], { geometry: GPX, km: 40.155 });
    assert.deepEqual([x.preview.card, x.preview.signs], [false, 0], 'podgląd bez przycisku'); let s = await x.state();
    assert.deepEqual([s.card, s.run, s.label, s.undo, s.dirty, x.sent.length], [true, true, 'Dodaj numery dróg', false, false, 0]); assert.match(s.info, /Odcinki bez numerów: 1\. .*: 6 z 6/);
    s = await x.add(); assert.equal(x.sent.length, 1); assert.deepEqual(x.other, [], 'bez przeliczania'); assert.equal(x.sent[0].body.encoded_polyline, gpx.shape, 'pełna geometria');
    assert.deepEqual([s.card, s.km, s.undo, s.dirty], [false, '40,2 km', true, true]); assert.ok(s.signs > 0); assert.match(s.status, /uzupełnione odcinki 1 z 1\. Przebieg bez zmian\. Wybierz Zapisz/);
    assert.deepEqual(await x.saved(), x.before, 'konto bez zmian do „Zapisz”');
    await x.click('quick-undo'); s = await x.state(); assert.deepEqual([s.signs, s.undo, s.dirty, s.card, s.run], [0, false, false, true, true], 'jeden Cofnij = stan początkowy');
    await x.click('quick-redo'); s = await x.state(); assert.ok(s.signs > 0); assert.deepEqual([s.card, s.dirty], [false, true]);
    await x.save(); const data = await x.saved(); assert.deepEqual(signsOf(data), [GPX_SIGNS]);
    assert.equal(strip(data.routes), strip(x.before.routes), 'geometria, dystans, tryb i status'); assert.deepEqual(data.trip, x.before.trip, 'punkty'); assert.equal(data.version, 2);
    await x.page.click('#nt-close-planner-btn'); await sleep(300); await x.openCard(); s = await x.state(); assert.ok(s.signs > 0, 'numery po ponownym otwarciu'); assert.deepEqual([s.dirty, x.sent.length], [false, 1]);
    await x.page.reload(); await x.page.waitForFunction(() => !!(window.__ntFake && window.NTPrivateRouteLibrary && window.LibraryPanel)); await h.signIn(x.page, A);
    await x.page.evaluate(([o, d]) => { window.__ntFake.routes[o] = [{ ...window.NTLibraryData && { id: 'acc-1', name: 'Trasa testowa', versionBase: 'acc-1', versionNumber: 2, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', manualGaps: [] }, data: d }]; }, [A.id, JSON.parse(JSON.stringify(data))]);
    await x.openCard(); assert.ok((await x.state()).signs > 0, 'numery po odświeżeniu strony'); await x.context.close();
  });
  await check('trasa mieszana, jeden odcinek niedopasowany: pieszy bez zapytania, błędny nietknięty, wynik 2 z 3, ponowienie tylko brakującego', async () => {
    const pts = [P(60, 15), P(60, 15.2), P(60.02, 15.2, 'walk'), P(60.02, 15.4), P(60.02, 15.6)], x = await open(pts, { answer: (n) => (n === 2 ? 'shift' : 'ok') });
    let s = await x.add(); assert.equal(x.sent.length, 3); assert.match(s.status, /uzupełnione odcinki 2 z 3.*Nieuzupełnione: 1.*nie pasuje/); assert.deepEqual([s.undo, s.card, s.run], [true, true, true]); assert.match(s.info, /bez numerów: 1/);
    s = await x.add(); assert.equal(x.sent.length, 4); assert.equal(x.sent[3].body.encoded_polyline, x.sent[1].body.encoded_polyline); assert.match(s.status, /1 z 1/); assert.equal(s.card, false); assert.deepEqual(x.other, []);
    await x.click('quick-undo'); await x.click('quick-undo'); s = await x.state(); assert.deepEqual([s.undo, s.dirty], [false, false], 'dwie operacje = dwa kroki'); await x.click('quick-redo'); await x.click('quick-redo');
    await x.save(); const d = await x.saved(); assert.deepEqual(signsOf(d).map((l) => l.length), [1, 0, 1, 1]); assert.equal(strip(d.routes), strip(x.before.routes)); assert.deepEqual(d.trip, x.before.trip); await x.context.close();
  });
  for (const [name, a, text] of [['inna geometria', 'shift', /nie pasuje/], ['luka w drogach', 'gap', /nie pasuje/], ['nieczytelna odpowiedź', 'junk', /Nieczytelna/], ['HTTP 400', 400, /HTTP 400/], ['HTTP 500', 500, /HTTP 500/], ['HTTP 429', 429, /429/], ['brak połączenia', 'net', /Błąd połączenia/]])
    await check('błąd (' + name + '): dane bez zmian, bez przeliczania, próba zużywa limit, ponowienie działa', async () => {
      const x = await open(line(1), { answer: (n) => (n === 1 ? a : 'ok') }); let s = await x.add();
      assert.deepEqual([s.undo, s.dirty, s.signs, s.km, s.run], [false, false, 0, '20,0 km', a !== 429 && a !== 'net']); assert.match(s.status, text); assert.match(s.status, /0 z 1.*pozostaje bez zmian/); assert.equal((await h.gate(x.page)).used, 1);
      if (a === 429 || a === 'net') { assert.match(s.info, /rzerwa/); await h.endPause(x.page); s = await x.state(); } assert.match(s.info, /5 z 6/); assert.match(s.budget, /5 z 6/);
      s = await x.add(); assert.match(s.status, /1 z 1/); assert.match(s.budget, /4 z 6/); assert.deepEqual([x.sent.length, x.other.length], [2, 0]); await x.context.close();
    });
  await check('limit czasu 25 s: trasa bez zmian, spóźniona odpowiedź bez skutku', async () => {
    const x = await open(line(1), { answer: () => 'hold' }); const t = Date.now(), s = await x.add(); assert.ok(Date.now() - t > 24000); assert.match(s.status, /Limit czasu/);
    await x.held[0](); await sleep(300); const e = await x.state(); assert.deepEqual([e.undo, e.dirty, e.signs], [false, false, 0]); await x.context.close();
  });
  await check('429 i brak połączenia w połowie: dalsze odcinki niewysłane, ukończony dostaje numery', async () => {
    for (const a of [429, 'net']) { const x = await open(line(3), { answer: (n) => (n === 2 ? a : 'ok') }); const s = await x.add(); assert.equal(x.sent.length, 2); assert.match(s.status, /1 z 3.*Nieuzupełnione: 1.*Niesprawdzone: 1.*rzerwa.* do \d\d:\d\d/); await x.context.close(); }
  });
  await check('„Anuluj” w trakcie drugiego zapytania: wynik pierwszego odrzucony, zero zmian, spóźniona odpowiedź bez skutku; ponowienie zachowuje odstęp', async () => {
    const x = await open(line(3), { answer: (n) => (n === 2 ? 'hold' : 'ok') }); await x.click('add-road-numbers'); await x.until(async () => x.held.length === 1, 'drugie zapytanie');
    let s = await x.state(); assert.deepEqual([s.stop, s.run, s.signs, s.dirty, s.recalc !== 'Obliczanie…'], [true, false, 0, false, true], 'wyniki tylko tymczasowe'); assert.match(s.info, /odcinek 2 z 3/); assert.equal(s.prompt, 'Dodawanie numerów dróg…'); await x.shot('numery_w_trakcie');
    await x.click('cancel-road-numbers'); s = await x.state(); assert.deepEqual([s.stop, s.run, s.signs, s.undo, s.dirty], [false, true, 0, false, false]); assert.match(s.status, /Anulowano.*bez zmian/); assert.match(s.budget, /4 z 6/, 'obie próby policzone');
    await x.held[0](); await sleep(2500); s = await x.state(); assert.deepEqual([x.sent.length, s.signs, s.undo, s.dirty], [2, 0, false, false]); assert.deepEqual(await x.saved(), x.before);
    const y = await open(line(1), { answer: (n) => (n === 1 ? 'hold' : 'ok') }); await y.click('add-road-numbers'); await y.until(async () => y.held.length === 1, 'zapytanie'); await y.click('cancel-road-numbers'); await y.click('add-road-numbers'); await sleep(2500); assert.equal(y.sent.length, 1, 'LIMIT-01A v5: po „Anuluj” bramka czeka na odpowiedź'); await y.held[0](); s = await y.idle();
    assert.match(s.status, /1 z 1/); assert.ok(y.sent[1].at - y.sent[0].at >= 1600, 'odstęp po anulowaniu ' + (y.sent[1].at - y.sent[0].at)); await x.context.close(); await y.context.close();
  });
  await check('„Anuluj” podczas przerwy między zapytaniami: następne nie wychodzi', async () => {
    const x = await open(line(2)); await x.click('add-road-numbers'); await x.until(async () => /odcinek 2 z 2/.test((await x.state()).info), 'przerwa'); await x.click('cancel-road-numbers'); await sleep(2200);
    const s = await x.state(); assert.deepEqual([x.sent.length, s.signs, s.undo], [1, 0, false]); assert.match(s.budget, /5 z 6/); await x.context.close();
  });
  await check('limit 6 i odstęp: 4 odcinki na operację, 6 prób łącznie z nieudanymi, potem blokada; licznik wspólny z przeliczaniem', async () => {
    const x = await open(line(7), { answer: (n) => (n % 2 ? 500 : 'ok') }); let s = await x.add(); assert.equal(x.sent.length, 4); assert.match(s.status, /2 z 7.*Niesprawdzone: 3/);
    s = await x.add(); assert.equal(x.sent.length, 6); assert.deepEqual([s.run, s.label], [false, 'Wykorzystano limit zapytań']); assert.match(s.status, /Wykorzystano limit/); assert.match(s.budget, /limit 6 zapytań/); assert.equal(s.recalc, 'Wykorzystano limit zapytań');
    await x.click('add-road-numbers'); await sleep(300); assert.equal(x.sent.length, 6); for (let i = 1; i < 6; i++) assert.ok(x.sent[i].at - x.sent[i - 1].at >= 1600, 'odstęp ' + (x.sent[i].at - x.sent[i - 1].at)); await x.context.close();
  });
  await check('wylogowanie, zmiana konta A→B→A i wycofanie zgody: przerwanie, spóźniona odpowiedź bez skutku', async () => {
    for (const how of ['out', 'aba', 'consent']) {
      const x = await open(line(2), { answer: () => 'hold' }); await x.click('add-road-numbers'); await x.until(async () => x.held.length === 1, 'zapytanie');
      if (how === 'out') await x.page.evaluate(() => window.__ntFake.signOutRemote());
      else if (how === 'aba') { await h.switchDirect(x.page, B); await h.switchDirect(x.page, A); }
      else await x.f().evaluate(() => { const c = document.getElementById('route-consent'); c.checked = false; c.dispatchEvent(new Event('change')); });
      await x.held[0](); await sleep(2300); assert.equal(x.sent.length, 1, how); assert.deepEqual(await x.saved(), x.before, how);
      if (how === 'consent') { const s = await x.state(); assert.deepEqual([s.stop, s.signs, s.undo, s.dirty], [false, 0, false, false]); assert.match(s.status, /zgoda/); }
      if (how === 'aba') { const s = await h.plannerState(x.page); assert.equal(s.routeId, null, 'trasa zamknięta'); }
      await x.context.close();
    }
  });
  await check('trasa lokalna (bez właściciela): A→B→A przerywa operację, trasa otwarta i bez zmian; numery da się dodać', async () => {
    const x = await open(line(1), { local: true, answer: (n) => (n === 1 ? 'hold' : 'ok') }); await x.click('add-road-numbers'); await x.until(async () => x.held.length === 1, 'zapytanie');
    await h.switchDirect(x.page, B); await h.switchDirect(x.page, A); await x.held[0](); await sleep(500); let s = await x.state();
    if (h.TERMS) { /* planer zamknął się przy zmianie konta: spóźniona odpowiedź nie trafia do czystego planera */ assert.deepEqual([(await h.plannerState(x.page)).routeId, s.stop, s.signs, s.dirty, x.sent.length], [null, false, 0, false, 1]); await x.context.close(); return; } assert.deepEqual([s.stop, s.signs, s.dirty, s.run], [false, 0, false, true]); assert.match(s.status, /konto/);
    s = await x.add(); assert.match(s.status, /1 z 1/); assert.ok(s.dirty); await x.context.close();
  });
  await check('zamknięcie planera w trakcie: anulowanie zamiast blokady, bez pytania o zapis; trasa bez zmian', async () => {
    const x = await open(line(1), { answer: () => 'hold' }); await x.click('add-road-numbers'); await x.until(async () => x.held.length === 1, 'zapytanie');
    await x.page.click('#nt-close-planner-btn'); await sleep(300); assert.equal(await x.page.evaluate(() => document.documentElement.classList.contains('nt-planner-open')), false, 'zamknięty');
    await x.held[0](); await sleep(300); const s = await x.state(); assert.deepEqual([s.stop, s.signs, s.undo, s.dirty], [false, 0, false, false]); await x.context.close();
  });
  await check('w trakcie operacji zmiana trasy jest zablokowana; po „Anuluj” i „Nowa trasa” spóźniona odpowiedź nic nie dodaje', async () => {
    const x = await open(line(1), { answer: () => 'hold' }); await x.click('add-road-numbers'); await x.until(async () => x.held.length === 1, 'zapytanie');
    for (const id of ['quick-new-trip', 'quick-undo', 'compute-routes', 'toggle-trip-editor', 'cancel-planning']) assert.ok(await x.f().evaluate((i) => document.getElementById(i).disabled, id), id + ' zablokowany');
    await x.click('cancel-road-numbers'); await x.click('quick-new-trip'); await x.held[0](); await sleep(400);
    assert.equal((await h.plannerState(x.page)).points, 0); assert.equal((await x.state()).signs, 0); await x.context.close();
  });
  await check('druga linia obrony: trasa zmieniona mimo blokad (wstrzyknięta zmiana punktu, trybu lub geometrii) = odpowiedź odrzucona', async () => {
    for (const how of ['punkt', 'tryb', 'geometria', 'inna trasa']) {
      const x = await open(line(1), { answer: () => 'hold', hook: true }); await x.click('add-road-numbers'); await x.until(async () => x.held.length === 1, 'zapytanie');
      await x.f().evaluate((k) => window.__ntTestChange(k), how); await x.held[0](); await x.idle(); const s = await x.state();
      assert.match(s.status, /Przerwano.*zmieniła się trasa/, how); assert.deepEqual([s.signs, s.undo], [0, false], how); assert.deepEqual(await x.saved(), x.before); await x.context.close();
    }
  });
  await check('zgoda: brak zgody lub internetu = zero zapytań; jednorazowe potwierdzenie pełnej geometrii; odmowa = zero zapytań', async () => {
    let x = await open(line(1), { consent: false }); await x.click('add-road-numbers'); await sleep(200); let s = await x.state(); assert.equal(x.sent.length, 0); assert.match(s.status, /wymagają zgody/); await x.context.close();
    x = await open(line(1)); await x.context.setOffline(true); await x.click('add-road-numbers'); await sleep(200); s = await x.state(); assert.equal(x.sent.length, 0); assert.match(s.status, /Brak internetu/); assert.match(s.budget, /6 z 6/); await x.context.close();
    x = await open(line(2), { notice: false, answer: (n) => (n === 1 ? 500 : 'ok') }); await x.f().evaluate(() => { window.__say = false; }); await x.click('add-road-numbers'); await sleep(200); s = await x.state(); assert.deepEqual([x.sent.length, s.stop], [0, false]);
    await x.f().evaluate(() => { window.__say = true; }); await x.add(); await x.add(); const asked = await x.f().evaluate(() => window.__asked); assert.equal(asked.length, 2, 'odmowa + jedno potwierdzenie'); assert.match(asked[0], /Pełna geometria.*cały przebieg trasy.*Valhalla\/FOSSGIS/s); await x.context.close();
  });
  await check('drogi bez numerów: komunikat, brak zmian i historii, przycisk znika; odcinek ponad 100 km w linii prostej też działa', async () => {
    let x = await open(line(1), { answer: () => 'none' }), s = await x.add(); assert.match(s.status, /Bez numerów w danych OSM: 1/); assert.deepEqual([s.card, s.undo, s.dirty], [false, false, false]); await x.context.close();
    x = await open([P(60, 15), P(61.5, 15)]); s = await x.state(); assert.deepEqual([s.card, s.run], [true, true]); s = await x.add(); assert.match(s.status, /1 z 1/); await x.context.close();
  });
  await check('telefon 360×740: przyciski min. 44 px, bez przewijania w poziomie; dotyk uruchamia i anuluje', async () => {
    const x = await open([GPX[0], P(GPX.at(-1).lat, GPX.at(-1).lon)], { geometry: GPX, km: 40.155, answer: (n) => (n === 1 ? 'hold' : 'ok'), view: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } });
    await x.f().evaluate(() => { const q = (i) => document.getElementById(i); if (q('planner-sheet').dataset.sheet !== 'expanded') q('sheet-handle').click(); q('road-numbers-card').open = true; }); await sleep(500);
    for (const id of ['add-road-numbers', 'cancel-road-numbers']) { const b = x.f().locator('#' + id); await b.scrollIntoViewIfNeeded(); const box = await b.boundingBox(); assert.ok(box && box.height >= 44 && box.x >= 0 && box.x + box.width <= 360, id + JSON.stringify(box)); await x.shot('telefon_' + id); await b.tap(); await x.until(async () => (await x.state()).stop === (id === 'add-road-numbers'), id); }
    await x.held[0](); await x.click('add-road-numbers'); await x.idle(); await sleep(300); await x.shot('telefon_wynik'); await x.context.close();
  });
  await check('brak modułu road-numbers.js: planer działa, przycisku nie ma', async () => {
    const x = await open(line(1), { edit: false }); await x.context.addInitScript(() => Object.defineProperty(window, 'NordicRoadNumbers', { get: () => undefined, set() {} })); await x.f().evaluate(() => location.reload()); await sleep(1500);
    assert.equal(await x.f().evaluate(() => document.getElementById('road-numbers-card').hidden && !!window.NTPlannerRouteState()), true); await x.context.close();
  });
  assert.deepEqual(h.errors, [], 'błędy strony');
  console.log('ROADREF-02: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · błędy JS: ' + h.errors.length);
  await browser.close(); process.exit(passed === total ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
