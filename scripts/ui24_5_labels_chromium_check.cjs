'use strict';
// UI24-5: czytelność etykiet przycisków planera w PRAWDZIWYM index.html + planner.html (Chromium).
// Uruchomienie z katalogu repozytorium:  node scripts/ui24_5_labels_chromium_check.cjs
// Opcjonalnie: PROBE_FONT="DejaVu Sans" (szersza czcionka jako test obciążeniowy), CHROME_PATH.
// Wymaga playwright i Leaflet (LEAFLET_DIR) jak scripts/nt_app_harness.cjs.
// Tylko w teście: do serwowanego planner.html dopisywany jest uchwyt window.__ntTest (beginWaypoint,
// addPickedWaypoint, setSheet), aby ustawić stany bez klikania mapy. Plik w repozytorium nie jest zmieniany.
// Sprawdza: brak uciętych etykiet, równe wysokości w rzędzie, brak kolizji ze strzałkami przewijania,
// geometria panelu użyta przy pilnowaniu ostatniego punktu (2 klatki po zmianie) = geometria ustalona,
// brak „migania” marginesu strzałek, płynne przeciąganie panelu na telefonie, szeroki układ bez zmian.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, createHarness, A, ROOT } = require('./nt_app_harness.cjs');
const FONT = process.env.PROBE_FONT || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
async function check(name, fn) {
  await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 240000))]);
  passed++; console.log('PASS: ' + name);
}

