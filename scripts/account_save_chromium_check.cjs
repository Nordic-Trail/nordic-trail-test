'use strict';
// Etap 4d: „Zapisz na koncie” w PRAWDZIWYM index.html + planner.html + panelu B4.3 (Chromium).
// Uruchomienie z katalogu repozytorium:
//   node scripts/account_save_chromium_check.cjs
// Wymaga playwright i lokalnej kopii Leaflet 1.9.4 (LEAFLET_DIR). Środowisko: scripts/nt_app_harness.cjs
// (strona z dysku, makieta Supabase, blokada sieci). INSERT działa wyłącznie w makiecie (S.allowInsert).
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, createHarness, A, B, ROOT } = require('./nt_app_harness.cjs');
const { runTripNameChecks } = require('./trip_name_checks.cjs');

const ARCHIVE_KEY = 'nt-account-edit-preview-20261204:nt-integrated-preview-named-trips-20261123-v1';
let passed = 0;
const TOTAL = 18;
async function check(name, fn) {
  await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 45000))]);
  passed++; console.log('PASS: ' + name);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  const { newApp, signIn, switchDirect, openPanel, plannerFrame, plannerState, plannerReady, errors, foreign } = h;

  const L = '#nt-library-layer ';
  const action = (page, name) => page.locator(L + '.lp__action[aria-label="Zapisz na koncie: ' + name + '"]');
  const notice = (page) => page.evaluate(() => { const n = document.querySelector('#nt-library-layer .lp__notice--action'); return n ? { text: n.textContent, role: n.getAttribute('role') } : null; });
  const fake = (page, expr) => page.evaluate(expr);
  const accountIds = (page, owner) => page.evaluate((o) => (window.__ntFake.routes[o] || []).map((i) => i.id), owner);
  const sectionNames = (page, id) => page.evaluate((sec) => [...document.querySelectorAll('#nt-library-layer [aria-labelledby="lp-section-' + sec + '"] .lp__name')].map((n) => n.textContent), id);
  const cardOf = (page, name) => page.evaluate((nm) => {
    const card = [...document.querySelectorAll('#nt-library-layer [aria-labelledby="lp-section-device"] .lp__card')].find((c) => c.querySelector('.lp__name').textContent === nm);
    if (!card) return null;
    const b = card.querySelector('.lp__action'), d = card.querySelector('.lp__done');
    return { action: b ? b.textContent : null, busy: b ? b.getAttribute('aria-disabled') : null, done: d ? d.textContent : null };
  }, name);
  async function reopen(page) {
    await page.evaluate(() => { if (!document.getElementById('nt-library-layer').hidden) document.querySelector('#nt-library-layer .lp__close').click(); });
    await openPanel(page);
    await page.waitForSelector(L + '[aria-labelledby="lp-section-device"] .lp__card');
  }
  const waitNotice = (page, re, label) => page.waitForFunction((src) => {
    const n = document.querySelector('#nt-library-layer .lp__notice--action'); return !!n && new RegExp(src).test(n.textContent);
  }, re.source, { timeout: 10000 }).catch(async () => { throw new Error((label || 'komunikat') + ': ' + JSON.stringify(await notice(page))); });

  // ---------- aplikacja ----------
  const { context, page } = await newApp();
  await signIn(page, A);
  await page.evaluate(({ a, key }) => {
    const M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
    const clone = (v) => JSON.parse(JSON.stringify(v));
    const base = window.mkRoute('geo-ok', 'Geometria wzorcowa', 59.12), k = Object.keys(base.data.routes)[0];
    const v = (id, name, f) => { const r = clone(base); r.id = id; r.name = name; f(r); return r; };
    // Pieszy odcinek z luką ok. 110 m i poprawnym szkicem ręcznym.
    let t = M.renameTrip(M.emptyTrip(), 'Szkic pieszy');
    t = M.add(t, { lat: 59.14, lon: 17.50, name: 'Start', kind: 'start', mode: 'none' });
    t = M.add(t, { lat: 59.16, lon: 17.56, name: 'Cel', kind: 'parking', mode: 'walk' });
    const routes = {};
    for (const sg of R.displaySegments(t, {})) routes[sg.key] = { key: sg.key, mode: sg.mode, status: 'routed', legalAccess: 'unverified', points: [{ lat: 59.141, lon: 17.50 }, { lat: 59.15, lon: 17.53 }, sg.to], km: 4.2 };
    const walk = { id: 'walk-gap', name: 'Szkic pieszy', versionBase: 'walk-gap', versionNumber: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', data: I.pack(t, routes), manualGaps: [] };
    walk.manualGaps = [{ segmentKey: Object.keys(walk.data.routes)[0], side: 'start', via: [{ lat: 59.1405, lon: 17.5 }] }];
    window.__corpus = [
      v('geo-point', 'Uszkodzony punkt', (r) => { r.data.routes[k].points[1] = { lat: 'x', lon: 17.53 }; }),
      v('geo-lat999', 'Współrzędna 999', (r) => { r.data.routes[k].points[1] = { lat: 999, lon: 17.53 }; }),
      v('routes-null', 'Brak odcinków', (r) => { r.data.routes = null; }),
      v('geo-far', 'Odcinek daleko', (r) => { r.data.routes[k].points[0] = { lat: 60.5, lon: 17.5 }; }),
      v('geo-km', 'Zła długość', (r) => { r.data.routes[k].km = -1; }),
      v('gap-orphan', 'Szkic bez odcinka', (r) => { r.manualGaps = [{ segmentKey: 'p1>p9', side: 'start', via: [] }]; }),
      walk, base];
    const dev3 = window.mkRoute('dev-3', 'Tyresta', 59.17), dev3remote = clone(dev3); dev3remote.name = 'Tyresta (zmieniona na koncie)';
    window.__ntFake.routes[a] = [window.mkRoute('acc-1', 'Konto Kungsleden', 59.2), dev3remote];
    localStorage.setItem(key, JSON.stringify({ version: 1, activeId: 'dev-1', items: [
      window.mkRoute('dev-1', 'Gnesta pętla', 59.05), window.mkRoute('dev-2', 'Sörmland', 59.07), dev3,
      window.mkRoute('dev-4', 'Ängsö', 59.22), window.mkRoute('dev-5', 'Öland', 59.24), window.__corpus[1]] }));
    window.__ntFake.allowInsert = true;
    window.storageCalls.length = 0;
  }, { a: A.id, key: ARCHIVE_KEY });
  const archiveBefore = await page.evaluate((k) => localStorage.getItem(k), ARCHIVE_KEY);
  await reopen(page);

  await check('1. przycisk tylko na kartach „Na tym urządzeniu”; karty z konta bez akcji', async () => {
    assert.equal(await action(page, 'Gnesta pętla').count(), 1);
    // Etap 5: karty „Na koncie” mają wyłącznie „Usuń z konta”, nigdy „Zapisz na koncie”.
    assert.equal(await page.locator(L + '[aria-labelledby="lp-section-account"] .lp__action[aria-label^="Zapisz na koncie"]').count(), 0);
    assert.equal(await page.locator(L + '[aria-labelledby="lp-section-account"] .lp__done').count(), 0);
    assert.deepEqual((await cardOf(page, 'Tyresta')).action, 'Zapisz na koncie', 'inna wersja na koncie: przycisk');
  });

  await check('2. zapis: blokada w trakcie, podwójne kliknięcie = jeden INSERT, wynik i oznaczenie, archiwum bez zmian, fokus', async () => {
    await fake(page, () => { window.__ntFake.holdInsert = true; });
    await action(page, 'Gnesta pętla').click();
    await page.waitForFunction(() => window.__ntFake.inserts.length === 1);
    const busy = await cardOf(page, 'Gnesta pętla');
    assert.equal(busy.action, 'Zapisywanie…'); assert.equal(busy.busy, 'true');
    // aria-disabled: Playwright odmawia zwykłego kliknięcia, więc wymuszamy kliknięcia (jak niecierpliwy użytkownik).
    await action(page, 'Gnesta pętla').click({ force: true }); await action(page, 'Gnesta pętla').click({ force: true });
    await sleep(200);
    assert.equal(await page.evaluate(() => window.__ntFake.inserts.length), 1, 'jeden INSERT');
    assert.equal((await cardOf(page, 'Gnesta pętla')).action, 'Zapisywanie…', 'kolejne kliknięcia nie odblokowują przycisku');
    await fake(page, () => { window.__ntFake.holdInsert = false; window.__ntFake.releaseInsert(); });
    await waitNotice(page, /^Zapisano trasę na koncie\.$/);
    await page.waitForFunction(() => [...document.querySelectorAll('#nt-library-layer [aria-labelledby="lp-section-account"] .lp__name')].some((n) => n.textContent === 'Gnesta pętla'));
    const card = await cardOf(page, 'Gnesta pętla');
    assert.equal(card.action, null); assert.equal(card.done, 'Zapisana na koncie');
    const ins = await page.evaluate(() => window.__ntFake.inserts[0]);
    assert.equal(ins.owner, A.id); assert.equal(ins.id, 'dev-1');
    const saved = await page.evaluate((a) => window.__ntFake.routes[a].find((i) => i.id === 'dev-1'), A.id);
    const local = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).items.find((i) => i.id === 'dev-1'), ARCHIVE_KEY);
    assert.deepEqual(saved, local, 'treść na koncie = treść lokalna');
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), ARCHIVE_KEY), archiveBefore, 'archiwum (z activeId) bez zmian');
    assert.deepEqual(await page.evaluate(() => window.storageCalls.filter((c) => c.startsWith('set:') || c.startsWith('remove:') || c === 'clear')), []);
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.dataset.lpFocus), 'open-device:dev-1', 'fokus na tej samej karcie');
  });

  await check('3. trasa dodana na konto w międzyczasie (identyczna): „Ta trasa już jest na koncie.”, bez nowego wiersza', async () => {
    await page.evaluate((a) => { const k = 'nt-account-edit-preview-20261204:nt-integrated-preview-named-trips-20261123-v1';
      window.__ntFake.routes[a].push(JSON.parse(localStorage.getItem(k)).items.find((i) => i.id === 'dev-2')); }, A.id);
    const before = (await accountIds(page, A.id)).length;
    await action(page, 'Sörmland').click();
    await waitNotice(page, /^Ta trasa już jest na koncie\.$/);
    assert.equal((await accountIds(page, A.id)).length, before);
    assert.equal((await cardOf(page, 'Sörmland')).done, 'Zapisana na koncie');
  });

  await check('4. K2: „Anuluj” nic nie zmienia; „OK” zapisuje kopię „(kopia)”; wersja na koncie nienadpisana; trasa oznaczona', async () => {
    await page.evaluate(() => { window.__asked = []; window.confirm = (m) => { window.__asked.push(m); return false; }; });
    const before = await accountIds(page, A.id);
    await action(page, 'Tyresta').click();
    await waitNotice(page, /^Niczego nie zapisano\.$/);
    assert.deepEqual(await accountIds(page, A.id), before);
    assert.match((await page.evaluate(() => window.__asked))[0], /inna wersja tej trasy/);
    await page.evaluate(() => { window.confirm = (m) => { window.__asked.push(m); return true; }; });
    await action(page, 'Tyresta').click();
    await waitNotice(page, /^Zapisano tę wersję jako nową trasę na koncie\.$/);
    const after = await accountIds(page, A.id);
    assert.equal(after.length, before.length + 1);
    const copyId = after.find((id) => !before.includes(id));
    assert.match(copyId, /^c-[0-9a-f]{64}$/);
    assert.ok((await sectionNames(page, 'account')).includes('Tyresta (kopia)'));
    assert.equal((await page.evaluate((a) => window.__ntFake.routes[a].find((i) => i.id === 'dev-3').name, A.id)), 'Tyresta (zmieniona na koncie)');
    assert.equal((await cardOf(page, 'Tyresta')).done, 'Zapisana na koncie', 'kopia K2 rozpoznana (accountCopy: copy)');
    // Odświeżenie aplikacji: to samo ID kopii (powtarzalne), rozpoznane bez pytania.
    const expected = await page.evaluate(async (k) => (await window.NTRouteIntegrity.copyFor(JSON.parse(localStorage.getItem(k)).items.find((i) => i.id === 'dev-3'))).id, ARCHIVE_KEY);
    assert.equal(expected, copyId);
  });

  await check('5. uszkodzony zapis (lat 999): komunikat o błędzie (role=alert) bez żadnego zapytania do sieci', async () => {
    const calls = await page.evaluate(() => ({ user: window.__ntFake.userCalls, ins: window.__ntFake.inserts.length }));
    await action(page, 'Współrzędna 999').click();
    await waitNotice(page, /^Zapis trasy jest uszkodzony\. Niczego nie zapisano\.$/);
    assert.equal((await notice(page)).role, 'alert');
    assert.deepEqual(await page.evaluate(() => ({ user: window.__ntFake.userCalls, ins: window.__ntFake.inserts.length })), calls);
  });

  await check('6. zmiana konta A → B w trakcie INSERT: bez komunikatu u B, nic na koncie B', async () => {
    await fake(page, () => { window.__ntFake.holdInsert = true; });
    const n = await page.evaluate(() => window.__ntFake.inserts.length);
    await action(page, 'Ängsö').click();
    await page.waitForFunction((x) => window.__ntFake.inserts.length === x + 1, n);
    await switchDirect(page, B);
    await fake(page, () => { window.__ntFake.holdInsert = false; window.__ntFake.releaseInsert(); });
    await sleep(600);
    assert.equal(await notice(page), null, 'brak komunikatu');
    assert.deepEqual(await accountIds(page, B.id), []);
    assert.ok((await accountIds(page, A.id)).includes('dev-4'), 'zapis na koncie z chwili kliknięcia (A)');
    await switchDirect(page, A);
    await reopen(page);
  });

  await check('7. A → B → A podczas weryfikacji konta przed INSERT: INSERT nie zostaje wysłany, brak komunikatu', async () => {
    const n = await page.evaluate(() => window.__ntFake.inserts.length);
    await fake(page, () => { window.__ntFake.holdUser = true; });
    await action(page, 'Öland').click();
    await page.waitForFunction(() => window.__ntFake.userHolds.length === 1);
    await switchDirect(page, B); await switchDirect(page, A);
    await fake(page, () => window.__ntFake.releaseUser());
    await sleep(600);
    assert.equal(await page.evaluate(() => window.__ntFake.inserts.length), n, 'bez INSERT');
    assert.equal(await notice(page), null);
    assert.ok(!(await accountIds(page, A.id)).includes('dev-5'));
  });

  await check('8. tuż po kliknięciu trasa usunięta w innej karcie: „Tej trasy nie ma już w tej przeglądarce.”, bez INSERT', async () => {
    await reopen(page);
    const n = await page.evaluate(() => window.__ntFake.inserts.length);
    await page.evaluate((k) => { const a = JSON.parse(localStorage.getItem(k)); a.items = a.items.filter((i) => i.id !== 'dev-5'); localStorage.setItem(k, JSON.stringify(a)); }, ARCHIVE_KEY);
    await action(page, 'Öland').click();
    await waitNotice(page, /^Tej trasy nie ma już w tej przeglądarce\.$/);
    assert.equal(await page.evaluate(() => window.__ntFake.inserts.length), n);
  });

  await check('9. walidacja przed zapisem = walidacja planera przy otwieraniu (prepareRoute) na całym zestawie', async () => {
    await page.evaluate((k) => { const a = JSON.parse(localStorage.getItem(k)); a.items = a.items.filter((i) => i.id !== 'geo-lat999').concat(window.__corpus); localStorage.setItem(k, JSON.stringify(a)); }, ARCHIVE_KEY);
    await page.evaluate(() => document.querySelector('#nt-library-layer .lp__close').click());
    await page.evaluate(() => window.NTPlannerLibraryEntry.plan());
    await plannerReady(page);
    const f = plannerFrame(page);
    await f.evaluate(() => { window.confirm = () => true; });
    const ids = await page.evaluate(() => window.__corpus.map((i) => i.id));
    const parent = await page.evaluate(() => window.__corpus.map((i) => { try { window.NTRouteIntegrity.check(i, i.id, { I: window.NordicIntegratedTrip, R: window.NordicRoutingCore }); return true; } catch (_) { return false; } }));
    const planner = [];
    for (const id of ids) {
      await f.evaluate(() => { document.getElementById('save-toast').hidden = true; });
      await page.evaluate((r) => window.NTPlannerLibraryEntry.openRoute({ source: 'device', routeId: r, owner: null }), id);
      let res = null; const end = Date.now() + 8000;
      while (res === null && Date.now() < end) {
        const st = await plannerState(page);
        if (st && st.routeId === id) res = true; else if (st && /uszkodzony/.test(st.toast)) res = false;
        else await sleep(80);
      }
      planner.push(res);
    }
    assert.deepEqual(parent, planner, 'te same decyzje: ' + JSON.stringify(ids));
    assert.deepEqual(parent, [false, false, false, false, false, false, true, true]);
  });

  await check('10. stara lista w planerze: „Zapisz na koncie” odrzuca uszkodzony zapis, poprawny zapisuje jak dotąd', async () => {
    const f = plannerFrame(page);
    const n = await page.evaluate(() => window.__ntFake.inserts.length);
    await f.evaluate(() => { window.confirm = () => true; window.NTPlannerSearchBridge.openRoutes('local'); });
    const clickCopy = (name) => f.evaluate((nm) => { const li = [...document.querySelectorAll('#named-routes-list li')].find((x) => x.querySelector('.nt-route-name').textContent === nm); li.querySelector('.nt-route-copy').click(); }, name);
    await f.waitForSelector('#named-routes-list .nt-route-copy');
    await clickCopy('Współrzędna 999');
    await sleep(300);
    let st = await plannerState(page);
    assert.match(st.toast, /Nie można odczytać lokalnego zapisu/);
    assert.equal(await page.evaluate(() => window.__ntFake.inserts.length), n, 'uszkodzony rekord nie trafił na konto');
    await clickCopy('Szkic pieszy');
    await page.waitForFunction((x) => window.__ntFake.inserts.length === x + 1, n);
    await sleep(300);
    st = await plannerState(page);
    assert.match(st.toast, /Zapisano kopię trasy na koncie/);
    assert.ok((await accountIds(page, A.id)).includes('walk-gap'));
  });

  // ---- 4d v2: stara lista planera korzysta z mechanizmu 4d (generacja sesji, świeżość po pytaniu) ----
  const oldList = async (names) => {
    const f = plannerFrame(page);
    await f.evaluate(() => window.NTPlannerSearchBridge.openRoutes('local'));
    await f.waitForFunction((nm) => [...document.querySelectorAll('#named-routes-list li')].some((li) => li.querySelector('.nt-route-name')?.textContent === nm && li.querySelector('.nt-route-copy')), names);
    return f;
  };
  const clickOld = (f, name) => f.evaluate((nm) => { const li = [...document.querySelectorAll('#named-routes-list li')].find((x) => x.querySelector('.nt-route-name').textContent === nm); li.querySelector('.nt-route-copy').click(); }, name);

  await check('10b. (v2, audyt) stara lista: A → B → A przy wstrzymanym getUser() – INSERT nie zostaje wysłany', async () => {
    await page.evaluate((k) => { const a = JSON.parse(localStorage.getItem(k)); a.items.push(window.mkRoute('dev-6', 'Gotland', 57.5), window.mkRoute('dev-7', 'Kalmar', 56.7)); localStorage.setItem(k, JSON.stringify(a)); }, ARCHIVE_KEY);
    const f = await oldList('Gotland');
    await f.evaluate(() => { window.confirm = () => true; document.getElementById('save-toast').hidden = true; });
    const n = await page.evaluate(() => window.__ntFake.inserts.length);
    await fake(page, () => { window.__ntFake.holdUser = true; });
    await clickOld(f, 'Gotland');
    await page.waitForFunction(() => window.__ntFake.userHolds.length === 1);
    await switchDirect(page, B); await switchDirect(page, A);
    await fake(page, () => window.__ntFake.releaseUser());
    await sleep(700);
    assert.equal(await page.evaluate(() => window.__ntFake.inserts.length), n, 'bez INSERT');
    assert.ok(!(await accountIds(page, A.id)).includes('dev-6'));
    assert.doesNotMatch((await plannerState(page)).toast, /Zapisano kopię/);
  });

  await check('10c. (v2) stara lista: dotychczasowe pytanie zostaje; zmiana rekordu w innej karcie w trakcie pytania i konflikt wersji – bez zapisu', async () => {
    const f = await oldList('Kalmar');
    const n = await page.evaluate(() => window.__ntFake.inserts.length);
    // Pytanie z treścią jak dotąd; w trakcie pytania inna karta zmienia trasę.
    await f.evaluate((k) => { window.__asked = []; window.confirm = (m) => { window.__asked.push(m); const a = JSON.parse(localStorage.getItem(k)); a.items.find((i) => i.id === 'dev-7').name = 'Kalmar (inna karta)'; localStorage.setItem(k, JSON.stringify(a)); return true; }; }, ARCHIVE_KEY);
    await clickOld(f, 'Kalmar');
    await sleep(500);
    assert.match((await f.evaluate(() => window.__asked))[0], /^Zapisać kopię trasy „Kalmar” na aktualnie zalogowanym koncie\? Lokalny zapis pozostanie bez zmian\.$/);
    assert.match((await plannerState(page)).toast, /zmieniła się w innej karcie/);
    assert.equal(await page.evaluate(() => window.__ntFake.inserts.length), n, 'bez INSERT');
    // „Anuluj”: nic.
    const f2 = await oldList('Kalmar (inna karta)');
    await f2.evaluate(() => { window.confirm = () => false; });
    await clickOld(f2, 'Kalmar (inna karta)');
    await sleep(300);
    assert.equal(await page.evaluate(() => window.__ntFake.inserts.length), n);
    // Konflikt wersji (inna treść o tym samym ID na koncie): komunikat, bez kopii K2 i bez drugiego pytania.
    await page.evaluate(({ a, k }) => { const it = JSON.parse(localStorage.getItem(k)).items.find((i) => i.id === 'dev-7'); window.__ntFake.routes[a].push(Object.assign({}, it, { name: 'Kalmar na koncie' })); window.__parentAsked = 0; window.confirm = () => { window.__parentAsked++; return true; }; }, { a: A.id, k: ARCHIVE_KEY });
    const before = await accountIds(page, A.id);
    await f2.evaluate(() => { window.confirm = () => true; });
    await clickOld(f2, 'Kalmar (inna karta)');
    await page.waitForFunction((x) => window.__ntFake.inserts.length === x + 1, n);
    await sleep(300);
    assert.match((await plannerState(page)).toast, /Na koncie jest inna wersja tej trasy/);
    assert.deepEqual(await accountIds(page, A.id), before, 'bez kopii');
    assert.equal(await page.evaluate(() => window.__parentAsked), 0, 'bez pytania K2');
  });

  await check('11. demo B4.3: akcja na karcie działa z osadzonym kodem (blokada, wynik, oznaczenie), bez błędów', async () => {
    const demo = await browser.newPage();
    const errs = []; demo.on('pageerror', (e) => errs.push(e.message));
    await demo.goto('file://' + path.join(ROOT, 'library-b4.3', 'library-panel-demo.html'));
    await demo.waitForSelector('.lp__action');
    await demo.locator('.lp__action').first().click();
    assert.equal(await demo.locator('.lp__action[aria-disabled="true"]').count(), 1);
    await demo.waitForSelector('.lp__notice--action');
    await demo.waitForFunction(() => document.querySelectorAll('.lp__done').length === 2);
    // Odpowiedź akcji po clear() (zmiana konta) nie zmienia panelu: brak komunikatu, blokada zdjęta przez clear().
    await demo.evaluate(() => {
      window.__finish = null;
      panel.routeAction.state = () => 'action';
      panel.routeAction.run = () => new Promise((ok) => { window.__finish = () => ok({ message: 'SPÓŹNIONY', refresh: true }); });
      panel.refresh();
    });
    await demo.waitForSelector('.lp__action');
    await demo.locator('.lp__action').first().click();
    await demo.waitForFunction(() => typeof window.__finish === 'function');
    await demo.evaluate(() => { panel.clear(); panel.refresh(); });
    await demo.waitForSelector('.lp__action');
    await demo.evaluate(() => window.__finish());
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await demo.evaluate(() => [...document.querySelectorAll('.lp__notice')].some((n) => n.textContent === 'SPÓŹNIONY')), false, 'spóźniony komunikat');
    assert.equal(await demo.locator('.lp__action[aria-disabled="true"]').count(), 0);
    assert.deepEqual(errs, []);
    await demo.close();
  });

  // UI24-1: pełna nazwa trasy (osobne konteksty przeglądarki; błędy JS i połączenia sprawdza kontrola 12).
  await runTripNameChecks({ h, check, A, sleep });

  await check('12. bez błędów JavaScript i bez połączeń z prawdziwym Supabase', async () => {
    assert.deepEqual(errors, [], 'błędy strony: ' + errors.join('; '));
    assert.ok(!foreign.some((u) => /supabase\.co/.test(u)));
  });

  await context.close();
  await browser.close();
  console.log('Chromium (etap 4d): ' + passed + '/' + TOTAL + ' PASS');
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
