#!/usr/bin/env node
// UI25-1.3: biały pasek przy prawej krawędzi na Samsung Internet podczas przewijania panelu planera.
// Sprawdza: kto przewija się podczas gestu (panel / dokument planera / ramka / dokument główny),
// zakres przewijania dokumentu głównego przy otwartym planerze, przywrócenie po zamknięciu,
// brak androidowego paska nakładanego (emulacja mobilna BEZ --hide-scrollbars) oraz tryb ?ntdiag=scroll.
'use strict';
const assert = require('node:assert/strict');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ONLY = process.env.ONLY || '';
let passed = 0, total = 0;
async function check(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  total++;
  try { await fn(); passed++; console.log('PASS: ' + name); }
  catch (e) { console.log('FAIL: ' + name + '\n  ' + (e && e.message || e)); process.exitCode = 1; }
}

// Android rysuje pasek nakładany w 4 skrajnych kolumnach i wygasza go po zatrzymaniu.
// Liczymy piksele jasne W TRAKCIE gestu i ciemne PO zatrzymaniu (stała ramka panelu 1 px się nie liczy).
// Dekodowanie zrzutów w przeglądarce, bez zależności.
async function transientEdge(browser, during, after) {
  const c = await browser.newContext(); const p = await c.newPage();
  const n = await p.evaluate(async ([b1, b2]) => {
    const px = async (b64) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
      const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
      const x = cv.getContext('2d'); x.drawImage(img, 0, 0);
      return x.getImageData(img.width - 4, 0, 4, img.height).data;
    };
    const d = await px(b1), a = await px(b2); let k = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 420 && a[i] + a[i + 1] + a[i + 2] < 300) k++;
    return k;
  }, [during.toString('base64'), after.toString('base64')]);
  await c.close(); return n;
}

const SNAP = () => {
  const id = (d, n) => n === d.scrollingElement ? 'ROOT' : (n.id ? '#' + n.id : n.tagName + '.' + String(n.className).split(' ')[0]);
  const out = {};
  for (const n of [document.scrollingElement, ...document.querySelectorAll('*')]) {
    const cs = getComputedStyle(n);
    if (n === document.scrollingElement || /(auto|scroll|hidden)/.test(cs.overflowY)) out[id(document, n)] = n.scrollTop;
  }
  return out;
};

