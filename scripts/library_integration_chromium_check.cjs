'use strict';
// Etap 4b: kontrola panelu „Moje trasy” w PRAWDZIWYM index.html (UI22) w przeglądarce Chromium (Playwright).
// Uruchomienie z katalogu repozytorium:
//   node scripts/library_integration_chromium_check.cjs
// Wymaga:
//   - pakietu playwright (np. `npm install --no-save playwright`); przeglądarkę można wskazać: CHROME_PATH=/usr/bin/google-chrome
//   - lokalnej kopii Leaflet 1.9.4 (np. `npm install --no-save leaflet@1.9.4` albo LEAFLET_DIR=/ścieżka/do/leaflet/dist)
// Środowisko (strona z dysku, makieta Supabase, blokada sieci): scripts/nt_app_harness.cjs.
// Każda próba zapisu jest odnotowana i test ją wykrywa.
// Repozytorium, GitHub i baza Supabase pozostają bez zmian.
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, createHarness, A, B } = require('./nt_app_harness.cjs');

let passed = 0;
async function check(name, fn) {
  await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 30000))]);
  passed++; console.log('PASS: ' + name);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  const { newApp, signIn, switchDirect, reveal, openPanel, names, layerOpen, settle, background, errors, foreign, plannerState } = h;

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
        map: document.querySelector('#nt-library-layer .lp').dataset.map, panelBg: cs('.lp').backgroundColor, panelFilter: cs('.lp').backdropFilter, cardBg: cs('.lp__card').backgroundColor, cardBorder: cs('.lp__card').borderTopColor };
    });
    assert.equal(st.headPos, 'static'); assert.equal(st.headPad, '0px');
    assert.equal(Math.round(st.closeW), 44); assert.equal(Math.round(st.closeH), 44); assert.equal(st.closeMargin, '0px');
    assert.notEqual(st.moreWeight, '750', 'globalne font-weight przycisków nie przecieka');
    assert.equal(st.backdrop, 'rgba(0, 0, 0, 0)', 'UI23-3: bez przyciemnienia pod panelem (jak panel główny) ' + st.backdrop);
    assert.ok(st.lpWidth <= 440 && st.lpLeft < 20, 'panel w kolumnie po lewej, mapa widoczna obok (' + st.lpWidth + ')');
    assert.ok(st.z > 2600, 'nad planerem i jego nagłówkiem');
    assert.equal(st.map, 'light'); assert.equal(st.tint, '9, 24, 17');
    assert.equal(st.panelBg, 'rgba(9, 24, 17, 0.43)');
    assert.match(st.panelFilter, /blur\(2\.5px\) saturate\(0\.9\)/);
    assert.equal(st.cardBg, 'rgba(38, 57, 51, 0.6)');
    assert.equal(st.cardBorder, 'rgba(195, 211, 200, 0.48)');
    const surfaces = await page.evaluate(() => {
      const cs = sel => getComputedStyle(document.querySelector(sel));
      return { workspace: cs('.workspace').backgroundColor, card: cs('#nt-library-panel').backgroundColor,
        edge: cs('#nt-library-panel').borderTopColor, point: cs('.point-sheet').backgroundColor,
        layers: cs('.nt-layers-sheet').backgroundColor, account: cs('#nt-account-dialog').backgroundColor,
        search: cs('#nt-main-search-panel').backgroundColor, ink: cs('.workspace').color };
    });
    for (const key of ['workspace', 'point', 'layers', 'search']) assert.equal(surfaces[key], st.panelBg, key);
    assert.equal(surfaces.card, st.cardBg); assert.equal(surfaces.edge, st.cardBorder);
    assert.equal(surfaces.account, 'rgb(67, 91, 85)');
    assert.equal(surfaces.ink, 'rgb(247, 249, 246)');
    const lpUi = await page.evaluate(() => {
      const lp = document.querySelector('#nt-library-layer .lp');
      const probe = (cls, attr) => { const b = document.createElement('button'); b.className = cls; if (attr) b.setAttribute(attr[0], attr[1]); lp.appendChild(b);
        const c = getComputedStyle(b); const r = { bg: c.backgroundColor, edge: c.borderTopColor, ink: c.color }; b.remove(); return r; };
      return { lpEdge: getComputedStyle(lp).borderTopColor, close: getComputedStyle(lp.querySelector('.lp__close')).borderTopColor,
        primary: probe('lp__btn lp__btn--primary'), tab: probe('lp__tab', ['aria-selected', 'true']), chip: probe('lp__chip', ['aria-pressed', 'true']), action: probe('lp__action') };
    });
    assert.equal(lpUi.lpEdge, 'rgba(195, 211, 200, 0.85)'); assert.equal(lpUi.close, 'rgba(194, 220, 185, 0.7)');
    for (const key of ['primary', 'chip']) { assert.equal(lpUi[key].bg, 'rgb(98, 109, 53)', key); assert.equal(lpUi[key].ink, 'rgb(247, 249, 246)', key); assert.equal(lpUi[key].edge, 'rgba(195, 211, 200, 0.48)', key); }
    assert.equal(lpUi.tab.bg, 'rgba(82, 104, 97, 0.78)'); assert.equal(lpUi.tab.edge, 'rgba(195, 211, 200, 0.48)');
    assert.equal(lpUi.action.ink, 'rgb(247, 249, 246)'); assert.equal(lpUi.action.edge, 'rgba(194, 220, 185, 0.7)'); assert.equal(lpUi.action.bg, 'rgba(67, 91, 85, 0.28)');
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

  // Z bramką regulaminu zmiana konta zamyka panel i usuwa dane poprzedniego konta; bez niej panel zostaje otwarty dla nowego konta.
  const panelAfterSwitch = async () => { if (!h.TERMS) return; assert.equal(await layerOpen(page), false, 'zmiana konta zamyka panel'); assert.deepEqual(await names(page), [], 'dane poprzedniego konta usunięte'); await openPanel(page); };
  await check('6. bezpośrednia zmiana A → B przy otwartym panelu: spóźniona odpowiedź A nie zmienia interfejsu', async () => {
    await page.evaluate((b) => { window.__ntFake.routes[b] = [window.mkRoute('b-1', 'Trasa Bartka', 59.4)]; window.__ntFake.holdOwners.add('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); }, B.id);
    await openPanel(page);
    await page.waitForFunction(() => window.__ntFake.holds.length === 1);
    await switchDirect(page, B);
    await panelAfterSwitch();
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
    await switchDirect(page, A); await panelAfterSwitch();
    await page.waitForFunction(() => window.__ntFake.holds.length === 1);   // nowe pobranie A czeka
    await page.evaluate(() => { window.__ntFake.holdOwners.add('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'); });
    await switchDirect(page, B); await panelAfterSwitch();
    await page.waitForFunction(() => window.__ntFake.holds.length === 2);
    await page.evaluate((id) => { window.__ntFake.routes[id] = [window.mkRoute('acc-9', 'Trasa Anny po zmianie', 59.6)]; }, A.id);
    await switchDirect(page, A); await panelAfterSwitch();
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

  await check('9. trasa z sekcji „Na tym urządzeniu” otwiera się bezpośrednio w planerze (4c: podgląd, bez właściciela)', async () => {
    await signIn(page, A);
    await openPanel(page);
    await page.waitForSelector('#nt-library-layer .lp__name');
    await page.locator('#nt-library-layer .lp__more[aria-label="Otwórz Gnesta pętla lokalna"]').click();
    assert.equal(await layerOpen(page), false, 'panel zamknięty przed planerem');
    await page.waitForFunction(() => !document.getElementById('nt-integrated-route-overlay').hidden);
    let st = null;
    for (let i = 0; i < 150 && !(st && st.routeId === 'dev-1'); i++) { await sleep(100); st = await plannerState(page); }
    assert.ok(st && st.routeId === 'dev-1', 'trasa lokalna otwarta: ' + JSON.stringify(st));
    assert.equal(st.source, 'device', 'trasa lokalna bez właściciela'); assert.equal(st.preview, true); assert.equal(st.tripsOpen, false);
    assert.deepEqual((await background(page)).inert, before.inert, 'panel nie zostawił inert');
    await page.evaluate(() => document.getElementById('nt-close-planner-btn').click());
    await page.waitForFunction(() => document.getElementById('nt-integrated-route-overlay').hidden);
  });

  await check('10. zmiana konta (A → B oraz A → B → A) unieważnia oczekujące otwarcie trasy w planerze', async () => {
    for (const path of [[B], [B, A]]) {
      // Ramka planera musi ładować się od nowa: wylogowanie ustawia about:blank.
      await page.evaluate(() => window.__ntFake.signOutRemote());
      await page.waitForFunction(() => window.NTPrivateRouteLibrary.account() === null);
      await signIn(page, A);
      let release; h.setPlannerHold({ promise: new Promise((r) => { release = r; }) });
      await openPanel(page);
      await page.waitForSelector('#nt-library-layer .lp__name');
      await page.locator('#nt-library-layer .lp__more').first().click();
      await page.waitForFunction(() => !document.getElementById('nt-integrated-route-overlay').hidden);
      for (const u of path) await switchDirect(page, u, { reopen: false });
      release(); h.setPlannerHold(null); if (h.TERMS) await h.reopenPlanner(page);
      await page.waitForFunction(() => { try { return !!document.getElementById('nt-integrated-route-iframe').contentWindow.NTPlannerSearchBridge; } catch (_) { return false; } }, null, { timeout: 15000 });
      await sleep(600);
      const st = await plannerState(page);
      assert.ok(st, 'planer załadowany');
      assert.equal(st.routeId, null, 'trasa nie otworzyła się po zmianie konta (' + path.length + ')');
      assert.equal(st.points, 0); assert.equal(st.tripsOpen, false);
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

  await check('13b. UI23-3: renderowanie (piksele) — karty „Moich tras” = karty panelu głównego na jasnej i ciemnej mapie', async () => {
    const { context: c2, page: p2 } = await newApp({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1 });
    try {
      await signIn(p2, A);
      // Piksel z dolnego marginesu wewnętrznego karty (bez treści), odczytany ze zrzutu ekranu.
      const pixel = async (sel) => {
        const pt = await p2.evaluate((s) => { const q = document.querySelector(s).getBoundingClientRect(); return { x: Math.round(q.x + q.width / 2), y: Math.round(q.bottom - 3) }; }, sel);
        const png = await p2.screenshot({ clip: { x: pt.x, y: pt.y, width: 1, height: 1 } });
        return p2.evaluate(async (b64) => { const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode();
          const cv = document.createElement('canvas'); cv.width = cv.height = 1; const g = cv.getContext('2d'); g.drawImage(i, 0, 0); return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]; }, png.toString('base64'));
      };
      // Oczekiwany kolor: mapa -> panel rgba(9,24,17,.43) -> karta rgba(38,57,51,.60).
      const expect = (m) => m.map((v, i) => .6 * [38, 57, 51][i] + .4 * (.43 * [9, 24, 17][i] + .57 * v));
      const near = (a, b, label) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= 3, label + ': ' + a + ' vs ' + b.map(Math.round)));
      for (const [hex, rgb] of [['#f2efe9', [242, 239, 233]], ['#24331f', [36, 51, 31]]]) {
        await p2.evaluate((c) => { document.getElementById('map').style.background = c; }, hex);
        await p2.click('#open-workspace-btn'); await sleep(400); await reveal(p2); await sleep(200);
        const main = await pixel('#nt-library-panel');
        await p2.click('#nt-library-open-btn'); await p2.waitForSelector('#nt-library-layer .lp__card'); await sleep(400);
        const card = await pixel('#nt-library-layer .lp__card'), search = await pixel('#nt-library-layer .lp__search');
        near(main, expect(rgb), 'panel główny ' + hex); near(card, main, 'karta Moje trasy ' + hex); near(search, main, 'wyszukiwarka ' + hex);
        await p2.keyboard.press('Escape'); await sleep(300);
      }
    } finally { await c2.close(); }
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
  console.log('Chromium (integracja 4b): ' + passed + '/15 PASS');
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
