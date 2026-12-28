'use strict';
// ROUTE-01: „Przelicz ponownie” w PRAWDZIWYM index.html + planner.html (Chromium). Serwer tras zastępuje makieta.
// Uruchomienie z katalogu repozytorium:  node scripts/route01_recalculate_chromium_check.cjs
// Wymaga playwright i Leaflet (LEAFLET_DIR) jak scripts/nt_app_harness.cjs. Opcjonalnie CHROME_PATH.
// Punkty są sztuczne. Żadne zapytanie nie wychodzi do sieci.
const assert = require('node:assert/strict');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
const { encode } = require('../staging-account-edit-preview-20261204/planner-road-audit.js');
const R = require('../staging-trips/routing-core.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CONSENT = 'nt-account-edit-preview-20261204:nt-staging-routing-consent-v1';
const OPTION = { auto: { disable_hierarchy_pruning: true } };
let passed = 0, total = 0;
const P = (lat, lon, mode = 'drive') => ({ lat, lon, mode });
// Trasa z n odcinkami samochodowymi, każdy po ok. 12 km.
const line = (n) => Array.from({ length: n + 1 }, (_, i) => P(60, 15 + i * 0.22));

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  async function check(name, fn) {
    total++;
    try { await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 90000))]); passed++; console.log('PASS: ' + name); }
    catch (e) { console.log('FAIL: ' + name + '\n  ' + (e.stack || e)); }
  }
  // Otwiera zapisaną trasę z konta. answer(nr, treść) → 'ok' | 'same' | 'warn' | 'hold' | kod HTTP.
  async function open(points, { answer = () => 'ok', view = {}, edit = true, consent = true } = {}) {
    const { context, page } = await h.newApp(view);
    const sent = [];
    await context.route('https://valhalla1.openstreetmap.de/**', async (route) => {
      const req = route.request(), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const body = JSON.parse(req.postData()); sent.push(body);
      const a = answer(sent.length, body);
      if (a === 'hold') return; // brak odpowiedzi: zadziała limit 14 s w planerze
      if (typeof a === 'number') return route.fulfill({ status: a, headers, body: 'x' });
      const [f, t] = body.locations, mid = (a === 'same' ? 0.01 : -0.02);
      const shape = encode([f, { lat: (f.lat + t.lat) / 2 + mid, lon: (f.lon + t.lon) / 2 }, t], R);
      return route.fulfill({ status: 200, headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ trip: { summary: { length: a === 'same' ? 20 : 10, time: 600 }, legs: [{ shape }] }, ...(a === 'warn' ? { warnings: [{ code: 205, text: 'ignored' }] } : {}) }) });
    });
    await h.signIn(page, A);
    await page.evaluate(([owner, pts, key, ok]) => {
      const M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
      let t = M.renameTrip(M.emptyTrip(), 'Trasa testowa');
      pts.forEach((p, i) => { t = M.add(t, { lat: p.lat, lon: p.lon, name: 'P' + (i + 1), kind: i === 0 ? 'start' : i === pts.length - 1 ? 'finish' : 'stop', mode: i ? p.mode : 'none' }); });
      const routes = {};
      for (const s of R.displaySegments(t, {})) routes[s.key] = { key: s.key, mode: s.mode, status: 'routed', legalAccess: 'unverified', points: [s.from, { lat: (s.from.lat + s.to.lat) / 2 + 0.01, lon: (s.from.lon + s.to.lon) / 2 }, s.to], km: 20 };
      const base = window.mkRoute('acc-1', 'Trasa testowa', 59.2);
      window.__ntFake.routes[owner] = [{ ...base, data: I.pack(t, routes) }];
      if (ok) localStorage.setItem(key, 'granted'); else localStorage.removeItem(key);
    }, [A.id, points, CONSENT, consent]);
    const saved = () => page.evaluate((o) => JSON.stringify(window.__ntFake.routes[o][0]), A.id);
    const before = await saved();
    await h.openPanel(page);
    const card = '#nt-library-layer .lp__more[aria-label="Otwórz Trasa testowa"]';
    await page.waitForSelector(card); await page.locator(card).click();
    const f = () => h.plannerFrame(page);
    const until = async (fn, label, ms = 40000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(60); } throw new Error('nie doczekano: ' + label + ' ' + JSON.stringify(await state().catch(() => null))); };
    const state = () => f().evaluate(() => {
      const q = (id) => document.getElementById(id), b = q('compute-routes');
      return { section: !q('route-compute-options').hidden, enabled: !b.disabled, label: q('route-button-label').textContent, km: q('drive-km').textContent.split(' OSM')[0], walk: q('walk-km').textContent.split(' OSM')[0],
        status: q('auto-route-status').textContent, undo: !q('quick-undo').disabled, redo: !q('quick-redo').disabled, budget: q('route-budget-status').textContent, dirty: window.NTPlannerRouteState().dirty };
    });
    const click = (id) => f().evaluate((x) => document.getElementById(x).click(), id);
    await until(async () => { const s = await h.plannerState(page); return s && s.routeId === 'acc-1' && s.preview; }, 'podgląd');
    const preview = await state();
    if (edit) { await f().evaluate(() => { window.confirm = () => true; }); await click('toggle-trip-editor'); await until(async () => (await h.plannerState(page)).editing, 'edycja'); }
    const recalc = async () => { await click('compute-routes'); await until(async () => (await state()).label === 'Obliczanie…', 'start'); await until(async () => (await state()).label !== 'Obliczanie…', 'koniec'); return state(); };
    return { context, page, f, sent, state, click, recalc, saved, before, preview, until };
  }

  await check('zapisana trasa: podgląd bez przycisku i zapytań; edycja → przeliczenie, Cofnij, Ponów, zapis bez zmian do „Zapisz”', async () => {
    const x = await open(line(1));
    assert.equal(x.preview.section, false); assert.equal(x.preview.km, '20,0 km');
    let s = await x.state();
    assert.deepEqual([s.section, s.enabled, s.label, s.undo, x.sent.length], [true, true, 'Przelicz ponownie', false, 0]);
    s = await x.recalc();
    assert.equal(x.sent.length, 1); assert.deepEqual(x.sent[0].costing_options, OPTION); assert.doesNotMatch(JSON.stringify(x.sent), /shortest/);
    assert.deepEqual([s.km, s.section, s.undo, s.dirty], ['10,0 km', false, true, true]); assert.match(s.status, /Trasa przeliczona/);
    assert.equal(await x.saved(), x.before, 'zapis na koncie bez zmian');
    await x.click('quick-undo'); s = await x.state();
    assert.deepEqual([s.km, s.section, s.enabled, s.label, s.redo, s.dirty], ['20,0 km', true, true, 'Przelicz ponownie', true, false], 'Cofnij: przebieg i dostępność');
    await x.click('quick-redo'); s = await x.state();
    assert.deepEqual([s.km, s.section], ['10,0 km', false], 'Ponów');
    await x.click('quick-undo'); s = await x.recalc();
    assert.deepEqual([x.sent.length, s.km, s.section], [2, '10,0 km', false], 'po Cofnij wysyła nowe zapytanie');
    await x.context.close();
  });
  await check('„Zapisz” utrwala nowy przebieg w dotychczasowym formacie', async () => {
    const x = await open(line(1)); await x.recalc();
    await x.page.evaluate(() => { window.__ntFake.allowUpdate = true; });
    await x.f().evaluate(() => document.getElementById('save-route-form').querySelector('[type=submit]') && [...document.querySelectorAll('button')].find((b) => /^Zapisz/.test(b.textContent.trim()) && !b.disabled && b.getClientRects().length && !b.closest('dialog')).click());
    // Zapis istniejącej trasy z konta nie wymaga okna nazwy.
    await x.until(async () => (await x.saved()) !== x.before, 'zapis');
    const old = JSON.parse(x.before), now = JSON.parse(await x.saved()), key = Object.keys(old.data.routes)[0];
    assert.deepEqual(Object.keys(now.data.routes), [key]); assert.equal(now.data.routes[key].km, 10);
    assert.deepEqual(Object.keys(now.data.routes[key]).sort(), Object.keys(old.data.routes[key]).sort()); assert.equal(now.data.version, 2);
    await x.context.close();
  });
  // LIMIT-01A: po 429 obowiązuje wspólna pauza, więc ponowienie jest możliwe dopiero po jej końcu.
  for (const [name, answer, text] of [['HTTP 500', 500, /HTTP 500/], ['limit serwera 429', 429, /429/], ['limit czasu 14 s', 'hold', /Limit czasu/]]) {
    await check(name + ': stary przebieg zostaje, odcinek nieoznaczony, historia bez zmian, ponowienie działa', async () => {
      const x = await open(line(1), { answer: (n) => (n === 1 ? answer : 'ok') });
      let s = await x.recalc();
      assert.deepEqual([s.km, s.section, s.enabled, s.undo, s.dirty], ['20,0 km', true, answer === 500, false, false]);
      assert.match(s.status, text); assert.match(s.status, /Dotychczasowy przebieg pozostaje bez zmian/);
      if (answer === 429) { assert.equal(s.label, 'Przerwa w zapytaniach'); await h.endPause(x.page); }
      if (answer === 'hold') { assert.equal(s.label, 'Wysyłanie wstrzymane'); assert.match(s.status, /wysyłanie jest wstrzymane/); await h.gate(x.page, { unknown: false, probeAt: 0 }); } // LIMIT-01A v5: limit czasu = stan nieznany
      s = await x.recalc(); assert.deepEqual([s.km, s.section, x.sent.length], ['10,0 km', false, 2]);
      await x.context.close();
    });
  }
  await check('częściowy błąd: tylko nieudany odcinek pozostaje do przeliczenia; jeden krok Cofnij', async () => {
    const x = await open(line(3), { answer: (n) => (n === 2 ? 500 : 'ok') });
    let s = await x.recalc();
    assert.equal(x.sent.length, 3); assert.equal(s.km, '40,0 km'); assert.equal(s.enabled, true); assert.match(s.status, /2 z 3/);
    s = await x.recalc();
    assert.equal(x.sent.length, 4); assert.deepEqual(x.sent[3].locations, x.sent[1].locations, 'ponownie tylko nieudany odcinek'); assert.deepEqual([s.km, s.section], ['30,0 km', false]);
    await x.click('quick-undo'); assert.deepEqual([(await x.state()).km, (await x.state()).section], ['40,0 km', true]);
    await x.click('quick-undo'); s = await x.state(); assert.deepEqual([s.km, s.section, s.dirty], ['60,0 km', true, false]);
    await x.context.close();
  });
  await check('429 w połowie: przerwanie, dalsze odcinki nieoznaczone', async () => {
    const x = await open(line(3), { answer: (n) => (n === 2 ? 429 : 'ok') });
    let s = await x.recalc(); assert.equal(x.sent.length, 2); assert.equal(s.km, '50,0 km'); assert.match(s.status, /1 z 3.*429/); await h.endPause(x.page);
    s = await x.recalc(); assert.equal(x.sent.length, 4); assert.deepEqual([s.km, s.section], ['30,0 km', false]);
    await x.context.close();
  });
  await check('limity: 4 odcinki na obliczenie, 6 zapytań na sesję; pominięte zachowują przebieg i nie są oznaczone', async () => {
    const x = await open(line(7));
    let s = await x.recalc(); assert.equal(x.sent.length, 4); assert.equal(s.km, '100,0 km'); assert.equal(s.enabled, true); assert.match(s.status, /4 z 7.*dokończyć/);
    s = await x.recalc(); assert.equal(x.sent.length, 6); assert.equal(s.km, '80,0 km');
    assert.deepEqual([s.section, s.enabled, s.label], [true, false, 'Wykorzystano limit zapytań'], 'ostatni odcinek nadal nieprzeliczony'); assert.match(s.status, /2 z 3.*limit 6 zapytań\. Odnowienie o/);
    assert.equal(new Set(x.sent.map((b) => JSON.stringify(b.locations))).size, 6, 'bez powtórzeń');
    await x.context.close();
  });
  await check('trasa mieszana: pieszo i powyżej 100 km bez zapytań i bez zmian', async () => {
    const x = await open([P(60, 15), P(60, 15.2), P(60.02, 15.2, 'walk'), P(61.5, 15.2)]);
    let s = await x.state(); assert.deepEqual([s.km, s.walk, s.enabled], ['40,0 km', '20,0 km', true]);
    s = await x.recalc(); assert.equal(x.sent.length, 1); assert.equal(x.sent[0].costing, 'auto');
    assert.deepEqual([s.km, s.walk, s.section], ['30,0 km', '20,0 km', false]);
    await x.context.close();
    const y = await open([P(60, 15), P(61.5, 15)]); assert.equal((await y.state()).section, false, 'sam odcinek > 100 km'); await y.context.close();
  });
  await check('ostrzeżenie 205: trasa przyjęta, bez komunikatu i ponawiania', async () => {
    const x = await open(line(1), { answer: () => 'warn' });
    const s = await x.recalc(); await sleep(2000);
    assert.equal(x.sent.length, 1); assert.deepEqual([s.km, s.section], ['10,0 km', false]); assert.doesNotMatch(s.status, /205|pomini|ostrzeż/i);
    await x.context.close();
  });
  await check('identyczny przebieg: komunikat „bez zmian”; Cofnij przywraca dostępność przeliczenia', async () => {
    const x = await open(line(1), { answer: () => 'same' });
    let s = await x.recalc(); assert.deepEqual([s.km, s.section, s.dirty], ['20,0 km', false, false]); assert.match(s.status, /Przebieg bez zmian/);
    await x.click('quick-undo'); s = await x.state(); assert.deepEqual([s.section, s.enabled], [true, true]);
    await x.context.close();
  });
  await check('usunięcie punktu: automatycznie liczony tylko nowy odcinek (z opcją), stare dopiero na żądanie', async () => {
    const x = await open(line(3));
    await x.f().evaluate(() => { const li = document.querySelectorAll('#points > li')[1]; [...li.querySelectorAll('button')].find((b) => /Edytuj/i.test(b.textContent + (b.getAttribute('aria-label') || ''))).click(); });
    await x.click('delete-point');
    await x.until(async () => x.sent.length === 1 && (await x.state()).label !== 'Obliczanie…', 'nowy odcinek'); await sleep(2200);
    assert.equal(x.sent.length, 1); assert.deepEqual(x.sent[0].costing_options, OPTION);
    let s = await x.state(); assert.deepEqual([s.km, s.enabled, s.label], ['30,0 km', true, 'Przelicz ponownie']);
    s = await x.recalc(); assert.equal(x.sent.length, 2, 'tylko stary odcinek'); assert.deepEqual([s.km, s.section], ['20,0 km', false]);
    await x.context.close();
  });
  await check('brak zgody lub internetu: zero zapytań, przebieg bez zmian', async () => {
    const x = await open(line(1), { consent: false });
    await x.click('compute-routes'); await sleep(200); let s = await x.state();
    assert.deepEqual([x.sent.length, s.km, s.enabled, s.undo], [0, '20,0 km', true, false]); assert.match(s.status, /Obliczenia online/);
    await x.context.close();
    const y = await open(line(1)); await y.context.setOffline(true); await y.click('compute-routes'); await sleep(200); s = await y.state();
    assert.deepEqual([y.sent.length, s.km, s.enabled], [0, '20,0 km', true]); assert.match(s.status, /Brak internetu/);
    await y.context.close();
  });
  await check('wylogowanie w trakcie: spóźniona odpowiedź nie zmienia planera ani zapisu', async () => {
    const x = await open(line(2), { answer: () => 'hold' });
    await x.click('compute-routes'); await x.until(async () => x.sent.length === 1, 'zapytanie');
    await x.page.evaluate(() => window.__ntFake.signOutRemote()); await sleep(15000);
    assert.equal(x.sent.length, 1); assert.equal(await x.saved(), x.before);
    await x.context.close();
  });
  await check('telefon 360×740: przycisk widoczny, min. 44 px, bez przewijania w poziomie', async () => {
    const x = await open(line(1), { view: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true } });
    await x.f().evaluate(() => { const q = (i) => document.getElementById(i); if (q('planner-sheet').dataset.sheet !== 'expanded') q('sheet-handle').click(); q('route-compute-options').open = true; });
    await sleep(500);
    const b = x.f().locator('#compute-routes'); await b.scrollIntoViewIfNeeded(); const box = await b.boundingBox();
    assert.ok(box && box.height >= 44 && box.x >= 0 && box.x + box.width <= 360, JSON.stringify(box));
    if (process.env.SHOT) await x.page.screenshot({ path: process.env.SHOT });
    await b.tap(); await x.until(async () => (await x.state()).km === '10,0 km', 'przeliczenie');
    await x.context.close();
  });
  assert.deepEqual(h.errors, [], 'błędy strony');
  await browser.close();
  console.log('ROUTE-01 Chromium: ' + passed + '/' + total + ' PASS');
  process.exit(passed === total ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
