#!/usr/bin/env node
// UI26-1.1: ponowne otwarcie panelu planera po „Pokaż na mapie” — PRAWDZIWY index.html + planner.html (Chromium), Supabase podstawiony.
// Krok sprawdzany = JEDNO prawdziwe dotknięcie uchwytu (touchscreen.tap w miejscu uchwytu) albo prawdziwy gest palca
// (CDP Input.dispatchTouchEvent). Test NIE rozwija panelu programowo i NIE otwiera sekcji „Edycja punktów” po tym kroku.
// Widoczność karty punktu = w obszarze widocznym przewijanej zawartości panelu i okna, element w punkcie środka
// przycisku to ten przycisk, brak display:none/visibility:hidden.
//  - edycja zapisanej trasy (4 i 20 punktów), telefon 360/390 oraz 800 px;
//  - kolejno różne punkty; długa lista — pozycja listy przywrócona (±1 karta);
//  - gest palca w górę: wysokość wybrana palcem zachowana, karta widoczna, przewijanie palcem działa, gest w dół zamyka;
//  - ręczne przewinięcie zawartości przed przywróceniem ma pierwszeństwo (kontrola pozytywna bez dotyku);
//  - wielokrotne zamykanie/otwieranie w aktywnej edycji → zawsze „expanded”;
//  - otwarty edytor z niezapisaną nazwą, punkty, geometria, historia, kopia robocza bez zmian;
//  - tworzenie nowej trasy po „Pokaż na mapie” → „expanded”; zwykłe rozpoczęcie planowania i podgląd → „compact” jak dotąd;
//  - komputer 1440 i telefon poziomo: bez zmian zachowania panelu.
// Uruchomienie z katalogu repozytorium: node scripts/ui26_1_1_sheet_restore_chromium_check.cjs  (LEAFLET_DIR, CHROME_PATH, SHOTS_DIR, ONLY)
'use strict';
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, createHarness, A, B } = require('./nt_app_harness.cjs');
const SHOTS = process.env.SHOTS_DIR || '';
const ONLY = process.env.ONLY || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) require('node:fs').mkdirSync(SHOTS, { recursive: true });

const VIEWS = {
  p360: { key: 'p360', name: 'telefon 360', w: 360, h: 780, mobile: true },
  p390: { key: 'p390', name: 'telefon 390', w: 390, h: 844, mobile: true },
  p800: { key: 'p800', name: 'tablet 800', w: 800, h: 1000, mobile: true },
  pland: { key: 'pland', name: 'telefon poziomo 844×390', w: 844, h: 390, mobile: true },
  d1440: { key: 'd1440', name: 'Mac 1440', w: 1440, h: 900, mobile: false }
};

