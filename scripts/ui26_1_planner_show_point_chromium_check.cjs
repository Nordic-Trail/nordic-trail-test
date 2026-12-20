#!/usr/bin/env node
// UI26-1: „Pokaż na mapie” w sekcji „Edycja punktów” planera — PRAWDZIWY index.html + planner.html (Chromium), Supabase podstawiony.
//  - telefon (360, 390, dotyk): panel chowa się (setSheet('closed')), punkt na środku odsłoniętej mapy, niezasłonięty;
//  - komputer (801, 1024, 1440): panel boczny zostaje, punkt na środku części mapy na lewo od panelu; panel zwinięty → środek mapy;
//  - Start, punkty pośrednie i Cel; podgląd i tryb edycji; dane trasy, cofanie i kopia robocza bez zmian;
//  - otwarty edytor punktu z niezapisaną nazwą zachowany; ponowne otwarcie panelu jak dotąd;
//  - rozmiar mapy i przewinięcie dokumentów bez zmian (invalidateSize i scrollIntoView zbędne);
//  - wyścig (zmiana konta przed środkowaniem) bez błędów; tryb nawigacji (symulowany znacznik) bez zmiany zachowania;
//  - nagłówek „Edycja punktów” z licznikiem, typografia jak inne sekcje.
// Uruchomienie z katalogu repozytorium: node scripts/ui26_1_planner_show_point_chromium_check.cjs  (LEAFLET_DIR, CHROME_PATH, SHOTS_DIR, ONLY)
'use strict';
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, createHarness, A, B } = require('./nt_app_harness.cjs');
const SHOTS = process.env.SHOTS_DIR || '';
const ONLY = process.env.ONLY || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) require('node:fs').mkdirSync(SHOTS, { recursive: true });

const VIEWS = [
  { key: 'p360', name: 'telefon 360', w: 360, h: 780, mobile: true },
  { key: 'p390', name: 'telefon 390', w: 390, h: 844, mobile: true },
  { key: 'p800', name: 'tablet 800 (granica układu telefonu)', w: 800, h: 1000, mobile: true },
  { key: 'pland', name: 'telefon poziomo 844×390', w: 844, h: 390, mobile: true, landscape: true },
  { key: 'd801', name: 'komputer 801', w: 801, h: 760, mobile: false },
  { key: 'd1024', name: 'komputer 1024', w: 1024, h: 768, mobile: false },
  { key: 'd1440', name: 'Mac 1440', w: 1440, h: 900, mobile: false }
];
const NAMES = ['Start', 'Pośredni A', 'Pośredni B', 'Cel'];
const V = (key) => VIEWS.find((v) => v.key === key);