const CLIP = (b) => {
  const br = b.getBoundingClientRect(), cs = getComputedStyle(b);
  const L = br.left + parseFloat(cs.borderLeftWidth), R = br.right - parseFloat(cs.borderRightWidth);
  const T = br.top + parseFloat(cs.borderTopWidth), B = br.bottom - parseFloat(cs.borderBottomWidth);
  const parts = [...b.querySelectorAll('svg')].map((s) => s.getBoundingClientRect());
  const tw = document.createTreeWalker(b, NodeFilter.SHOW_TEXT); let n;
  while ((n = tw.nextNode())) { if (!n.textContent.trim()) continue; const rg = document.createRange(); rg.selectNodeContents(n); for (const r of rg.getClientRects()) if (r.width > 0.5) parts.push(r); }
  return parts.some((r) => r.width > 0.5 && (r.left < L - 0.5 || r.right > R + 0.5 || r.top < T - 0.5 || r.bottom > B + 0.5)) || b.scrollWidth > b.clientWidth + 1;
};
const MEASURE = (clipSrc) => {
  const clip = eval('(' + clipSrc + ')');
  const sheet = document.getElementById('planner-sheet');
  const shown = (e) => { for (let p = e; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (s.display === 'none' || s.visibility === 'hidden') return false; } const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const buttons = [...sheet.querySelectorAll('button')].filter((b) => shown(b) && b.id !== 'sheet-handle' && !b.closest('#points') && (b.innerText || '').trim())
    .map((b) => ({ id: b.id, text: b.innerText.replace(/\s+/g, ' ').trim(), clipped: clip(b), fs: getComputedStyle(b).fontSize, r: b.getBoundingClientRect().toJSON() }));
  const rows = {};
  for (const sel of ['#route-modes', '#planner-sheet .quick-actions', '#nt-context-files', '#nt-context-history']) {
    const row = document.querySelector(sel); if (!row || !shown(row)) continue;
    const hs = [...row.querySelectorAll(':scope > button')].filter(shown).map((b) => b.getBoundingClientRect());
    const byTop = {}; for (const r of hs) (byTop[Math.round(r.top)] ||= []).push(r.height);
    rows[sel] = { width: row.getBoundingClientRect().width, height: hs[0] ? hs[0].height : 0, spread: Math.max(0, ...Object.values(byTop).map((x) => Math.max(...x) - Math.min(...x))) };
  }
  const cues = [...document.querySelectorAll('.nt-scroll-edge')].filter((c) => !c.hidden && shown(c)).map((c) => c.getBoundingClientRect());
  const overlaps = [];
  for (const c of cues) for (const b of buttons) { const o = Math.min(b.r.right, c.right) - Math.max(b.r.left, c.left), p = Math.min(b.r.bottom, c.bottom) - Math.max(b.r.top, c.top); if (o > 0.5 && p > 0.5) overlaps.push(b.text); }
  return { buttons, rows, cues: cues.length, overlaps, sheet: sheet.getBoundingClientRect().toJSON() };
};

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  async function open(view) {
    const { context, page } = await h.newApp({ viewport: { width: view.w, height: view.h }, isMobile: !!view.mobile, hasTouch: !!view.mobile });
    await context.route('**/planner.html*', async (route) => {
      let html = fs.readFileSync(path.join(ROOT, decodeURIComponent(new URL(route.request().url()).pathname)), 'utf8');
      const a = 'if(!window.NTEmbeddedPlannerAllowed())return;';
      assert.ok(html.includes(a));
      html = html.replace(a, a + 'window.__ntTest={beginWaypoint:(...x)=>beginWaypoint(...x),addPickedWaypoint:(...x)=>addPickedWaypoint(...x),setSheet:(...x)=>setSheet(...x)};');
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    });
    if (FONT) await context.addInitScript((f) => { document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = 'html,body,button,input,select,textarea{font-family:"' + f + '"!important}'; document.head.appendChild(s); }); }, FONT);
    await h.signIn(page, A); await h.openPanel(page);
    await page.locator('#nt-library-layer .lp__btn--primary').click();
    await page.waitForFunction(() => { try { return typeof document.getElementById('nt-integrated-route-iframe').contentWindow.__ntTest === 'object'; } catch (_) { return false; } }, null, { timeout: 15000 });
    const f = h.plannerFrame(page);
    await f.evaluate(() => { window.confirm = () => true; window.__ntFlaps = 0; new MutationObserver((ms) => { window.__ntFlaps += ms.length; }).observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['data-nt-scroll-gutter'] }); });
    return { context, page, f };
  }

  await check('kalibracja: rzędy 222–420 px (Mac) i 240–420 px (telefon) bez uciętych etykiet, równe wysokości, szeroki układ bez zmian', async () => {
    for (const mobile of [false, true]) {
      const { context, f } = await open(mobile ? { w: 430, h: 900, mobile } : { w: 1300, h: 900 });
      const res = await f.evaluate(({ clipSrc, mobile }) => {
        const clip = eval('(' + clipSrc + ')');
        if (mobile) __ntTest.setSheet('expanded');
        const files = document.getElementById('nt-context-files'), hist = document.getElementById('nt-context-history');
        files.hidden = false; hist.hidden = false;
        for (const b of files.querySelectorAll('button')) { b.hidden = false; b.disabled = false; }
        document.querySelector('#toggle-trip-editor span').textContent = 'Zamknij edycję';
        const out = [];
        for (let w = mobile ? 240 : 222; w <= 420; w += 2) {
          files.style.width = w + 'px'; hist.style.width = w + 'px';
          const fb = [...files.querySelectorAll('button')], hb = [...hist.querySelectorAll('button')];
          const hs = (bs) => bs.map((b) => b.getBoundingClientRect().height);
          out.push({ w, bad: [...fb, ...hb].filter(clip).map((b) => b.innerText.trim()), spread: Math.max(...[hs(fb), hs(hb)].map((x) => Math.max(...x) - Math.min(...x))),
            filesDir: getComputedStyle(fb[1]).flexDirection, histDir: getComputedStyle(hb[0]).flexDirection, fs: [...fb, ...hb].map((b) => getComputedStyle(b).fontSize) });
        }
        return out;
      }, { clipSrc: CLIP.toString(), mobile });
      for (const r of res) {
        assert.deepEqual(r.bad, [], (mobile ? 'telefon ' : 'Mac ') + r.w + ' px');
        assert.ok(r.spread < 0.5, 'równe wysokości ' + r.w);
        assert.ok(r.fs.every((x) => x === '12.5px'), 'czcionka 12.5px');
        if (r.w >= 260) assert.equal(r.filesDir, 'row', 'szeroki rząd plików bez zmian ' + r.w);
        if (r.w >= 290 || !mobile) assert.notEqual(r.histDir, 'column', 'szeroki rząd historii bez zmian ' + r.w);
      }
      await context.close();
    }
  });

  const VIEWS = [
    { name: 'Mac 1440 przy 110%', w: 1309, h: 745 },
    { name: 'Mac okno 960 przy 110%', w: 873, h: 745 },
    { name: 'telefon 360 przy 110%', w: 327, h: 680, mobile: true },
    { name: 'telefon 412 przy 110%', w: 375, h: 760, mobile: true }
  ];
  for (const view of VIEWS) {
    await check(view.name + ': stany planera, strzałki, ostatni punkt, panel', async () => {
      const { context, f } = await open(view);
      const expand = () => f.evaluate(() => { if (innerWidth <= 800) __ntTest.setSheet('expanded'); });
      const steps = [
        ['pusty', null], ['tryb auto', () => document.getElementById('add-drive-stage').click()], ['wybór startu', () => __ntTest.beginWaypoint('start')],
        ['po starcie', () => __ntTest.addPickedWaypoint(59.30, 18.00, 'Start')], ['wybór pośredniego', () => __ntTest.beginWaypoint('stop')],
        ['wybór celu', () => { __ntTest.addPickedWaypoint(59.32, 18.05, 'Pośredni'); __ntTest.beginWaypoint('finish'); }],
        ['trzy punkty', () => __ntTest.addPickedWaypoint(59.35, 18.10, 'Cel')],
        ['edycja', () => { const b = document.getElementById('toggle-trip-editor'); b.disabled = false; b.click(); }],
        ['edycja: wybór pośredniego', () => __ntTest.beginWaypoint('stop')],
        ['edycja: dodany pośredni', () => __ntTest.addPickedWaypoint(59.33, 18.07, 'Drugi')]
      ];
      let sawEditClose = false;
      for (const [name, action] of steps) {
        await expand(); await sleep(300);
        await f.evaluate(() => { window.__ntFlaps = 0; window.__ntPanRect = null; });
        if (action) await f.evaluate(action).catch(() => {});
        // ta sama chwila co schedulePlacedPointVisibility(): dwie klatki po zmianie
        await f.evaluate(() => requestAnimationFrame(() => requestAnimationFrame(() => { window.__ntPanRect = document.getElementById('planner-sheet').getBoundingClientRect().toJSON(); })));
        await sleep(900);
        const m = await f.evaluate(MEASURE, CLIP.toString());
        const extra = await f.evaluate(() => ({ pan: window.__ntPanRect, flaps: window.__ntFlaps }));
        const where = view.name + ' / ' + name;
        assert.deepEqual(m.buttons.filter((b) => b.clipped).map((b) => b.text), [], where + ': ucięte etykiety');
        for (const [sel, r] of Object.entries(m.rows)) assert.ok(r.spread < 0.5, where + ': nierówne wysokości ' + sel);
        assert.deepEqual(m.overlaps, [], where + ': kolizja ze strzałką przewijania');
        assert.ok(m.buttons.every((b) => ['12.5px', '15.5px', '23px'].includes(b.fs)), where + ': rozmiar czcionki');
        for (const k of ['top', 'left', 'height']) assert.ok(Math.abs(extra.pan[k] - m.sheet[k]) < 0.5, where + ': panel zmienił geometrię po pilnowaniu ostatniego punktu (' + k + ')');
        assert.ok(extra.flaps <= 2, where + ': miganie marginesu strzałek (' + extra.flaps + ')');
        if (m.buttons.some((b) => b.text === 'Zamknij edycję')) sawEditClose = true;
      }
      assert.ok(sawEditClose, 'stan z „Zamknij edycję” został sprawdzony');
      if (view.mobile) {
        await f.evaluate(() => __ntTest.setSheet('compact')); await sleep(400);
        const drag = await f.evaluate(async () => {
          const handle = document.getElementById('sheet-handle'), sheet = document.getElementById('planner-sheet');
          const r = handle.getBoundingClientRect(), x = r.left + r.width / 2, y0 = r.top + r.height / 2;
          const fire = (type, y) => handle.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
          const frame = () => new Promise((res) => requestAnimationFrame(res));
          const hs = []; let dragging = null;
          fire('pointerdown', y0);
          for (let i = 1; i <= 14; i++) { fire('pointermove', y0 - i * 22); await frame(); hs.push(sheet.getBoundingClientRect().height); if (i === 7) dragging = sheet.dataset.dragging; }
          fire('pointerup', y0 - 14 * 22); await new Promise((res) => setTimeout(res, 400));
          return { hs, dragging, level: sheet.dataset.sheet, flaps: window.__ntFlaps };
        });
        assert.equal(drag.dragging, 'true', 'przeciąganie aktywne');
        for (let i = 1; i < drag.hs.length; i++) assert.ok(drag.hs[i] >= drag.hs[i - 1] - 0.5, 'wysokość panelu rośnie płynnie');
        assert.ok(drag.hs.at(-1) - drag.hs[0] > 100, 'panel podąża za palcem');
        assert.equal(drag.level, 'expanded');
      }
      await context.close();
    });
  }
  await browser.close();
  const foreign = h.foreign.filter((u) => !/valhalla|openstreetmap|nominatim|overpass/.test(u));
  assert.deepEqual(foreign, [], 'brak nieoczekiwanych zapytań zewnętrznych');
  console.log(`UI24-5: ${passed}/5 PASS` + (FONT ? ' (czcionka: ' + FONT + ')' : ''));
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