// Rzeczywista widoczność karty punktu nr i (0-based) w ramce planera.
const VISIBLE = (i) => {
  const sheet = document.getElementById('planner-sheet'), box = document.getElementById('nt-sheet-scroll');
  const sec = document.getElementById('point-list-section'), li = document.querySelectorAll('#points > li')[i];
  const hidden = (n) => { for (let e = n; e && e.nodeType === 1; e = e.parentElement) { const c = getComputedStyle(e); if (c.display === 'none' || c.visibility === 'hidden') return true; } return false; };
  const scroller = (() => { for (let e = li && li.parentElement; e; e = e.parentElement) { const c = getComputedStyle(e); if (/(auto|scroll)/.test(c.overflowY) && e.scrollHeight > e.clientHeight) return e; } return box; })();
  const sr = scroller.getBoundingClientRect();
  const out = { sheet: sheet.dataset.sheet, open: sec.open, scroller: scroller.id || scroller.tagName, scroll: scroller.scrollTop, buttons: [] };
  if (!li) return out;
  for (const b of li.querySelectorAll('button')) {
    const r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    out.buttons.push({ t: b.textContent, ok: !hidden(b) && r.height > 0 && r.top >= sr.top - 1 && r.bottom <= sr.bottom + 1 && r.top >= 0 && r.bottom <= innerHeight && !!hit && (hit === b || b.contains(hit)) });
  }
  out.cardH = li.getBoundingClientRect().height;
  out.visible = out.buttons.length > 0 && out.buttons.every((b) => b.ok);
  return out;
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

  async function setup(view, n = 4) {
    const { context, page } = await h.newApp({ viewport: { width: view.w, height: view.h }, isMobile: view.mobile, hasTouch: view.mobile, deviceScaleFactor: 1 });
    await h.signIn(page, A);
    await page.evaluate(([a, n]) => {
      const M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
      let t = M.renameTrip(M.emptyTrip(), 'Trasa testowa');
      for (let k = 0; k < n; k++) t = M.add(t, { lat: 59.20 + 0.03 * Math.sin(k), lon: 17.40 + 0.03 * k, name: k === 0 ? 'Start' : k === n - 1 ? 'Cel' : 'Punkt ' + (k + 1), kind: k === 0 ? 'start' : 'stop', mode: k === 0 ? 'none' : 'drive' });
      const routes = {};
      for (const s of R.displaySegments(t, {})) routes[s.key] = { key: s.key, mode: s.mode, status: 'routed', legalAccess: 'unverified', points: [s.from, s.to], km: 3 };
      window.__ntFake.routes[a] = [{ id: 'rt', name: 'Trasa testowa', versionBase: 'rt', versionNumber: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', data: I.pack(t, routes), manualGaps: [] }];
    }, [A.id, n]);
    await h.openPanel(page);
    const sel = '#nt-library-layer .lp__more[aria-label="Otwórz Trasa testowa"]';
    await page.waitForSelector(sel); await page.locator(sel).first().click();
    await page.waitForFunction(() => { try { return document.getElementById('nt-integrated-route-iframe').contentWindow.NTPlannerRouteState().routeId === 'rt'; } catch (_) { return false; } }, null, { timeout: 20000 });
    const f = () => h.plannerFrame(page);
    await sleep(500);
    const level = () => f().evaluate(() => document.getElementById('planner-sheet').dataset.sheet);
    // Przygotowanie (przed krokiem sprawdzanym): panel rozwinięty, lista otwarta.
    const openList = async () => {
      await f().evaluate(() => {
        const s = document.getElementById('planner-sheet');
        for (let k = 0; k < 3 && s.dataset.sheet !== 'expanded'; k++) document.getElementById('sheet-handle').click();
        document.getElementById('point-list-section').open = true;
      });
      await sleep(350);
    };
    const enterEdit = async () => { await f().evaluate(() => { window.confirm = () => true; document.getElementById('toggle-trip-editor').click(); }); await sleep(500); };
    const handleXY = async () => {
      const fb = await page.locator('#nt-integrated-route-iframe').boundingBox();
      const r = await f().evaluate(() => { const b = document.getElementById('sheet-handle').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
      return { x: fb.x + r.x, y: fb.y + r.y };
    };
    // KROK SPRAWDZANY: jedno prawdziwe dotknięcie uchwytu.
    const tapHandle = async () => { const p = await handleXY(); await page.touchscreen.tap(p.x, p.y); await sleep(450); };
    const show = async (i) => {
      const btn = f().locator('#points > li .point-actions button', { hasText: 'Pokaż na mapie' }).nth(i);
      await btn.scrollIntoViewIfNeeded(); await sleep(150);
      const before = await f().evaluate(VISIBLE, i);
      if (view.mobile) await btn.tap(); else await btn.click();
      await sleep(450);
      return before;
    };
    const vis = (i) => f().evaluate(VISIBLE, i);
    const data = () => f().evaluate(() => JSON.stringify({ w: window.NTPlannerSearchBridge.getWaypoints(), s: window.NTPlannerRouteState(),
      undo: document.getElementById('quick-undo').disabled, redo: document.getElementById('quick-redo').disabled }));
    const shot = async (name) => { if (SHOTS) { await sleep(200); await page.screenshot({ path: path.join(SHOTS, view.key + '-' + name + '.png') }); } };
    return { context, page, f, level, openList, enterEdit, handleXY, tapHandle, show, vis, data, shot };
  }

  for (const key of ['p360', 'p390', 'p800']) {
    const view = VIEWS[key];
    await check('UI26-1.1 ' + view.name + ', edycja zapisanej trasy (4 pkt): jedno dotknięcie uchwytu → expanded, „Edycja punktów” otwarta, karta widoczna', async () => {
      const t = await setup(view, 4);
      await t.enterEdit(); await t.openList();
      const d0 = await t.data(), st0 = await t.page.evaluate(() => [window.storageSnapshot(), window.storageCalls.length]);
      await t.show(2);
      assert.equal(await t.level(), 'closed', 'panel schowany po „Pokaż na mapie”');
      await t.tapHandle();
      const v = await t.vis(2);
      assert.equal(v.sheet, 'expanded', 'jedno dotknięcie → expanded ' + JSON.stringify(v));
      assert.equal(v.open, true, 'sekcja „Edycja punktów” rozwinięta');
      assert.equal(v.visible, true, 'karta punktu 3 rzeczywiście widoczna ' + JSON.stringify(v));
      assert.ok(v.buttons.some((b) => b.t === 'Edytuj'), 'przycisk „Edytuj” w karcie');
      await t.shot('edycja-4pkt-po-jednym-dotknieciu');
      assert.equal(await t.data(), d0, 'punkty, geometria, historia bez zmian');
      assert.deepEqual(await t.page.evaluate(() => [window.storageSnapshot(), window.storageCalls.length]), st0, 'kopia robocza bez zmian');
      await t.context.close();
    });
  }

  await check('UI26-1.1 telefon 390, długa trasa (20 pkt): pozycja listy przywrócona, kolejno punkty 3 → 15 → 1 → 20', async () => {
    const t = await setup(VIEWS.p390, 20);
    await t.enterEdit(); await t.openList();
    const d0 = await t.data();
    for (const i of [2, 14, 0, 19]) {
      await t.openList();
      const before = await t.show(i);
      await t.tapHandle();
      const v = await t.vis(i);
      assert.equal(v.sheet, 'expanded', 'pkt ' + (i + 1) + ': expanded');
      assert.equal(v.visible, true, 'pkt ' + (i + 1) + ': karta widoczna ' + JSON.stringify(v));
      assert.ok(Math.abs(v.scroll - before.scroll) <= v.cardH + 1, 'pkt ' + (i + 1) + ': przewinięcie ±1 karta (' + before.scroll + ' → ' + v.scroll + ')');
      if (i === 14) await t.shot('dluga-lista-pkt15');
    }
    assert.equal(await t.data(), d0, 'trasa i historia bez zmian');
    await t.context.close();
  });

  await check('UI26-1.1 telefon 390, edycja: otwarty edytor z niezapisaną nazwą zachowany i widoczny po jednym dotknięciu', async () => {
    const t = await setup(VIEWS.p390, 6);
    await t.enterEdit(); await t.openList();
    const d0 = await t.data();
    const edit = t.f().locator('#points > li').nth(3).locator('button', { hasText: 'Edytuj' });
    await edit.scrollIntoViewIfNeeded(); await edit.tap(); await sleep(400);
    await t.f().evaluate(() => { const n = document.getElementById('point-name'); n.value = 'Nazwa w trakcie edycji'; n.dispatchEvent(new Event('input', { bubbles: true })); });
    await t.openList(); await t.show(3);
    await t.tapHandle();
    const r = await t.f().evaluate(() => ({ v: document.getElementById('point-name').value, rendered: !!document.getElementById('point-name').offsetParent, sheet: document.getElementById('planner-sheet').dataset.sheet }));
    assert.deepEqual(r, { v: 'Nazwa w trakcie edycji', rendered: true, sheet: 'expanded' }, 'edytor zachowany i wyrenderowany');
    assert.equal((await t.vis(3)).visible, true, 'karta punktu widoczna');
    assert.equal(await t.data(), d0, 'trasa i historia bez zmian');
    await t.shot('edytor-zachowany');
    await t.context.close();
  });

  await check('UI26-1.1 telefon 390, gest palca w górę ze stanu closed: wysokość z gestu, karta widoczna, przewijanie palcem, gest w dół zamyka', async () => {
    const t = await setup(VIEWS.p390, 20);
    await t.enterEdit(); await t.openList();
    await t.show(14);
    const cdp = await t.context.newCDPSession(t.page);
    const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y) }] });
    const p = await t.handleXY();
    const targetY = p.y - 420;
    await touch('touchStart', p.x, p.y);
    for (let k = 1; k <= 12; k++) { await touch('touchMove', p.x, p.y - (p.y - targetY) * k / 12); await sleep(16); }
    await touch('touchEnd'); await sleep(500);
    const r = await t.f().evaluate(() => { const s = document.getElementById('planner-sheet'); return { sheet: s.dataset.sheet, height: s.getBoundingClientRect().height, cap: s.style.getPropertyValue('--nt-sheet-height') }; });
    assert.equal(r.sheet, 'expanded', 'gest → expanded');
    assert.ok(r.cap && Math.abs(parseFloat(r.cap) - r.height) <= 2 && r.height >= 380 && r.height <= 470, 'wysokość wybrana palcem zachowana ' + JSON.stringify(r));
    let v = await t.vis(14);
    assert.equal(v.visible, true, 'karta 15 widoczna po geście ' + JSON.stringify(v));
    await t.shot('gest-palca');
    // przewijanie zawartości palcem nadal działa (gest na liście, nie na uchwycie)
    const fb = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
    const box = await t.f().evaluate(() => { const b = document.getElementById('nt-sheet-scroll').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, s: document.getElementById('nt-sheet-scroll').scrollTop }; });
    await touch('touchStart', fb.x + box.x, fb.y + box.y + 60);
    for (let k = 1; k <= 8; k++) { await touch('touchMove', fb.x + box.x, fb.y + box.y + 60 + 15 * k); await sleep(16); }
    await touch('touchEnd'); await sleep(500);
    const s2 = await t.f().evaluate(() => document.getElementById('nt-sheet-scroll').scrollTop);
    assert.ok(s2 < box.s - 30, 'przewinięcie palcem działa (' + box.s + ' → ' + s2 + ')');
    assert.equal(await t.level(), 'expanded', 'przewijanie nie zmienia poziomu panelu');
    // gest w dół na uchwycie zamyka
    const q = await t.handleXY();
    await touch('touchStart', q.x, q.y);
    for (let k = 1; k <= 12; k++) { await touch('touchMove', q.x, Math.min(VIEWS.p390.h - 2, q.y + 40 * k)); await sleep(16); }
    await touch('touchEnd'); await sleep(500);
    assert.equal(await t.level(), 'closed', 'gest w dół zamyka panel');
    // niski panel wybrany palcem (karta mogłaby wypaść poza widok przy samym zachowaniu pozycji)
    await t.openList();
    // użytkownik przewija listę tak, że karta 18 jest przy dolnej krawędzi wysokiego panelu
    await t.f().evaluate(() => { const box = document.getElementById('nt-sheet-scroll'), c = document.querySelectorAll('#points > li')[17].getBoundingClientRect(), r = box.getBoundingClientRect(); box.scrollTop += c.bottom - r.bottom + 4; });
    await sleep(150);
    console.log('  przed: ' + JSON.stringify((await t.show(17)).scroll));
    const z = await t.handleXY();
    await touch('touchStart', z.x, z.y);
    for (let k = 1; k <= 8; k++) { await touch('touchMove', z.x, z.y - 260 * k / 8); await sleep(16); }
    await touch('touchEnd'); await sleep(500);
    const low = await t.f().evaluate(() => { const s = document.getElementById('planner-sheet'); return { sheet: s.dataset.sheet, height: s.getBoundingClientRect().height }; });
    assert.equal(low.sheet, 'expanded'); assert.ok(low.height >= 230 && low.height <= 300, 'niska wysokość z gestu zachowana ' + JSON.stringify(low));
    v = await t.vis(17); console.log('  niski panel: ' + JSON.stringify([low, v.scroll, v.buttons.map(b=>b.ok)]));
    assert.equal(v.visible, true, 'karta 18 widoczna w niskim panelu ' + JSON.stringify(v));
    await t.shot('gest-palca-niski-panel');
    await t.context.close();
  });

  await check('UI26-1.1 telefon 390: ręczne przewinięcie zawartości przed przywróceniem ma pierwszeństwo (z kontrolą pozytywną)', async () => {
    const t = await setup(VIEWS.p390, 20);
    await t.enterEdit();
    const run = async (userScroll) => {
      await t.openList();
      const before = await t.show(14);
      const r = await t.f().evaluate(async (userScroll) => {
        const box = document.getElementById('nt-sheet-scroll');
        document.getElementById('sheet-handle').click();
        if (userScroll) { box.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true })); box.scrollTop = 37; }
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
        await new Promise((r) => setTimeout(r, 200));
        return box.scrollTop;
      }, userScroll);
      return { before: before.scroll, after: r };
    };
    const ctl = await run(false);
    assert.ok(Math.abs(ctl.after - ctl.before) < 200 && ctl.after > 200, 'kontrola: bez dotyku pozycja przywrócona ' + JSON.stringify(ctl));
    const man = await run(true);
    assert.equal(man.after, 37, 'ręczne przewinięcie nie nadpisane ' + JSON.stringify(man));
    await t.context.close();
  });

  await check('UI26-1.1 telefon 390, aktywna edycja: wielokrotne zamykanie i otwieranie → zawsze expanded jednym dotknięciem', async () => {
    const t = await setup(VIEWS.p390, 6);
    await t.enterEdit(); await t.openList();
    const d0 = await t.data();
    for (let k = 0; k < 3; k++) {
      await t.f().evaluate(() => document.getElementById('sheet-close-all').click()); await sleep(250);
      assert.equal(await t.level(), 'closed');
      await t.tapHandle();
      assert.equal(await t.level(), 'expanded', 'zamknięcie ×, otwarcie ' + (k + 1));
      await t.tapHandle();
      assert.notEqual(await t.level(), 'expanded', 'dotknięcie przy expanded zwija jak dotąd');
      await t.f().evaluate(() => document.getElementById('sheet-close-all').click()); await sleep(250);
      await t.tapHandle();
      assert.equal(await t.level(), 'expanded');
    }
    for (const i of [1, 4, 2]) {
      await t.openList(); await t.show(i); await t.tapHandle();
      const v = await t.vis(i);
      assert.equal(v.visible, true, 'po „Pokaż na mapie” pkt ' + (i + 1) + ' widoczny');
      await t.f().evaluate(() => document.getElementById('sheet-close-all').click()); await sleep(250);
      await t.tapHandle();
      assert.equal(await t.level(), 'expanded', 'kolejne zwykłe otwarcie → expanded');
    }
    const label = await t.f().evaluate(() => { document.getElementById('sheet-close-all').click(); return document.getElementById('sheet-handle').getAttribute('aria-label'); });
    assert.equal(label, 'Otwórz panel planowania');
    assert.equal(await t.data(), d0, 'trasa i historia bez zmian');
    await t.context.close();
  });

  await check('UI26-1.1 telefon 390, podgląd zapisanej trasy: bez zmian — po „Pokaż na mapie” pierwsze dotknięcie → compact', async () => {
    const t = await setup(VIEWS.p390, 4);
    await t.openList(); await t.show(1);
    await t.tapHandle();
    assert.equal(await t.level(), 'compact');
    await t.f().evaluate(() => document.getElementById('sheet-close-all').click()); await sleep(250);
    await t.tapHandle();
    assert.equal(await t.level(), 'compact');
    await t.context.close();
  });

  await check('UI26-1.1 telefon 390, tworzenie nowej trasy: zwykłe rozpoczęcie → compact; po „Pokaż na mapie” → expanded i karta widoczna', async () => {
    const t = await setup(VIEWS.p390, 4);
    await t.f().evaluate(() => { window.confirm = () => true; document.getElementById('nt-plan-new-route').click(); }); await sleep(500);
    await t.f().evaluate(() => document.getElementById('sheet-close-all').click()); await sleep(250);
    await t.tapHandle();
    assert.equal(await t.level(), 'compact', 'zwykłe rozpoczęcie planowania bez zmian');
    await t.f().evaluate(() => { document.getElementById('add-drive-stage').click(); document.getElementById('quick-start').click(); });
    await sleep(300);
    const box = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
    await t.page.touchscreen.tap(box.x + 120, box.y + 260); await sleep(700);
    for (const [x, y] of [[180, 320], [250, 280], [140, 380]]) { await t.f().evaluate(() => { if (!document.getElementById('quick-point').disabled) document.getElementById('quick-point').click(); }); await t.page.touchscreen.tap(box.x + x, box.y + y); await sleep(700); }
    const st = await t.f().evaluate(() => ({ n: window.NTPlannerSearchBridge.getWaypoints().length, edit: !document.getElementById('trip-edit-section').hidden, ro: document.getElementById('planner-sheet').dataset.accountPreview }));
    assert.ok(st.n >= 3, 'nowa trasa ma punkty ' + JSON.stringify(st));
    const d0 = await t.data();
    await t.openList(); await t.show(1);
    assert.equal(await t.level(), 'closed');
    await t.tapHandle();
    const v = await t.vis(1);
    assert.equal(v.sheet, 'expanded', 'nowa trasa po „Pokaż na mapie” → expanded ' + JSON.stringify(st));
    assert.equal(v.open, true); assert.equal(v.visible, true, 'karta widoczna ' + JSON.stringify(v));
    assert.equal(await t.data(), d0, 'punkty nowej trasy bez zmian');
    await t.shot('nowa-trasa-po-pokaz');
    console.log('  stan nowej trasy: ' + JSON.stringify(st));
    await t.context.close();
  });

  // ---------- UI26-1.2: nieudane gesty otwierania ----------
  // Prawdziwe zdarzenia dotyku (CDP). Wariant: 'up' = puszczenie po krótkim ruchu; 'cancel' = touchCancel → pointercancel;
  // 'lost' = releasePointerCapture w trakcie gestu → lostpointercapture. hook(f) wykonywany w trakcie gestu.
  async function gestureKit(t) {
    const cdp = await t.context.newCDPSession(t.page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x: Math.round(x), y: Math.round(y) }] });
    // licznik nasłuchów aplikacji na przewijanej zawartości panelu (instrumentacja wyłącznie w teście)
    await t.f().evaluate(() => {
      if (window.__ntL) return;
      const box = document.getElementById('nt-sheet-scroll'), live = new Set(), key = (t, fn, o) => t + '|' + (o === true || (o && o.capture) ? 1 : 0) + '|' + fn.__id;
      let n = 0; const id = (fn) => fn.__id || (fn.__id = ++n);
      const add = box.addEventListener, rem = box.removeEventListener;
      box.addEventListener = function (t, fn, o) { id(fn); live.add(key(t, fn, o)); return add.call(this, t, fn, o); };
      box.removeEventListener = function (t, fn, o) { if (fn.__id) live.delete(key(t, fn, o)); return rem.call(this, t, fn, o); };
      window.__ntL = live;
      document.getElementById('sheet-handle').addEventListener('pointerdown', (e) => { window.__pid = e.pointerId; }, true);
    });
    const gesture = async (dy, mode = 'up', hook = null) => {
      const p = await t.handleXY();
      await touch('touchStart', p.x, p.y);
      const steps = 4;
      for (let k = 1; k <= steps; k++) { await touch('touchMove', p.x, p.y - dy * k / steps); await sleep(20); }
      await sleep(80); // > 2 klatki: przywracanie z ruchu zdążyło wystartować
      if (hook) await hook();
      if (mode === 'cancel') await touch('touchCancel');
      else if (mode === 'lost') { await t.f().evaluate(() => document.getElementById('sheet-handle').releasePointerCapture(window.__pid)); await sleep(50); await touch('touchEnd'); }
      else await touch('touchEnd');
      await sleep(350);
    };
    const state = () => t.f().evaluate(() => ({ sheet: document.getElementById('planner-sheet').dataset.sheet, label: document.getElementById('sheet-handle').getAttribute('aria-label'),
      open: document.getElementById('point-list-section').open, listeners: window.__ntL.size }));
    return { touch, gesture, state };
  }

  for (const kind of ['edycja zapisanej trasy', 'nowa trasa']) {
    await check('UI26-1.2 telefon 390, ' + kind + ': kilka nieudanych gestów (6, 9, 12 px, pointercancel, lostpointercapture) → zapis zachowany, brak nasłuchów; potem jedno dotknięcie → właściwa karta', async () => {
      const t = await setup(VIEWS.p390, kind === 'nowa trasa' ? 4 : 20);
      let idx = 14;
      if (kind === 'nowa trasa') {
        await t.f().evaluate(() => { window.confirm = () => true; document.getElementById('nt-plan-new-route').click(); }); await sleep(500);
        await t.f().evaluate(() => { document.getElementById('add-drive-stage').click(); document.getElementById('quick-start').click(); }); await sleep(300);
        const box = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
        await t.page.touchscreen.tap(box.x + 120, box.y + 260); await sleep(700);
        for (const [x, y] of [[180, 320], [250, 280], [140, 380], [200, 230], [260, 360]]) { await t.f().evaluate(() => { if (!document.getElementById('quick-point').disabled) document.getElementById('quick-point').click(); }); await t.page.touchscreen.tap(box.x + x, box.y + y); await sleep(700); }
        idx = 3;
      } else await t.enterEdit();
      const g = await gestureKit(t);
      await t.openList();
      const d0 = await t.data(), st0 = await t.page.evaluate(() => [window.storageSnapshot(), window.storageCalls.length]);
      const before = await t.show(idx);
      const L0 = (await g.state()).listeners;
      await t.f().evaluate(() => { document.getElementById('point-list-section').open = false; }); // stan sekcji do odtworzenia
      for (const [dy, mode] of [[6, 'up'], [9, 'up'], [12, 'up'], [40, 'cancel'], [40, 'lost'], [9, 'up']]) {
        await g.gesture(dy, mode);
        const s = await g.state();
        // open:false = stan sekcji sprzed gestu odtworzony (gest wymusza otwarcie), czyli zapis oddany; skutek sprawdza dotknięcie niżej
        assert.deepEqual(s, { sheet: 'closed', label: 'Otwórz panel planowania', open: false, listeners: L0 }, dy + ' px/' + mode + ': ' + JSON.stringify(s));
      }
      await t.tapHandle();
      const v = await t.vis(idx);
      assert.equal(v.sheet, 'expanded'); assert.equal(v.open, true);
      assert.equal(v.visible, true, 'karta ' + (idx + 1) + ' widoczna ' + JSON.stringify(v));
      assert.ok(Math.abs(v.scroll - before.scroll) <= v.cardH + 1, 'przewinięcie ±1 karta (' + before.scroll + ' → ' + v.scroll + ')');
      await sleep(200);
      assert.equal((await g.state()).listeners, L0, 'po udanym otwarciu i przywróceniu brak pozostałych nasłuchów');
      assert.equal(await t.data(), d0, 'dane trasy i historia bez zmian');
      assert.deepEqual(await t.page.evaluate(() => [window.storageSnapshot(), window.storageCalls.length]), st0, 'kopia robocza bez zmian');
      if (kind === 'nowa trasa') await t.shot('ui26-1-2-nowa-trasa-po-nieudanych-gestach'); else await t.shot('ui26-1-2-po-nieudanych-gestach');
      await t.context.close();
    });
  }

  await check('UI26-1.2 telefon 390, edycja: krótkie gesty, potem gest udany → wysokość z gestu, właściwa karta; potem ręczne przewinięcie ma pierwszeństwo', async () => {
    const t = await setup(VIEWS.p390, 20);
    await t.enterEdit();
    const g = await gestureKit(t);
    await t.openList();
    await t.show(14);
    const L0 = (await g.state()).listeners;
    await g.gesture(8, 'up'); await g.gesture(40, 'cancel');
    await g.gesture(420, 'up');
    const r = await t.f().evaluate(() => { const s = document.getElementById('planner-sheet'); return { sheet: s.dataset.sheet, height: s.getBoundingClientRect().height }; });
    assert.equal(r.sheet, 'expanded'); assert.ok(r.height >= 380 && r.height <= 470, 'wysokość z gestu ' + JSON.stringify(r));
    assert.equal((await t.vis(14)).visible, true, 'karta 15 widoczna');
    assert.equal((await g.state()).listeners, L0, 'brak pozostałych nasłuchów');
    // nieudany gest, potem udane otwarcie i natychmiastowe ręczne przewinięcie
    await t.f().evaluate(() => document.getElementById('sheet-close-all').click()); await sleep(250);
    await t.openList(); await t.show(14);
    await g.gesture(10, 'up');
    const man = await t.f().evaluate(async () => {
      const box = document.getElementById('nt-sheet-scroll');
      document.getElementById('sheet-handle').click();
      box.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true })); box.scrollTop = 37;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      await new Promise((r) => setTimeout(r, 200));
      return box.scrollTop;
    });
    assert.equal(man, 37, 'ręczne przewinięcie nie nadpisane');
    assert.equal((await g.state()).listeners, L0, 'brak pozostałych nasłuchów po anulowaniu ręcznym');
    await t.context.close();
  });

  // Z bramką regulaminu (NT_TERMS=1) zmiana konta wyładowuje planer razem z panelem i nasłuchami (sprawdza to h.switchDirect), więc wariant „konto” nie ma czego mierzyć.
  const gateOff = (x) => !(h.TERMS && x === 'konto');
  for (const change of ['trasa', 'konto', 'tryb edycji'].filter(gateOff)) {
    await check('UI26-1.2 telefon 390: zmiana (' + change + ') W TRAKCIE nieudanego gestu → stary zapis i stan sekcji nie są przywracane', async () => {
      const t = await setup(VIEWS.p390, 20);
      await t.enterEdit();
      const g = await gestureKit(t);
      await t.openList(); const before = (await t.show(14)).scroll;
      assert.ok(before > 600, 'lista przewinięta przed „Pokaż na mapie”: ' + before);
      const L0 = (await g.state()).listeners;
      await t.f().evaluate(() => { document.getElementById('point-list-section').open = false; });
      const hook = async () => {
        if (change === 'trasa') await t.f().evaluate(() => { const b = [...document.querySelectorAll('#points > li')[0].querySelectorAll('button')].find((x) => x.textContent === '↓'); b.click(); });
        else if (change === 'konto') await h.switchDirect(t.page, B);
        else await t.f().evaluate(() => { window.confirm = () => true; document.getElementById('toggle-trip-editor').click(); });
        await sleep(150);
      };
      await g.gesture(9, 'up', hook);
      const s = await g.state();
      assert.equal(s.sheet, 'closed', change + ': panel zamknięty ' + JSON.stringify(s));
      assert.equal(s.open, true, change + ': poprzedni stan sekcji (zamknięta) nie przywrócony');
      assert.equal(s.listeners, L0, change + ': brak pozostałych nasłuchów');
      // skutek: kolejne otwarcie nie przywraca starej pozycji listy
      await t.tapHandle();
      const after = await t.f().evaluate(() => ({ sheet: document.getElementById('planner-sheet').dataset.sheet, scroll: document.getElementById('nt-sheet-scroll').scrollTop }));
      assert.ok(after.scroll < before / 3, change + ': stara pozycja (' + before + ') nie przywrócona ' + JSON.stringify(after));
      console.log('  ' + change + ': po dotknięciu ' + JSON.stringify(after));
      await t.context.close();
    });
  }

  // ---------- UI26-1.3: nieaktualny kontekst przed opóźnionym przywróceniem (otwarcie udane) ----------
  const changeContext = async (t, change) => {
    if (change === 'trasa') await t.f().evaluate(() => { const b = [...document.querySelectorAll('#points > li')[0].querySelectorAll('button')].find((x) => x.textContent === '↓'); b.click(); });
    else if (change === 'konto') await h.switchDirect(t.page, B);
    else await t.f().evaluate(() => { window.confirm = () => true; document.getElementById('toggle-trip-editor').click(); });
  };
  // wstrzymanie kolejki requestAnimationFrame w ramce (instrumentacja testu): deterministyczna kolejność
  // „otwarcie → zmiana kontekstu → opóźnione przywrócenie”
  const holdRaf = (t) => t.f().evaluate(() => { const o = window.requestAnimationFrame, q = []; window.__rafQ = q; window.__rafO = o; window.requestAnimationFrame = (cb) => { q.push(cb); return 0; }; });
  const releaseRaf = (t) => t.f().evaluate(() => { window.requestAnimationFrame = window.__rafO; for (const cb of window.__rafQ.splice(0)) window.__rafO(cb); });
  const sentinel = (t) => t.f().evaluate(() => { document.getElementById('nt-sheet-scroll').scrollTop = 0; });
  const after = (t) => t.f().evaluate(() => { const s = document.getElementById('planner-sheet'); return { sheet: s.dataset.sheet, height: Math.round(s.getBoundingClientRect().height), scroll: document.getElementById('nt-sheet-scroll').scrollTop, listeners: window.__ntL.size }; });

  for (const change of [null, 'trasa', 'konto', 'tryb edycji'].filter(gateOff)) {
    await check('UI26-1.3 telefon 390, gest 100 px zakończony w expanded' + (change ? ', zmiana (' + change + ') w trakcie → brak przywrócenia starej pozycji, nasłuchy usunięte' : ' bez zmiany kontekstu (kontrola pozytywna) → pozycja przywrócona, górna krawędź karty 15 widoczna'), async () => {
      const t = await setup(VIEWS.p390, 20);
      await t.enterEdit();
      const g = await gestureKit(t);
      await t.openList(); const before = (await t.show(14)).scroll;
      assert.ok(before > 600, 'lista przewinięta: ' + before);
      const L0 = (await g.state()).listeners;
      await g.gesture(100, 'up', change ? async () => { await changeContext(t, change); await sleep(150); await sentinel(t); } : null);
      await sleep(200);
      const r = await after(t);
      if (!change) {
        // niski panel (wysokość z gestu): pozycja przywrócona i dosunięta tak, by karta 15 była widoczna
        // panel ~135 px jest niższy niż karta (~132 px + nagłówek panelu): wymagamy widocznej górnej krawędzi karty 15
        assert.equal(r.sheet, 'expanded'); assert.ok(r.scroll > 600, 'pozycja przywrócona ' + JSON.stringify([before, r]));
        const top = await t.f().evaluate(() => { const b = document.getElementById('nt-sheet-scroll').getBoundingClientRect(), c = document.querySelectorAll('#points > li')[14].getBoundingClientRect(); return c.top >= b.top - 1 && c.top < b.bottom - 20; });
        assert.equal(top, true, 'górna krawędź karty 15 w widocznej części panelu');
      } else {
        if (change !== 'konto') assert.equal(r.sheet, 'expanded', change + ': panel expanded ' + JSON.stringify(r));
        assert.equal(r.scroll, 0, change + ': stara pozycja (' + before + ') nie przywrócona ' + JSON.stringify(r));
        console.log('  ' + change + ': ' + JSON.stringify(r));
      }
      assert.equal(r.listeners, L0, 'brak pozostałych nasłuchów');
      await t.context.close();
    });
  }

  for (const change of [null, 'trasa', 'konto', 'tryb edycji'].filter(gateOff)) {
    await check('UI26-1.3 telefon 390, jedno dotknięcie uchwytu' + (change ? ', zmiana (' + change + ') przed opóźnionym przywróceniem → brak przywrócenia, nasłuchy usunięte' : ' (kontrola pozytywna z wstrzymaną klatką) → pozycja przywrócona'), async () => {
      const t = await setup(VIEWS.p390, 20);
      await t.enterEdit();
      const g = await gestureKit(t);
      await t.openList(); const before = (await t.show(14)).scroll;
      const L0 = (await g.state()).listeners;
      await holdRaf(t);
      const p = await t.handleXY(); await t.page.touchscreen.tap(p.x, p.y); await sleep(100);
      const lvl = await t.f().evaluate(() => document.getElementById('planner-sheet').dataset.sheet);
      assert.equal(lvl, 'expanded', 'jedno dotknięcie → expanded');
      if (change) { await changeContext(t, change); await sleep(150); await sentinel(t); }
      await releaseRaf(t); await sleep(300);
      const r = await after(t);
      if (!change) { assert.ok(Math.abs(r.scroll - before) <= 140, 'pozycja przywrócona ' + JSON.stringify([before, r])); assert.equal((await t.vis(14)).visible, true); }
      else { assert.equal(r.scroll, 0, change + ': stara pozycja (' + before + ') nie przywrócona ' + JSON.stringify(r)); console.log('  dotknięcie, ' + change + ': ' + JSON.stringify(r)); }
      assert.equal(r.listeners, L0, 'brak pozostałych nasłuchów');
      await t.context.close();
    });
  }

  await check('UI26-1.1 Mac 1440 i telefon poziomo: bez zmian zachowania panelu (panel boczny, bez closed)', async () => {
    for (const key of ['d1440', 'pland']) {
      const t = await setup(VIEWS[key], 4);
      await t.enterEdit(); await t.openList();
      const lvl0 = await t.level();
      await t.f().evaluate(() => { const b = [...document.querySelectorAll('#points > li .point-actions button')].filter((x) => x.textContent === 'Pokaż na mapie')[2]; b.click(); });
      await sleep(400);
      const r = await t.f().evaluate(() => ({ sheet: document.getElementById('planner-sheet').dataset.sheet, collapsed: document.getElementById('planner-sheet').parentElement.dataset.desktopCollapsed === 'true' }));
      assert.equal(r.sheet, lvl0, key + ': poziom panelu bez zmian'); assert.equal(r.collapsed, false, key + ': panel boczny nie zwinięty');
      await t.context.close();
    }
  });

  assert.deepEqual(h.errors, [], 'błędy JavaScript: ' + JSON.stringify(h.errors));
  console.log('UI26-1.1 + UI26-1.2 + UI26-1.3: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · obce hosty: ' + JSON.stringify(h.foreign));
  if (passed !== total) process.exitCode = 1;
  await browser.close();
})();