(async () => {
  const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  const h = createHarness(browser);

  async function setup(view, { mobile = true, diag = false } = {}) {
    const { context, page } = await h.newApp({ viewport: { width: view.w, height: view.h }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, appQuery: diag ? '?ntdiag=scroll' : '' });
    await h.signIn(page, A);
    await page.evaluate(({ a }) => {
      window.__ntFake.routes[a] = [window.mkRoute('acc-1', 'Konto Gnesta', 59.2), window.mkRoute('acc-2', 'Tyresta', 59.23)];
    }, { a: A.id });
    const f = () => h.plannerFrame(page);
    const openEdit = async () => {
      await h.openPanel(page);
      await page.waitForSelector('#nt-library-layer:not([hidden]) .lp__more[aria-label="Otwórz Konto Gnesta"]');
      await sleep(300);
      const before = await page.evaluate(() => ({ y: scrollY, docH: document.documentElement.scrollHeight, ih: innerHeight, ws: Math.round(document.getElementById('workspace').getBoundingClientRect().top) }));
      await page.locator('#nt-library-layer .lp__more[aria-label="Otwórz Konto Gnesta"]').first().click();
      const end = Date.now() + 20000;
      while (Date.now() < end) { const st = await h.plannerState(page); if (st && st.routeId === 'acc-1' && st.preview === true) break; await sleep(100); }
      await f().evaluate(() => { window.confirm = () => true; document.getElementById('toggle-trip-editor').click(); });
      await sleep(1200);
      return before;
    };
    const cdp = await context.newCDPSession(page);
    const swipe = async (dy, shotAt) => {
      const p = await f().evaluate(() => { const r = document.getElementById('nt-sheet-scroll').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      const x = Math.round(p.x), y0 = Math.round(p.y);
      let shot = null;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
      for (let i = 1; i <= 20; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: Math.max(5, Math.min(view.h - 5, y0 + dy * i / 20)) }] });
        await sleep(16);
        if (shotAt && i === 12) shot = await page.screenshot({ clip: { x: view.w - 24, y: 0, width: 24, height: view.h } });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(shotAt ? 2500 : 900);
      if (shotAt) return { during: shot, after: await page.screenshot({ clip: { x: view.w - 24, y: 0, width: 24, height: view.h } }) };
      return null;
    };
    return { context, page, f, openEdit, swipe };
  }

  for (const view of [{ name: 'telefon 384', w: 384, h: 780 }, { name: 'telefon 412', w: 412, h: 860 }]) {
    await check('UI25-1.3 ' + view.name + ': przy otwartym planerze dokument główny nie jest dłuższy niż ekran; gest przewija tylko panel', async () => {
      const t = await setup(view);
      const before = await t.openEdit();
      // warunek wyjściowy (przyczyna): obszar roboczy odsłonięty przewinięciem dokumentu 2× ekranu
      assert.ok(before.docH >= 2 * before.ih - 1 && before.y > 0, 'dokument główny przed planerem: ' + JSON.stringify(before));
      const st = await t.page.evaluate(() => ({ cls: document.documentElement.classList.contains('nt-planner-open'), docH: document.scrollingElement.scrollHeight, ih: innerHeight, y: scrollY,
        frame: (() => { const r = document.getElementById('nt-integrated-route-iframe').getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); })() }));
      assert.equal(st.cls, true, 'klasa nt-planner-open');
      assert.ok(st.docH <= st.ih + 1, 'zakres dokumentu głównego ' + st.docH + ' > ekran ' + st.ih);
      assert.deepEqual(st.frame, [0, 0, view.w, view.h], 'ramka planera na całym ekranie');
      const pr = await t.f().evaluate(() => ({ docH: document.scrollingElement.scrollHeight, ih: innerHeight }));
      assert.ok(pr.docH <= pr.ih + 1, 'dokument planera mieści się: ' + JSON.stringify(pr));
      // gest w dół, do końca i dalej, do góry i dalej: przesuwa się wyłącznie #nt-sheet-scroll
      for (const dy of [-360, -360, -360, 360, 360, 360]) {
        const a = { page: await t.page.evaluate(SNAP), frame: await t.f().evaluate(SNAP) };
        await t.swipe(dy);
        const b = { page: await t.page.evaluate(SNAP), frame: await t.f().evaluate(SNAP) };
        const moved = [];
        for (const d of ['page', 'frame']) for (const k of Object.keys(b[d])) if (Math.abs((b[d][k] || 0) - (a[d][k] || 0)) > 0.5) moved.push(d + ':' + k);
        assert.ok(moved.every((m) => m === 'frame:#nt-sheet-scroll'), 'gest ' + dy + ' przesunął: ' + moved.join(', '));
      }
      const sh = await t.f().evaluate(() => document.getElementById('nt-sheet-scroll').scrollTop);
      assert.ok(sh < 2, 'panel wrócił na początek: ' + sh);
      await t.swipe(-300);
      assert.ok(await t.f().evaluate(() => document.getElementById('nt-sheet-scroll').scrollTop) > 100, 'panel przewija się palcem');
      assert.equal(await t.f().evaluate(() => { const r = document.getElementById('nt-sheet-scroll').getBoundingClientRect();
        return [...document.querySelectorAll('.nt-rail')].some((n) => !n.hidden && Math.abs(n.getBoundingClientRect().right - r.right) < 2 && n.getBoundingClientRect().height > 50); }), true, 'wskaźnik C+ panelu widoczny');
      await t.context.close();
    });

    await check('UI25-1.3 ' + view.name + ': brak androidowego paska nakładanego przy prawej krawędzi w trakcie gestu', async () => {
      const t = await setup(view);
      await t.openEdit();
      await t.f().evaluate(() => { document.getElementById('nt-sheet-scroll').scrollTop = 0; });
      await sleep(300);
      const { during, after } = await t.swipe(-300, true);
      // pasek Androida: jasny pas 4 px przy samej krawędzi; kciuk C+ leży 6–12 px od lewej strony kolumny 18 px
      const bright = await transientEdge(browser, during, after);
      assert.ok(bright < 8, 'jasne piksele przy krawędzi tylko w trakcie gestu: ' + bright);
      await t.context.close();
    });
  }

  await check('UI25-1.3 kontrola metody: emulacja rysuje pasek Androida dla elementu bez ukrycia', async () => {
    const c = await browser.newContext({ viewport: { width: 384, height: 600 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const p = await c.newPage();
    await p.setContent('<meta name=viewport content="width=device-width"><style>html{color-scheme:dark;background:#222}body{margin:0}</style><div style="height:500px;overflow:auto;background:#222"><div style="height:3000px"></div></div>');
    const cdp = await c.newCDPSession(p);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 190, y: 300 }] });
    for (let i = 1; i <= 12; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 190, y: 300 - 10 * i }] }); await sleep(16); }
    const png = await p.screenshot({ clip: { x: 360, y: 0, width: 24, height: 500 } });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(2500);
    const bright = await transientEdge(browser, png, await p.screenshot({ clip: { x: 360, y: 0, width: 24, height: 500 } }));
    assert.ok(bright > 50, 'metoda nie wykrywa paska (jasne px: ' + bright + ')');
    await c.close();
  });

  for (const [view, mobile] of [[{ name: 'telefon 384', w: 384, h: 780 }, true], [{ name: 'Mac 1440', w: 1440, h: 900 }, false]]) {
    await check('UI25-1.3 ' + view.name + ': zamknięcie planera przywraca odsłonięty obszar roboczy (przycisk i Escape)', async () => {
      const t = await setup(view, { mobile });
      const before = await t.openEdit();
      await t.page.evaluate(() => document.getElementById('nt-close-planner-btn').click());
      await sleep(500);
      // zamknięcie edycji może poprosić o decyzję: wtedy panel planera zostaje otwarty — zamykamy bez zmian
      let st = await t.page.evaluate(() => ({ open: !document.getElementById('nt-integrated-route-overlay').hidden }));
      if (st.open) { await t.f().evaluate(() => { const b = [...document.querySelectorAll('dialog[open] button')].find((x) => /Odrzuć|Zamknij bez|Nie zapisuj|Porzuć/i.test(x.textContent)); if (b) b.click(); }); await sleep(500); }
      st = await t.page.evaluate(() => ({ open: !document.getElementById('nt-integrated-route-overlay').hidden, cls: document.documentElement.classList.contains('nt-planner-open'), y: Math.round(scrollY), docH: document.scrollingElement.scrollHeight, ws: Math.round(document.getElementById('workspace').getBoundingClientRect().top), grip: document.getElementById('nt-workspace-grip').getAttribute('aria-expanded') }));
      assert.equal(st.open, false, 'planer zamknięty');
      assert.equal(st.cls, false, 'klasa zdjęta');
      assert.equal(st.docH, before.docH, 'zakres dokumentu wrócił');
      assert.ok(Math.abs(st.y - before.y) <= 1, 'przewinięcie ' + st.y + ' zamiast ' + before.y);
      assert.ok(Math.abs(st.ws - before.ws) <= 1, 'obszar roboczy ' + st.ws + ' zamiast ' + before.ws);
      assert.equal(st.grip, 'true', 'uchwyt obszaru roboczego: rozwinięty');
      // ponowne otwarcie z biblioteki i zamknięcie Escape
      await t.page.evaluate(() => window.NTPlannerLibraryEntry.open('account')); await sleep(1500);
      assert.equal(await t.page.evaluate(() => document.documentElement.classList.contains('nt-planner-open') && document.scrollingElement.scrollHeight <= innerHeight + 1), true, 'blokada po ponownym otwarciu');
      await t.page.keyboard.press('Escape'); await sleep(300);
      if (await t.page.evaluate(() => !document.getElementById('nt-integrated-route-overlay').hidden)) {
        // Escape mógł zamknąć najpierw okno w planerze — zamykamy przyciskiem
        await t.page.evaluate(() => document.getElementById('nt-close-planner-btn').click()); await sleep(400);
      }
      const e = await t.page.evaluate(() => ({ open: !document.getElementById('nt-integrated-route-overlay').hidden, cls: document.documentElement.classList.contains('nt-planner-open'), y: Math.round(scrollY) }));
      assert.deepEqual([e.open, e.cls], [false, false], 'po Escape: ' + JSON.stringify(e));
      assert.ok(Math.abs(e.y - before.y) <= 1, 'po Escape przewinięcie ' + e.y + ' zamiast ' + before.y);
      await t.context.close();
    });
  }

  await check('UI25-1.3 tryb ?ntdiag=scroll: tylko z parametrem; raport gestu i przełącznik blokady', async () => {
    const plain = await setup({ w: 384, h: 780 });
    assert.equal(await plain.page.evaluate(() => !!document.getElementById('nt-scroll-diag') || !!window.NTScrollDiag || [...document.scripts].some((s) => /scroll-diag/.test(s.src))), false, 'bez parametru brak diagnostyki');
    await plain.context.close();
    const t = await setup({ w: 384, h: 780 }, { diag: true });
    await t.page.waitForSelector('#nt-scroll-diag');
    await t.openEdit();
    await t.swipe(-300);
    const txt = await t.page.evaluate(() => document.getElementById('nt-scroll-diag').textContent);
    assert.match(txt, /planer: div#nt-sheet-scroll 0→\d+ \[C\+\]/, txt);
    assert.match(txt, /mapa: dokument \d+\/780 px — mieści się/, txt);
    assert.match(txt, /Wniosek: przewinął się tylko obszar C\+/, txt);
    assert.match(txt, /Blokada UI25-1\.3: WŁ/, txt);
    await t.page.locator('#nt-scroll-diag button', { hasText: 'Blokada' }).click();
    await sleep(200);
    const off = await t.page.evaluate(() => ({ txt: document.getElementById('nt-scroll-diag').textContent, docH: document.scrollingElement.scrollHeight }));
    assert.match(off.txt, /Blokada UI25-1\.3: WYŁ/);
    assert.match(off.txt, /mapa: dokument \d+\/780 px — DŁUŻSZY NIŻ EKRAN/, off.txt);
    assert.ok(off.docH > 1000, 'bez blokady dokument znów długi');
    // HUD nie blokuje dotyku poza przyciskami
    assert.equal(await t.page.evaluate(() => getComputedStyle(document.getElementById('nt-scroll-diag')).pointerEvents), 'none');
    await t.context.close();
  });

  await browser.close();
  console.log('UI25-1.3: ' + passed + '/' + total + ' PASS');
})().catch((e) => { console.error('FAIL:', e); process.exit(1); });
