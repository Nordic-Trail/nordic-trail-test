'use strict';
// Etap 4c: bezpośrednie otwieranie konkretnej trasy z panelu „Moje trasy” w PRAWDZIWYM index.html + planner.html (Chromium).
// Uruchomienie z katalogu repozytorium:
//   node scripts/route_open_chromium_check.cjs
// Wymaga playwright i lokalnej kopii Leaflet 1.9.4 (jak scripts/library_integration_chromium_check.cjs).
// Środowisko: scripts/nt_app_harness.cjs (strona z dysku, makieta Supabase, blokada sieci).
// Zapis na koncie (update z revision) jest włączany tylko w kontroli revision i działa wyłącznie w makiecie.
const assert = require('node:assert/strict');
const { chromium, createHarness, A, B } = require('./nt_app_harness.cjs');

const ARCHIVE_KEY = 'nt-account-edit-preview-20261204:nt-integrated-preview-named-trips-20261123-v1';
const WORKING_KEY = 'nt-account-edit-preview-20261204:nt-integrated-working-draft-v1';

let passed = 0;
const TOTAL = 20;
async function check(name, fn) {
  await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 45000))]);
  passed++; console.log('PASS: ' + name);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  const { newApp, signIn, switchDirect, openPanel, layerOpen, plannerFrame, plannerState, errors, foreign } = h;

  // ---------- pomocnicze ----------
  async function setup(options) {
    const app = await newApp(options);
    const { page } = app;
    await signIn(page, A);
    await page.evaluate(({ a, key }) => {
      window.__ntFake.routes[a] = [window.mkRoute('acc-1', 'Konto Kungsleden', 59.2), window.mkRoute('shared-1', 'Wspólna konto', 59.3)];
      localStorage.setItem(key, JSON.stringify({ version: 1, activeId: null, items: [
        window.mkRoute('dev-1', 'Gnesta pętla lokalna', 59.05), window.mkRoute('shared-1', 'Wspólna lokalna', 59.07)] }));
      window.storageCalls.length = 0;
    }, { a: A.id, key: ARCHIVE_KEY });
    return app;
  }
  const frame = (page) => plannerFrame(page);
  async function waitState(page, pred, label, timeout = 15000) {
    let st = null;
    const end = Date.now() + timeout;
    while (Date.now() < end) { st = await plannerState(page); if (st && pred(st)) return st; await sleep(80); }
    throw new Error((label || 'stan planera') + ': ' + JSON.stringify(st));
  }
  async function closePlanner(page) {
    await page.evaluate(() => { if (!document.getElementById('nt-integrated-route-overlay').hidden) document.getElementById('nt-close-planner-btn').click(); });
    await page.waitForFunction(() => document.getElementById('nt-integrated-route-overlay').hidden);
  }
  async function clickCard(page, name) {
    await openPanel(page);
    await page.waitForSelector('#nt-library-layer .lp__name');
    await page.locator('#nt-library-layer .lp__more[aria-label="Otwórz ' + name + '"]').click();
    await page.waitForFunction(() => !document.getElementById('nt-integrated-route-overlay').hidden);
  }
  // Zapisy do localStorage wykonane przez planer (ramka ma własne Storage.prototype).
  async function trackPlannerStorage(page) {
    await frame(page).evaluate(() => {
      if (window.__tracked) return; window.__tracked = true;
      const orig = { set: Storage.prototype.setItem, remove: Storage.prototype.removeItem };
      Storage.prototype.setItem = function (k) { window.parent.storageCalls.push('set:' + k); return orig.set.apply(this, arguments); };
      Storage.prototype.removeItem = function (k) { window.parent.storageCalls.push('remove:' + k); return orig.remove.apply(this, arguments); };
    });
  }
  const archive = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), ARCHIVE_KEY);
  const archiveWrites = (page) => page.evaluate((key) => window.storageCalls.filter((c) => c === 'set:' + key).length, ARCHIVE_KEY);
  const resetCalls = (page) => page.evaluate(() => { window.storageCalls.length = 0; });
  // Okno potwierdzenia w planerze: odpowiedź ustawiona przez test (zamiast natywnego okna), z zapisem treści pytań.
  const setConfirm = (page, answer, sideEffect) => frame(page).evaluate(({ answer, sideEffect }) => {
    window.__asked = [];
    window.confirm = (m) => { window.__asked.push(m); if (sideEffect) (0, eval)(sideEffect); return answer; };
  }, { answer, sideEffect: sideEffect || null });
  const asked = (page) => frame(page).evaluate(() => window.__asked || []);
  const direct = (page, req) => page.evaluate((r) => window.NTPlannerLibraryEntry.openRoute(r), req);

  // ================= Aplikacja 1: podgląd, revision, trasy lokalne =================
  let { context, page } = await setup();

  await check('1. trasa z konta otwiera się bezpośrednio w trybie podglądu; treść i revision pobrane świeżo', async () => {
    await openPanel(page);
    await page.waitForSelector('#nt-library-layer .lp__name');
    // Po wczytaniu listy trasa zmienia się na serwerze (np. inne urządzenie): planer ma pobrać aktualną wersję.
    await page.evaluate((a) => {
      const list = window.__ntFake.routes[a];
      list[0] = window.mkRoute('acc-1', 'Konto Kungsleden (nowsza wersja)', 59.21);
      window.__ntFake.bump(a, 'acc-1');
    }, A.id);
    await page.locator('#nt-library-layer .lp__more[aria-label="Otwórz Konto Kungsleden"]').click();
    assert.equal(await layerOpen(page), false);
    const st = await waitState(page, (s) => s.routeId === 'acc-1', 'otwarcie trasy z konta');
    assert.equal(st.source, 'account'); assert.equal(st.preview, true); assert.equal(st.editing, false);
    assert.equal(st.name, 'Konto Kungsleden (nowsza wersja)', 'świeża treść, nie dane z listy panelu');
    assert.equal(st.editLabel, 'Edytuj'); assert.equal(st.sheetPreview, 'true'); assert.equal(st.tripsOpen, false);
    const surfaces = await frame(page).evaluate(() => {
      const cs = sel => getComputedStyle(document.querySelector(sel));
      return { panel: cs('#planner-sheet').backgroundColor, card: cs('#trip-edit-section').backgroundColor,
        edge: cs('#trip-edit-section').borderTopColor, shadow: cs('#trip-edit-section').boxShadow,
        dialog: cs('#save-dialog').backgroundColor, search: cs('#nt-plan-search-box').backgroundColor };
    });
    assert.equal(surfaces.panel, 'rgba(9, 24, 17, 0.43)');
    assert.equal(surfaces.card, 'rgba(38, 57, 51, 0.6)');
    assert.equal(surfaces.edge, 'rgba(195, 211, 200, 0.48)');
    assert.equal(surfaces.shadow, 'none'); assert.equal(surfaces.dialog, 'rgb(67, 91, 85)');
    assert.equal(surfaces.search, surfaces.panel);
    assert.deepEqual(await page.evaluate(() => window.__ntFake.getCalls), [A.id + '|acc-1']);
    await trackPlannerStorage(page);
  });

  await check('2. podgląd: brak zmian trasy (mapa, czyszczenie, punkty), ale mapa i eksport GPX działają', async () => {
    const before = await plannerState(page);
    const f = frame(page);
    await f.evaluate(() => { for (const id of ['clear-routes', 'quick-undo', 'quick-done']) document.getElementById(id)?.click(); });
    const box = await f.locator('#map').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
    await sleep(400);
    const after = await plannerState(page);
    assert.equal(after.waypoints, before.waypoints, 'punkty bez zmian'); assert.equal(after.dirty, false); assert.equal(after.preview, true);
    await f.locator('.leaflet-control-zoom-in').click(); // mapa nadal dostępna
    const download = page.waitForEvent('download', { timeout: 8000 });
    await f.evaluate(() => document.getElementById('export-gpx').click());
    const file = await download;
    assert.match(file.suggestedFilename(), /\.gpx$/);
    const fs = require('node:fs');
    const xml = fs.readFileSync(await file.path(), 'utf8');
    assert.match(xml, /<gpx[\s>]/); assert.match(xml, /<trkpt /);
    assert.equal((await plannerState(page)).dirty, false, 'eksport nie zmienia trasy');
  });

  await check('3. „Edytuj” (konto) i zapis z revision z chwili otwarcia: konflikt wersji nie nadpisuje trasy', async () => {
    const f = frame(page);
    await f.locator('#toggle-trip-editor').click();
    let st = await waitState(page, (s) => s.preview === false, 'Edytuj');
    assert.equal(st.source, 'account'); assert.equal(st.editing, true);
    const revAtOpen = await page.evaluate((a) => window.__ntFake.rev(a, 'acc-1'), A.id);
    await page.evaluate((a) => { window.__ntFake.allowUpdate = true; window.__ntFake.bump(a, 'acc-1'); }, A.id); // zmiana z innego urządzenia
    const serverBefore = await page.evaluate((a) => JSON.stringify(window.__ntFake.routes[a][0]), A.id);
    await f.evaluate(() => { document.getElementById('save-route-name').value = 'Moja zmiana'; document.getElementById('save-route-form').requestSubmit(); });
    await f.waitForFunction(() => document.getElementById('account-conflict-dialog').open);
    const upd = await page.evaluate(() => window.__ntFake.updates);
    assert.equal(upd.length, 1); assert.equal(upd[0].revision, revAtOpen, 'zapis z revision z chwili otwarcia');
    assert.equal(await page.evaluate((a) => JSON.stringify(window.__ntFake.routes[a][0]), A.id), serverBefore, 'trasa na koncie nie została nadpisana');
    await f.evaluate(() => document.getElementById('account-conflict-cancel').click());
    // Aktualna wersja: ponowne otwarcie z panelu pobiera nową revision, a zapis się udaje.
    await setConfirm(page, true);
    await closePlannerAllowingDiscard(page);
    await clickCard(page, 'Konto Kungsleden (nowsza wersja)');
    await waitState(page, (s) => s.routeId === 'acc-1' && s.preview === true, 'ponowne otwarcie');
    const revNow = await page.evaluate((a) => window.__ntFake.rev(a, 'acc-1'), A.id);
    await frame(page).locator('#toggle-trip-editor').click();
    await waitState(page, (s) => s.preview === false, 'Edytuj 2');
    await frame(page).evaluate(() => { document.getElementById('save-route-name').value = 'Konto Kungsleden zapisane'; document.getElementById('save-route-form').requestSubmit(); });
    await page.waitForFunction((a) => window.__ntFake.routes[a][0].name === 'Konto Kungsleden zapisane', A.id);
    const upd2 = await page.evaluate(() => window.__ntFake.updates);
    assert.equal(upd2[1].revision, revNow);
    await page.evaluate(() => { window.__ntFake.allowUpdate = false; });
  });

  async function closePlannerAllowingDiscard(p) {
    await p.evaluate(() => document.getElementById('nt-close-planner-btn').click());
    await sleep(200);
    const f = frame(p);
    if (await f.evaluate(() => document.getElementById('unsaved-exit-dialog').open)) await f.evaluate(() => document.getElementById('unsaved-exit-discard').click());
    await p.waitForFunction(() => document.getElementById('nt-integrated-route-overlay').hidden);
  }

  await check('4. trasa lokalna: prawdziwy podgląd bez właściciela; activeId zapisany raz, trasy bez zmian; „Edytuj” zostaje lokalnie', async () => {
    await closePlannerAllowingDiscard(page);
    const items = JSON.stringify((await archive(page)).items);
    await resetCalls(page);
    const writes = await page.evaluate(() => window.__ntFake.writes.length);
    await clickCard(page, 'Gnesta pętla lokalna');
    let st = await waitState(page, (s) => s.routeId === 'dev-1', 'otwarcie lokalnej');
    assert.equal(st.source, 'device', 'bez właściciela'); assert.equal(st.preview, true); assert.equal(st.sheetPreview, 'true'); assert.equal(st.editLabel, 'Edytuj');
    const a = await archive(page);
    assert.equal(a.activeId, 'dev-1'); assert.equal(JSON.stringify(a.items), items, 'trasy lokalne bez zmian');
    assert.equal(await archiveWrites(page), 1, 'jeden zapis (activeId)');
    // Podgląd lokalny blokuje zmiany tak samo jak podgląd trasy z konta.
    const before = st.waypoints;
    await frame(page).evaluate(() => document.getElementById('clear-routes').click());
    const box = await frame(page).locator('#map').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
    await sleep(300);
    st = await plannerState(page);
    assert.equal(st.waypoints, before); assert.equal(st.dirty, false);
    await frame(page).locator('#toggle-trip-editor').click();
    st = await waitState(page, (s) => s.preview === false, 'Edytuj lokalnie');
    assert.equal(st.source, 'device', 'po „Edytuj” trasa nadal nie ma właściciela'); assert.equal(st.editing, true);
    assert.equal(await page.evaluate(() => window.__ntFake.writes.length), writes, 'brak zapisów do Supabase');
  });

  await check('5. to samo ID lokalnie i na koncie: o źródle decyduje sekcja, nie ID', async () => {
    await closePlannerAllowingDiscard(page);
    await clickCard(page, 'Wspólna lokalna');
    let st = await waitState(page, (s) => s.routeId === 'shared-1', 'wspólna lokalna');
    assert.equal(st.source, 'device'); assert.equal(st.name, 'Wspólna lokalna');
    await closePlanner(page);
    await clickCard(page, 'Wspólna konto');
    st = await waitState(page, (s) => s.routeId === 'shared-1' && s.source === 'account', 'wspólna konto');
    assert.equal(st.name, 'Wspólna konto'); assert.equal(st.preview, true);
    await closePlanner(page);
  });

  await check('6. lista tras w planerze działa jak dawniej (lokalna „Otwórz” bez podglądu, konto „Otwórz” w podglądzie)', async () => {
    await page.evaluate(() => window.NTPlannerLibraryEntry.open('local'));
    await frame(page).waitForFunction(() => document.getElementById('trips-dialog').open);
    await frame(page).locator('#named-routes-list li').filter({ hasText: 'Gnesta pętla lokalna' }).locator('.nt-route-open').click();
    let st = await waitState(page, (s) => s.routeId === 'dev-1', 'lista lokalna');
    assert.equal(st.preview, false); assert.equal(st.source, 'device');
    await closePlanner(page);
  });

  await context.close();

  // ================= Aplikacja 2: sesja i unieważnianie =================
  ({ context, page } = await setup());

  async function heldOpen(name) {
    await page.evaluate(() => { window.__ntFake.holdGet = true; });
    const n = await page.evaluate(() => window.__ntFake.getHolds.length);
    await clickCard(page, name);
    await page.waitForFunction((k) => window.__ntFake.getHolds.length === k + 1, n);
  }
  const release = async () => { await page.evaluate(() => { window.__ntFake.holdGet = false; window.__ntFake.releaseGet(); }); await sleep(500); };

  await check('7. zmiana konta A → B w trakcie pobierania: trasa poprzedniego konta nie zostaje wczytana', async () => {
    await heldOpen('Konto Kungsleden');
    await switchDirect(page, B);
    await release();
    const st = await plannerState(page);
    assert.notEqual(st.routeId, 'acc-1'); assert.notEqual(st.source, 'account'); assert.equal(st.points, 0);
    await closePlanner(page);
  });

  await check('8. A → B → A w trakcie pobierania: polecenie z pierwszej sesji A jest odrzucone', async () => {
    await switchDirect(page, A);
    await heldOpen('Konto Kungsleden');
    await switchDirect(page, B);
    await switchDirect(page, A);
    await release();
    const st = await plannerState(page);
    assert.notEqual(st.routeId, 'acc-1', 'stare polecenie nie wczytało trasy'); assert.equal(st.points, 0);
    await closePlanner(page);
  });

  await check('9. zamknięcie planera w trakcie pobierania unieważnia otwarcie', async () => {
    await heldOpen('Konto Kungsleden');
    await closePlanner(page);
    await release();
    const st = await plannerState(page);
    assert.equal(st.routeId, null); assert.equal(st.points, 0);
  });

  await check('10. wybór innej trasy w planerze i rozpoczęcie nowej trasy unieważniają oczekujące otwarcie', async () => {
    await heldOpen('Konto Kungsleden');
    await frame(page).evaluate(() => window.NTPlannerSearchBridge.openRoutes('local'));
    await frame(page).waitForFunction(() => document.getElementById('trips-dialog').open);
    await frame(page).locator('#named-routes-list li').filter({ hasText: 'Gnesta pętla lokalna' }).locator('.nt-route-open').click();
    await waitState(page, (s) => s.routeId === 'dev-1', 'inna trasa');
    await release();
    let st = await plannerState(page);
    assert.equal(st.routeId, 'dev-1', 'została trasa wybrana później'); assert.equal(st.source, 'device');
    await closePlanner(page);
    await heldOpen('Konto Kungsleden');
    await frame(page).evaluate(() => window.NTPlannerSearchBridge.newRoute());
    await release();
    st = await plannerState(page);
    assert.equal(st.routeId, null, 'nowa trasa'); assert.equal(st.points, 0);
    await closePlanner(page);
  });

  await check('11. blokady sprawdzane po pobraniu i tuż przed wczytaniem (otwarte okno planera, kopia robocza)', async () => {
    await heldOpen('Konto Kungsleden');
    await frame(page).evaluate(() => document.getElementById('save-dialog').showModal());
    await release();
    let st = await plannerState(page);
    assert.notEqual(st.routeId, 'acc-1'); assert.match(st.toast, /Najpierw zamknij otwarte okno planera/);
    await frame(page).evaluate(() => document.getElementById('save-dialog').close());
    await frame(page).evaluate(() => document.getElementById('working-recovery-dialog').showModal());
    await resetCalls(page); await trackPlannerStorage(page);
    assert.equal(await direct(page, { source: 'device', routeId: 'dev-1', owner: null }), true);
    await sleep(400);
    st = await plannerState(page);
    assert.notEqual(st.routeId, 'dev-1'); assert.match(st.toast, /Najpierw zdecyduj/);
    assert.equal(await archiveWrites(page), 0, 'brak activeId przy zablokowanym otwarciu');
    await frame(page).evaluate(() => document.getElementById('working-recovery-dialog').close());
    await closePlanner(page);
  });

  await context.close();

  // ================= Aplikacja 3: niezapisane zmiany, walidacja, inna karta =================
  ({ context, page } = await setup());
  // Niezapisana wyprawa (kopia robocza) istnieje przed pierwszym otwarciem planera.
  await page.evaluate((key) => {
    const M = window.NordicTripModel, I = window.NordicIntegratedTrip;
    let t = M.renameTrip(M.emptyTrip(), 'Niezapisana wyprawa');
    t = M.add(t, { lat: 59.5, lon: 17.7, name: 'Start', kind: 'start', mode: 'none' });
    t = M.add(t, { lat: 59.52, lon: 17.72, name: 'Cel', kind: 'parking', mode: 'drive' });
    localStorage.setItem(key, JSON.stringify({ version: 1, data: I.pack(t, {}), manualGaps: [], activeGap: null, currentRouteId: null, activeMode: 'drive', pendingMode: 'drive' }));
  }, WORKING_KEY);

  await check('12. kopia robocza ma pierwszeństwo; potem niezapisane zmiany: „Anuluj” nic nie zmienia (bez activeId, kopia zostaje)', async () => {
    await clickCard(page, 'Gnesta pętla lokalna');
    await page.waitForFunction(() => { try { return document.getElementById('nt-integrated-route-iframe').contentDocument.getElementById('working-recovery-dialog').open; } catch (_) { return false; } }, null, { timeout: 15000 });
    await sleep(300);
    let st = await plannerState(page);
    assert.notEqual(st.routeId, 'dev-1', 'kopia robocza ma pierwszeństwo');
    await frame(page).evaluate(() => document.getElementById('working-recover').click());
    st = await waitState(page, (s) => s.name === 'Niezapisana wyprawa' && s.dirty, 'przywrócona wyprawa');
    await trackPlannerStorage(page); await resetCalls(page);
    const working = await page.evaluate((k) => localStorage.getItem(k), WORKING_KEY);
    for (const req of [{ source: 'device', routeId: 'dev-1', owner: null }, { source: 'account', routeId: 'acc-1', owner: A.id }]) {
      await setConfirm(page, false);
      await direct(page, req);
      await sleep(500);
      assert.equal((await asked(page)).length, 1, 'pytanie o niezapisane zmiany (' + req.source + ')');
      const now = await plannerState(page);
      assert.equal(now.waypoints, st.waypoints); assert.equal(now.dirty, true); assert.equal(now.name, 'Niezapisana wyprawa');
    }
    assert.equal(await archiveWrites(page), 0, 'brak activeId po anulowaniu');
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), WORKING_KEY), working, 'kopia robocza nienaruszona');
  });

  await check('12b. sesja i blokady po pobraniu: przy zmianie konta (A → B → A) lub otwartym oknie nie pada pytanie i nic się nie zmienia', async () => {
    const before = await plannerState(page);
    await setConfirm(page, true);
    // (a) A → B → A w trakcie pobierania.
    await page.evaluate(() => { window.__ntFake.holdGet = true; });
    await direct(page, { source: 'account', routeId: 'acc-1', owner: A.id });
    await page.waitForFunction(() => window.__ntFake.getHolds.length === 1);
    await switchDirect(page, B); await switchDirect(page, A);
    // Z bramką planer zamyka się przy zmianie konta: niezapisana wyprawa czeka w kopii roboczej, a spóźniona odpowiedź jej nie rusza.
    if (h.TERMS) { await frame(page).waitForFunction(() => document.getElementById('working-recovery-dialog').open); await setConfirm(page, true); }
    await page.evaluate(() => { window.__ntFake.holdGet = false; window.__ntFake.releaseGet(); }); await sleep(500);
    assert.equal((await asked(page)).length, 0, 'bez pytania po zmianie sesji');
    assert.notEqual((await plannerState(page)).routeId, 'acc-1', 'polecenie poprzedniej sesji odrzucone');
    if (h.TERMS) await frame(page).evaluate(() => document.getElementById('working-recover').click());
    let st = await waitState(page, (x) => x.name === 'Niezapisana wyprawa' && x.dirty, 'niezapisana wyprawa przetrwała zmianę konta');
    if (h.TERMS) await trackPlannerStorage(page); // nowa ramka planera: bez tego dalsze kontrole „brak zapisu” niczego by nie sprawdzały
    assert.equal(st.waypoints, before.waypoints); assert.equal(st.dirty, true);
    // (b) Okno planera otwarte w trakcie pobierania.
    await page.evaluate(() => { window.__ntFake.holdGet = true; });
    await direct(page, { source: 'account', routeId: 'acc-1', owner: A.id });
    await page.waitForFunction(() => window.__ntFake.getHolds.length === 1);
    await frame(page).evaluate(() => document.getElementById('save-dialog').showModal());
    await page.evaluate(() => { window.__ntFake.holdGet = false; window.__ntFake.releaseGet(); }); await sleep(500);
    assert.equal((await asked(page)).length, 0, 'bez pytania, gdy otwarte jest okno planera');
    st = await plannerState(page);
    assert.equal(st.waypoints, before.waypoints); assert.match(st.toast, /Najpierw zamknij otwarte okno planera/);
    await frame(page).evaluate(() => document.getElementById('save-dialog').close());
  });

  await check('12c. tuż przed wczytaniem (po pytaniu): nowe polecenie lub otwarte okno blokują wczytanie (lokalna i z konta)', async () => {
    const before = await plannerState(page);
    await resetCalls(page);
    for (const req of [{ source: 'device', routeId: 'dev-1', owner: null }, { source: 'account', routeId: 'acc-1', owner: A.id }]) {
      await setConfirm(page, true, 'window.NTPlannerCancelOpen()');
      await direct(page, req); await sleep(500);
      let st = await plannerState(page);
      assert.equal(st.waypoints, before.waypoints, 'unieważnione w trakcie pytania (' + req.source + ')'); assert.equal(st.dirty, true);
      await setConfirm(page, true, "document.getElementById('save-dialog').showModal()");
      await direct(page, req); await sleep(500);
      st = await plannerState(page);
      assert.equal(st.waypoints, before.waypoints, 'okno otwarte w trakcie pytania (' + req.source + ')');
      await frame(page).evaluate(() => document.getElementById('save-dialog').close());
    }
    assert.equal(await archiveWrites(page), 0, 'brak activeId przy zablokowanym otwarciu');
  });

  await check('13. walidacja całego zapisu przed zastąpieniem trasy i usunięciem kopii roboczej (lokalna i z konta)', async () => {
    await page.evaluate(({ key, a }) => {
      const arch = JSON.parse(localStorage.getItem(key));
      const good = window.mkRoute('bad-gaps', 'Złe szkice', 59.1);
      good.manualGaps = [{ segmentKey: 1, side: 'x', via: 'abc' }];
      arch.items.push({ id: 'bad-data', name: 'Uszkodzone dane', data: { version: 2, trip: { waypoints: 'x' } }, manualGaps: [] }, good);
      localStorage.setItem(key, JSON.stringify(arch));
      const bad = window.mkRoute('acc-bad', 'Konto uszkodzone', 59.4);
      bad.manualGaps = [{ segmentKey: 'k', side: 'middle', via: [] }];
      window.__ntFake.routes[a].push(bad);
    }, { key: ARCHIVE_KEY, a: A.id });
    await resetCalls(page);
    const working = await page.evaluate((k) => localStorage.getItem(k), WORKING_KEY);
    const before = await plannerState(page);
    for (const req of [{ source: 'device', routeId: 'bad-data', owner: null }, { source: 'device', routeId: 'bad-gaps', owner: null }, { source: 'account', routeId: 'acc-bad', owner: A.id }]) {
      await setConfirm(page, true);
      await direct(page, req);
      await sleep(500);
      const st = await plannerState(page);
      assert.equal(st.waypoints, before.waypoints, 'bieżąca trasa bez zmian (' + req.routeId + ')');
      assert.equal(st.dirty, true);
      assert.match(st.toast, /uszkodzony/, req.routeId);
      assert.equal((await asked(page)).length, 0, 'bez pytania: zapis odrzucony przed jakąkolwiek zmianą');
    }
    assert.equal(await archiveWrites(page), 0, 'brak activeId przy błędzie');
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), WORKING_KEY), working, 'kopia robocza nienaruszona');
  });

  await check('13b. (v2) uszkodzona geometria jest wykrywana PRZED normalizacją I.unpack(); poprawne szkice ręczne sprawdza kontrola 15b', async () => {
    await page.evaluate(({ key, a }) => {
      const M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
      const clone = (v) => JSON.parse(JSON.stringify(v));
      const base = window.mkRoute('geo-ok', 'Geometria wzorcowa', 59.12);
      const segKey = Object.keys(base.data.routes)[0];
      const variant = (id, name, mutate) => { const r = clone(base); r.id = id; r.name = name; mutate(r); return r; };
      // Pieszy odcinek z prawdziwą luką przy starcie (ok. 110 m) i zapisanym szkicem ręcznym – musi się otworzyć.
      let t = M.renameTrip(M.emptyTrip(), 'Szkic pieszy');
      t = M.add(t, { lat: 59.14, lon: 17.50, name: 'Start', kind: 'start', mode: 'none' });
      t = M.add(t, { lat: 59.16, lon: 17.56, name: 'Cel', kind: 'parking', mode: 'walk' });
      const routes = {};
      for (const sg of R.displaySegments(t, {})) routes[sg.key] = { key: sg.key, mode: sg.mode, status: 'routed', legalAccess: 'unverified',
        points: [{ lat: 59.141, lon: 17.50 }, { lat: 59.15, lon: 17.53 }, sg.to], km: 4.2 };
      const walk = { id: 'walk-gap', name: 'Szkic pieszy', versionBase: 'walk-gap', versionNumber: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z',
        data: I.pack(t, routes), manualGaps: [] };
      walk.manualGaps = [{ segmentKey: Object.keys(walk.data.routes)[0], side: 'start', via: [{ lat: 59.1405, lon: 17.5 }] }];
      const arch = JSON.parse(localStorage.getItem(key));
      arch.items.push(
        variant('geo-point', 'Uszkodzony punkt geometrii', (r) => { r.data.routes[segKey].points[1] = { lat: 'x', lon: 17.53 }; }),
        variant('geo-lat999', 'Współrzędna poza zakresem', (r) => { r.data.routes[segKey].points[1] = { lat: 999, lon: 17.53 }; }),
        variant('routes-null', 'Brak odcinków (routes: null)', (r) => { r.data.routes = null; }),
        variant('geo-far', 'Odcinek daleko od punktów', (r) => { r.data.routes[segKey].points[0] = { lat: 60.5, lon: 17.5 }; }),
        variant('geo-km', 'Zła długość odcinka', (r) => { r.data.routes[segKey].km = -1; }),
        variant('geo-extra', 'Obcy odcinek', (r) => { r.data.routes['p8>p9'] = clone(r.data.routes[segKey]); }),
        variant('gap-orphan', 'Szkic bez odcinka', (r) => { r.manualGaps = [{ segmentKey: 'p1>p9', side: 'start', via: [] }]; }),
        walk);
      localStorage.setItem(key, JSON.stringify(arch));
      window.__ntFake.routes[a].push(variant('acc-routes-null', 'Konto routes: null', (r) => { r.data.routes = null; }));
      window.__ntFake.routes[a].push(variant('acc-geo', 'Konto uszkodzona geometria', (r) => { r.data.routes[segKey].points = [r.data.routes[segKey].points[0]]; }));
      // Dowód problemu z v1: I.unpack() przyjmuje taki zapis i po cichu zamienia odcinek w szkic.
      window.__unpackDrops = ['geo-point', 'geo-lat999', 'routes-null'].every((id) => Object.keys(I.unpack(arch.items.find((i) => i.id === id).data).routes).length === 0);
    }, { key: ARCHIVE_KEY, a: A.id });
    assert.equal(await page.evaluate(() => window.__unpackDrops), true, 'I.unpack() po cichu pomija uszkodzony odcinek (stan sprzed poprawki)');
    await resetCalls(page);
    const working = await page.evaluate((k) => localStorage.getItem(k), WORKING_KEY);
    const before = await plannerState(page);
    for (const req of ['geo-point', 'geo-lat999', 'routes-null', 'geo-far', 'geo-km', 'geo-extra', 'gap-orphan'].map((id) => ({ source: 'device', routeId: id, owner: null }))
      .concat([{ source: 'account', routeId: 'acc-geo', owner: A.id }, { source: 'account', routeId: 'acc-routes-null', owner: A.id }])) {
      await setConfirm(page, true);
      await direct(page, req);
      await sleep(500);
      const st = await plannerState(page);
      assert.equal(st.routeId, before.routeId, 'uszkodzony zapis nie został wczytany (' + req.routeId + ')');
      assert.equal(st.waypoints, before.waypoints);
      // acc-routes-null odrzuca już walidacja biblioteki konta (private-route-library.js validate()) – ogólny komunikat.
      assert.match(st.toast, req.routeId === 'acc-routes-null' ? /Nie udało się otworzyć trasy z konta/ : /uszkodzony/, req.routeId + ': ' + st.toast);
      assert.equal((await asked(page)).length, 0, 'odrzucenie przed pytaniem (' + req.routeId + ')');
    }
    assert.equal(await archiveWrites(page), 0, 'brak activeId');
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), WORKING_KEY), working, 'kopia robocza nienaruszona');
  });

  await check('14. inna karta: zmiana archiwum w trakcie pytania nie zostaje nadpisana; zmieniona trasa nie jest wczytana', async () => {
    // (a) Inna karta zmienia otwieraną trasę w trakcie pytania: odmowa, bez activeId.
    const renameSelf = `(() => { const k = '${ARCHIVE_KEY}'; const a = JSON.parse(localStorage.getItem(k)); a.items.find(i => i.id === 'dev-1').name = 'Zmieniona w innej karcie'; localStorage.setItem(k, JSON.stringify(a)); })()`;
    await setConfirm(page, true, renameSelf);
    await resetCalls(page);
    await direct(page, { source: 'device', routeId: 'dev-1', owner: null });
    await sleep(400);
    let st = await plannerState(page);
    assert.notEqual(st.routeId, 'dev-1'); assert.match(st.toast, /zmieniła się w innej karcie/);
    assert.equal((await archive(page)).activeId, null, 'activeId nie zapisany');
    assert.equal(await archiveWrites(page), 1, 'tylko zapis „innej karty”');
    // (b) Inna karta dodaje trasę w trakcie pytania: otwarcie się udaje, a jej zmiana zostaje.
    const addOther = `(() => { const k = '${ARCHIVE_KEY}'; const a = JSON.parse(localStorage.getItem(k)); a.items.push(Object.assign({}, a.items[0], { id: 'other-tab', name: 'Z innej karty' })); localStorage.setItem(k, JSON.stringify(a)); })()`;
    await setConfirm(page, true, addOther);
    await direct(page, { source: 'device', routeId: 'shared-1', owner: null });
    st = await waitState(page, (s) => s.routeId === 'shared-1', 'otwarcie po zmianie w innej karcie');
    const a = await archive(page);
    assert.equal(a.activeId, 'shared-1');
    assert.ok(a.items.some((i) => i.id === 'other-tab'), 'trasa z innej karty nie została nadpisana');
    assert.ok(a.items.some((i) => i.name === 'Zmieniona w innej karcie'), 'zmiana z innej karty zachowana');
    assert.equal(st.source, 'device'); assert.equal(st.preview, true);
  });

  await check('15. brak trasy: lokalnej (usunięta w innej karcie) i na koncie – komunikat, nic się nie zmienia', async () => {
    const before = await plannerState(page);
    await resetCalls(page);
    await page.evaluate((key) => { const a = JSON.parse(localStorage.getItem(key)); a.items = a.items.filter((i) => i.id !== 'dev-1'); localStorage.setItem(key, JSON.stringify(a)); }, ARCHIVE_KEY);
    await resetCalls(page);
    await direct(page, { source: 'device', routeId: 'dev-1', owner: null });
    await sleep(300);
    let st = await plannerState(page);
    assert.match(st.toast, /nie ma już w tej przeglądarce/); assert.equal(st.routeId, before.routeId);
    await direct(page, { source: 'account', routeId: 'acc-missing', owner: A.id });
    await sleep(500);
    st = await plannerState(page);
    assert.match(st.toast, /nie ma już na koncie/); assert.equal(st.routeId, before.routeId);
    assert.equal(await archiveWrites(page), 0);
    // Polecenie z cudzym właścicielem jest odrzucane już w aplikacji.
    assert.equal(await direct(page, { source: 'account', routeId: 'acc-1', owner: B.id }), false);
  });

  await check('15b. (v2) poprawny zapis z pieszym odcinkiem i szkicem ręcznym otwiera się normalnie (brak fałszywego odrzucenia)', async () => {
    // Poprawny zapis z pieszym odcinkiem i szkicem ręcznym otwiera się normalnie (brak fałszywego odrzucenia).
    await setConfirm(page, true);
    await direct(page, { source: 'device', routeId: 'walk-gap', owner: null });
    const st = await waitState(page, (x) => x.routeId === 'walk-gap', 'poprawny szkic ręczny');
    assert.equal(st.preview, true); assert.equal(st.source, 'device');
  });

  await check('16. bez błędów JavaScript i bez połączeń z prawdziwym Supabase', async () => {
    assert.deepEqual(errors, [], 'błędy strony: ' + errors.join('; '));
    assert.ok(!foreign.some((u) => /supabase\.co/.test(u)));
  });

  await context.close();
  await browser.close();
  console.log('Chromium (etap 4c): ' + passed + '/' + TOTAL + ' PASS');
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