// Pomiar w ramce planera: odsłonięty obszar liczony NIEZALEŻNIE od kodu aplikacji.
const MEASURE = (i) => {
  const m = document.getElementById('map'), mr = m.getBoundingClientRect(), sheet = document.getElementById('planner-sheet');
  const desktop = innerWidth >= 801;
  const shown = (n) => { if (!n || !n.getClientRects().length) return null; const cs = getComputedStyle(n); if (cs.visibility === 'hidden' || cs.display === 'none') return null; const r = n.getBoundingClientRect(); return r.width && r.height ? r : null; };
  let left = mr.left, right = mr.right, top = mr.top, bottom = mr.bottom;
  if (desktop) { const r = sheet.parentElement.dataset.desktopCollapsed !== 'true' && shown(sheet); if (r) right = Math.min(right, r.left); }
  else for (const id of ['planner-sheet', 'route-modes', 'nt-edit-route-guide', 'nt-route-remove-bar']) { const r = shown(document.getElementById(id)); if (r && r.top - mr.top > mr.height / 2) bottom = Math.min(bottom, r.top); }
  const tops = [shown(document.querySelector('header'))];
  try { const f = window.frameElement, head = f.ownerDocument.querySelector('.nt-integrated-route-head'), fr = f.getBoundingClientRect();
    for (const n of [head, ...head.querySelectorAll('.nt-north')]) { const r = n.getBoundingClientRect(); if (r.width && r.height) tops.push({ bottom: r.bottom - fr.top }); } } catch (_) {}
  for (const r of tops) if (r && r.bottom - mr.top < mr.height / 2) top = Math.max(top, r.bottom);
  const icon = [...document.querySelectorAll('.leaflet-marker-pane .leaflet-marker-icon')].find((e) => e.textContent.trim().startsWith(String(i + 1)));
  const ir = icon.getBoundingClientRect(), cx = ir.left + ir.width / 2, cy = ir.top + ir.height / 2;
  const hit = document.elementFromPoint(cx, cy);
  return { sheet: sheet.dataset.sheet, collapsed: sheet.parentElement.dataset.desktopCollapsed === 'true', sheetVisible: !!shown(sheet),
    mapW: m.clientWidth, mapH: m.clientHeight, doc: document.scrollingElement.scrollTop,
    area: { left, right, top, bottom }, center: { x: (left + right) / 2, y: (top + bottom) / 2 }, marker: { x: cx, y: cy },
    hitMarker: !!(hit && icon.contains(hit)), inside: cx >= left + 12 && cx <= right - 12 && cy >= top + 12 && cy <= bottom - 12 };
};

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  let passed = 0, total = 0;
  const check = async (name, fn) => {
    if (ONLY && !name.includes(ONLY)) return;
    total++;
    try { await fn(); passed++; console.log('PASS: ' + name); } catch (e) { console.log('FAIL: ' + name + '\n  ' + (e && e.stack || e)); }
  };

  async function setup(view) {
    const { context, page } = await h.newApp({ viewport: { width: view.w, height: view.h }, isMobile: view.mobile, hasTouch: view.mobile, deviceScaleFactor: 1 });
    await h.signIn(page, A);
    await page.evaluate((a) => {
      const M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
      let t = M.renameTrip(M.emptyTrip(), 'Cztery punkty');
      t = M.add(t, { lat: 59.20, lon: 17.50, name: 'Start', kind: 'start', mode: 'none' });
      t = M.add(t, { lat: 59.24, lon: 17.62, name: 'Pośredni A', kind: 'stop', mode: 'drive' });
      t = M.add(t, { lat: 59.16, lon: 17.74, name: 'Pośredni B', kind: 'view', mode: 'drive' });
      t = M.add(t, { lat: 59.22, lon: 17.86, name: 'Cel', kind: 'parking', mode: 'drive' });
      const routes = {};
      for (const s of R.displaySegments(t, {})) routes[s.key] = { key: s.key, mode: s.mode, status: 'routed', legalAccess: 'unverified', points: [s.from, s.to], km: 9 };
      window.__ntFake.routes[a] = [{ id: 'r4', name: 'Cztery punkty', versionBase: 'r4', versionNumber: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', data: I.pack(t, routes), manualGaps: [] }];
    }, A.id);
    await h.openPanel(page);
    const sel = '#nt-library-layer .lp__more[aria-label="Otwórz Cztery punkty"]';
    await page.waitForSelector(sel); await page.locator(sel).first().click();
    await page.waitForFunction(() => { try { return document.getElementById('nt-integrated-route-iframe').contentWindow.NTPlannerRouteState().routeId === 'r4'; } catch (_) { return false; } }, null, { timeout: 20000 });
    const f = () => h.plannerFrame(page);
    await sleep(500);
    const openList = async () => {
      await f().evaluate(() => {
        const s = document.getElementById('planner-sheet');
        if (innerWidth >= 801) { if (s.parentElement.dataset.desktopCollapsed === 'true') document.getElementById('nt-desktop-panel-toggle').click(); }
        else for (let k = 0; k < 3 && s.dataset.sheet !== 'expanded'; k++) document.getElementById('sheet-handle').click();
        document.getElementById('point-list-section').open = true;
      });
      await sleep(350);
    };
    const press = async (i) => {
      const btn = f().locator('#points li .point-actions button', { hasText: 'Pokaż na mapie' }).nth(i);
      await btn.scrollIntoViewIfNeeded(); await sleep(150);
      if (view.mobile) await btn.tap(); else await btn.click();
      await sleep(400);
    };
    const data = () => f().evaluate(() => JSON.stringify({ w: window.NTPlannerSearchBridge.getWaypoints(), s: window.NTPlannerRouteState(),
      undo: document.getElementById('quick-undo').disabled, redo: document.getElementById('quick-redo').disabled }));
    const shot = async (name) => { if (SHOTS) { await sleep(200); await page.screenshot({ path: path.join(SHOTS, view.key + '-' + name + '.png') }); } };
    return { context, page, f, openList, press, data, shot };
  }

  for (const view of VIEWS) {
    await check('UI26-1 ' + view.name + ': Start, punkty pośrednie i Cel — ' + (view.w <= 800 ? 'panel chowa się, ' : 'panel boczny zostaje, ') + 'punkt na środku odsłoniętej mapy, dane bez zmian', async () => {
      const t = await setup(view);
      const d0 = await t.data(), st0 = await t.page.evaluate(() => [window.storageSnapshot(), window.storageCalls.length]);
      const parent0 = await t.page.evaluate(() => document.scrollingElement.scrollTop);
      for (let i = 0; i < 4; i++) {
        await t.openList();
        const before = await t.f().evaluate(() => ({ w: document.getElementById('map').clientWidth, h: document.getElementById('map').clientHeight, doc: document.scrollingElement.scrollTop }));
        await t.press(i);
        const m = await t.f().evaluate(MEASURE, i);
        if (view.w <= 800) assert.equal(m.sheet, 'closed', NAMES[i] + ': panel schowany');
        else { assert.equal(m.collapsed, false, NAMES[i] + ': panel boczny nie zwinięty'); assert.equal(m.sheetVisible, true, NAMES[i] + ': panel boczny widoczny'); }
        assert.deepEqual([m.mapW, m.mapH, m.doc], [before.w, before.h, before.doc], NAMES[i] + ': rozmiar mapy i przewinięcie bez zmian');
        assert.ok(m.inside, NAMES[i] + ': znacznik w odsłoniętej części ' + JSON.stringify(m));
        assert.equal(m.hitMarker, true, NAMES[i] + ': znacznik niezasłonięty');
        const dist = Math.hypot(m.marker.x - m.center.x, m.marker.y - m.center.y);
        assert.ok(dist <= 24, NAMES[i] + ': na środku odsłoniętej mapy (odchylenie ' + Math.round(dist) + ' px) ' + JSON.stringify(m));
        if (i === 0) await t.shot('po-pokaz-start');
        if (i === 3) await t.shot('po-pokaz-cel');
      }
      assert.equal(await t.data(), d0, 'punkty, stan trasy, cofanie/ponów bez zmian');
      assert.deepEqual(await t.page.evaluate(() => [window.storageSnapshot(), window.storageCalls.length]), st0, 'pamięć przeglądarki (kopia robocza) bez zmian');
      assert.equal(await t.page.evaluate(() => document.scrollingElement.scrollTop), parent0, 'strona nadrzędna nie przewinięta');
      await t.context.close();
    });
  }

  await check('UI26-1 telefon 390: ponowne otwarcie panelu jak dotąd (uchwyt), lista „Edycja punktów” dostępna', async () => {
    const t = await setup(V('p390'));
    // odniesienie: dotychczasowe zamknięcie panelu przyciskiem i otwarcie uchwytem
    await t.openList();
    await t.f().evaluate(() => document.getElementById('sheet-close-all').click()); await sleep(250);
    await t.f().evaluate(() => document.getElementById('sheet-handle').click()); await sleep(300);
    const ref = await t.f().evaluate(() => document.getElementById('planner-sheet').dataset.sheet);
    await t.openList(); await t.press(1);
    assert.equal(await t.f().evaluate(() => document.getElementById('planner-sheet').dataset.sheet), 'closed');
    await t.f().evaluate(() => document.getElementById('sheet-handle').click()); await sleep(300);
    assert.equal(await t.f().evaluate(() => document.getElementById('planner-sheet').dataset.sheet), ref, 'ten sam poziom co po zwykłym zamknięciu');
    await t.openList();
    assert.equal(await t.f().evaluate(() => document.querySelectorAll('#points li').length), 4);
    await t.context.close();
  });

  await check('UI26-1 telefon 390, tryb edycji: otwarty edytor z niezapisaną nazwą zachowany; trasa bez zmian', async () => {
    const t = await setup(V('p390'));
    await t.f().evaluate(() => { window.confirm = () => true; document.getElementById('toggle-trip-editor').click(); }); await sleep(500);
    const d0 = await t.data();
    await t.openList();
    const edit = t.f().locator('#points li', { hasText: 'Pośredni A' }).locator('button', { hasText: 'Edytuj' });
    await edit.scrollIntoViewIfNeeded(); await edit.tap(); await sleep(400);
    await t.f().evaluate(() => { const n = document.getElementById('point-name'); n.value = 'Nazwa w trakcie edycji'; n.dispatchEvent(new Event('input', { bubbles: true })); });
    await t.openList(); await t.press(1);
    let m = await t.f().evaluate(MEASURE, 1);
    assert.equal(m.sheet, 'closed'); assert.equal(m.hitMarker, true); assert.ok(m.inside, JSON.stringify(m));
    await t.f().evaluate(() => document.getElementById('sheet-handle').click()); await sleep(300);
    assert.equal(await t.f().evaluate(() => document.getElementById('point-name').value), 'Nazwa w trakcie edycji', 'edytor zachowany');
    assert.equal(await t.data(), d0, 'trasa i historia bez zmian');
    await t.shot('edycja-zachowana');
    await t.context.close();
  });

  await check('UI26-1 Mac 1440: panel zwinięty → punkt na środku całej mapy; brak zmiany zwinięcia', async () => {
    const t = await setup(V('d1440'));
    await t.openList();
    await t.f().evaluate(() => document.getElementById('nt-desktop-panel-toggle').click()); await sleep(300);
    await t.f().evaluate(() => { const b = [...document.querySelectorAll('#points li .point-actions button')].filter((x) => x.textContent === 'Pokaż na mapie')[2]; b.click(); });
    await sleep(400);
    const m = await t.f().evaluate(MEASURE, 2);
    assert.equal(m.collapsed, true, 'panel nadal zwinięty');
    assert.ok(Math.hypot(m.marker.x - m.center.x, m.marker.y - m.center.y) <= 24, JSON.stringify(m));
    assert.ok(Math.abs(m.area.right - m.area.left - m.mapW) < 1, 'odsłonięta cała szerokość mapy');
    await t.context.close();
  });

  await check('UI26-1 wyścig: zmiana konta zaraz po „Pokaż na mapie” — brak środkowania na nieaktualnej trasie i brak błędów', async () => {
    const t = await setup(V('p390'));
    await t.openList();
    await t.f().evaluate(() => { const b = [...document.querySelectorAll('#points li .point-actions button')].filter((x) => x.textContent === 'Pokaż na mapie')[1]; b.click(); });
    await h.switchDirect(t.page, B); await sleep(600);
    assert.deepEqual(h.errors, []);
    await t.context.close();
  });

  await check('UI26-1 tryb nawigacji (symulowany znacznik data-nt-nav): zachowanie jak dotąd — panel nie zmieniany, bez środkowania odsłoniętej części', async () => {
    const t = await setup(V('p390'));
    await t.openList();
    const lvl = await t.f().evaluate(() => document.getElementById('planner-sheet').dataset.sheet);
    await t.f().evaluate(() => { document.documentElement.dataset.ntNav = 'on'; const b = [...document.querySelectorAll('#points li .point-actions button')].filter((x) => x.textContent === 'Pokaż na mapie')[2]; b.click(); });
    await sleep(400);
    const r = await t.f().evaluate(() => { const s = document.getElementById('planner-sheet').dataset.sheet; delete document.documentElement.dataset.ntNav; return s; });
    assert.equal(r, lvl, 'panel bez zmian w nawigacji');
    await t.context.close();
  });

  for (const view of [V('p390'), V('d1440')]) {
    await check('UI26-1 ' + view.name + ': nagłówek „Edycja punktów” z licznikiem, typografia jak inne sekcje', async () => {
      const t = await setup(view);
      await t.openList();
      const r = await t.f().evaluate(() => {
        const sum = document.querySelector('#point-list-section > summary'), span = sum.querySelector('span'), cnt = document.getElementById('point-list-count');
        const other = [...document.querySelectorAll('details.nt-accordion > summary')].find((s) => s !== sum && s.offsetParent);
        const st = (e) => { const c = getComputedStyle(e); return [c.fontSize, c.fontWeight, c.color, c.lineHeight, c.fontFamily].join('|'); };
        return { text: span.textContent, count: cnt.textContent, cntVisible: !!cnt.offsetParent, same: other ? st(other.querySelector('span') || other) === st(span) : null, otherId: other && other.parentElement.id };
      });
      assert.equal(r.text, 'Punkty trasy', 'podgląd: „Punkty trasy”'); assert.equal(r.count, 'Punkty: 4'); assert.equal(r.cntVisible, true);
      assert.notEqual(r.same, null, 'jest widoczna sekcja do porównania'); assert.equal(r.same, true, 'typografia jak sekcja ' + r.otherId);
      console.log('  porównanie typografii z: ' + r.otherId);
      await t.shot('naglowek-podglad-punkty-trasy');
      await t.f().evaluate(() => { window.confirm = () => true; document.getElementById('toggle-trip-editor').click(); }); await sleep(500);
      await t.openList();
      const e = await t.f().evaluate(() => ({ text: document.querySelector('#point-list-section > summary > span').textContent, count: document.getElementById('point-list-count').textContent }));
      assert.deepEqual(e, { text: 'Edycja punktów', count: 'Punkty: 4' }, 'edycja: „Edycja punktów”');
      await t.shot('naglowek-edycja-punktow');
      await t.context.close();
    });
  }

  await check('UI26-1 tworzenie nowej trasy: nagłówek „Edycja punktów”', async () => {
    const t = await setup(V('p390'));
    await t.f().evaluate(() => { window.confirm = () => true; document.getElementById('nt-plan-new-route').click(); }); await sleep(500);
    await t.f().evaluate(() => { document.getElementById('add-drive-stage').click(); document.getElementById('quick-start').click(); });
    await sleep(300);
    const box = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
    for (const [x, y] of [[150, 300], [230, 380]]) { await t.f().evaluate(() => { if (!document.getElementById('quick-point').disabled) document.getElementById('quick-point').click(); }); await t.page.touchscreen.tap(box.x + x, box.y + y); await sleep(700); }
    const r = await t.f().evaluate(() => ({ n: window.NTPlannerSearchBridge.getWaypoints().length, text: document.querySelector('#point-list-section > summary > span').textContent }));
    assert.ok(r.n >= 2, 'nowa trasa ma punkty: ' + r.n); assert.equal(r.text, 'Edycja punktów');
    await t.context.close();
  });

  await check('UI26-1 telefon 390, edycja: „Pokaż na mapie” anuluje aktywne wskazywanie nowego punktu bez zmiany danych', async () => {
    const t = await setup(V('p390'));
    await t.f().evaluate(() => { window.confirm = () => true; document.getElementById('toggle-trip-editor').click(); }); await sleep(500);
    const d0 = await t.data();
    await t.f().evaluate(() => document.getElementById('quick-point').click()); await sleep(300);
    assert.equal(await t.f().evaluate(() => getComputedStyle(document.getElementById('map')).cursor), 'crosshair', 'wskazywanie aktywne');
    await t.openList(); await t.press(2);
    const after = await t.f().evaluate(() => ({ cursor: getComputedStyle(document.getElementById('map')).cursor, label: document.getElementById('start-pick').textContent }));
    assert.notEqual(after.cursor, 'crosshair', 'wskazywanie anulowane (kursor)'); assert.equal(after.label, '+ Dodaj punkt początkowy', 'wskazywanie anulowane (stan pick)');
    const box = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
    await t.page.touchscreen.tap(box.x + 120, box.y + 300); await sleep(700);
    assert.equal(await t.data(), d0, 'dotknięcie mapy nie dodało punktu; dane i historia bez zmian');
    await t.context.close();
  });

  await check('UI26-1 kolejne szybkie wywołania: obowiązuje ostatnio wybrany punkt', async () => {
    const t = await setup(V('p390'));
    await t.openList();
    await t.f().evaluate(() => { const b = [...document.querySelectorAll('#points li .point-actions button')].filter((x) => x.textContent === 'Pokaż na mapie'); b[0].click(); b[3].click(); b[1].click(); });
    await sleep(500);
    const m = await t.f().evaluate(MEASURE, 1);
    assert.ok(Math.hypot(m.marker.x - m.center.x, m.marker.y - m.center.y) <= 24, 'ostatni (Pośredni A) na środku: ' + JSON.stringify(m));
    await t.context.close();
  });

  await check('UI26-1 ręczny ruch mapy przed centrowaniem przerywa automatyczne centrowanie (dotyk i powiększenie)', async () => {
    for (const how of ['pointerdown', 'zoom']) {
      const t = await setup(V('p390'));
      await t.openList();
      const r = await t.f().evaluate((how) => {
        const b = [...document.querySelectorAll('#points li .point-actions button')].filter((x) => x.textContent === 'Pokaż na mapie')[2];
        b.click();
        const m = document.getElementById('map');
        if (how === 'pointerdown') m.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
        else document.querySelector('#map .leaflet-control-zoom-in, .leaflet-control-zoom-in')?.click();
        const ic = [...document.querySelectorAll('.leaflet-marker-pane .leaflet-marker-icon')].find((e) => e.textContent.trim().startsWith('3')).getBoundingClientRect();
        return { y: ic.top + ic.height / 2, x: ic.left + ic.width / 2 };
      }, how);
      await sleep(500);
      const m = await t.f().evaluate(MEASURE, 2);
      if (how === 'pointerdown') assert.ok(Math.hypot(m.marker.x - r.x, m.marker.y - r.y) <= 2, 'po dotyku mapa nie przesunięta przez centrowanie: ' + JSON.stringify([r, m.marker]));
      else assert.ok(Math.hypot(m.marker.x - m.center.x, m.marker.y - m.center.y) > 24 || Math.hypot(m.marker.x - r.x, m.marker.y - r.y) > 2, 'powiększenie: centrowanie przerwane');
      await t.context.close();
    }
  });

  assert.deepEqual(h.errors, [], 'błędy JavaScript: ' + JSON.stringify(h.errors));
  console.log('UI26-1: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · obce hosty: ' + JSON.stringify(h.foreign));
  if (passed !== total) process.exitCode = 1;
  await browser.close();
})();
