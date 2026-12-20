#!/usr/bin/env node
// UI26-2: kompas — jasnoszałwiowa tarcza, oryginalna igła runiczna, litera N nad tarczą. PRAWDZIWY index.html + planner.html (Chromium).
//  - geometria: oś igły w środku tarczy, N wyśrodkowana nad tarczą i poza kołem, odstępy jak w planie;
//  - przyszły obrót (bez implementacji): --nt-bearing co 45°: N ≥ 4 px od krawędzi ekranu (z konturem i cieniem),
//    bez kolizji z „Zamknij planer” / nagłówkiem mapy, N pionowa (--nt-n-upright domyślnie 1), tarcza nieruchoma;
//  - bez kolizji z przyciskami mapy; dotyk w tarczę trafia w mapę; UI26-1: punkt po „Pokaż na mapie” nie pod kompasem.
// Wariant komputerowy tylko przy myszy (hover:hover i pointer:fine) — jak dotąd.
// Uruchomienie z katalogu repozytorium: node scripts/ui26_2_compass_chromium_check.cjs  (LEAFLET_DIR, CHROME_PATH, SHOTS_DIR, ONLY)
'use strict';
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
const SHOTS = process.env.SHOTS_DIR || '';
const ONLY = process.env.ONLY || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) require('node:fs').mkdirSync(SHOTS, { recursive: true });

const VIEWS = [
  { key: 'p360', name: 'telefon 360', w: 360, h: 780, mobile: true },
  { key: 'p390', name: 'telefon 390', w: 390, h: 844, mobile: true },
  { key: 'pland', name: 'telefon poziomo 844×390', w: 844, h: 390, mobile: true },
  { key: 'p800', name: 'tablet 800', w: 800, h: 1000, mobile: true },
  { key: 'd801', name: 'komputer 801', w: 801, h: 760, mobile: false },
  { key: 'd1024', name: 'komputer 1024', w: 1024, h: 768, mobile: false },
  { key: 'd1440', name: 'Mac 1440', w: 1440, h: 900, mobile: false }
];
const SPEC = { mobile: { dial: 46, nw: 12, nh: 15, ngap: 4, cgap: 14, axis: 48 }, desktop: { dial: 56, nw: 14, nh: 17.5, ngap: 4, cgap: 18, axis: 56 } };
const HALO = 2.5; // kontur i cień litery N (drop-shadow 0 1px 1.2px) — zapas wokół prostokąta litery

// Pomiar jednego kompasu (kontener .nt-north wewnątrz hostSel) w danym dokumencie.
const GEOM = ([hostSel, pivotY]) => {
  const host = document.querySelector(hostSel), n = host.querySelector('.nt-north');
  const R = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height, cx: b.left + b.width / 2, cy: b.top + b.height / 2 }; };
  const face = R(n.querySelector('.nt-north-face')), letter = R(n.querySelector('.nt-north-letter')), needle = R(n.querySelector('.nt-north-needle'));
  const hostBox = hostSel === 'header' ? R(host) : R(document.getElementById('nt-close-planner-btn'));
  const nd = n.querySelector('.nt-north-needle'), ndRect = nd.getBoundingClientRect();
  return { face, letter, needle, host: hostBox, box: R(n), pivot: { x: ndRect.left + ndRect.width / 2, y: ndRect.top + pivotY },
    pe: getComputedStyle(n).pointerEvents, faceFilter: getComputedStyle(n.querySelector('.nt-north-face')).filter,
    letterFilter: getComputedStyle(n.querySelector('.nt-north-letter')).filter, vw: innerWidth, vh: innerHeight };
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
  async function setup(view, dsf = 1) {
    const { context, page } = await h.newApp({ viewport: { width: view.w, height: view.h }, isMobile: view.mobile, hasTouch: view.mobile, deviceScaleFactor: dsf });
    await h.signIn(page, A); await sleep(300);
    return { context, page };
  }
  const openPlanner = async (page) => { await page.evaluate(() => document.getElementById('nt-open-planner-btn').click()); await h.plannerReady(page); await sleep(500); };
  const variant = (page) => page.evaluate(() => matchMedia('(min-width:801px) and (hover:hover) and (pointer:fine)').matches ? 'desktop' : 'mobile');

  for (const view of VIEWS) {
    await check('UI26-2 ' + view.name + ': geometria obu kompasów (mapa i planer) oraz pełny obrót co 45°', async () => {
      const t = await setup(view);
      const kind = await variant(t.page); const S = SPEC[kind];
      assert.equal(kind, view.mobile ? 'mobile' : 'desktop', 'wariant zależny od urządzenia wskazującego');
      const pivotY = kind === 'mobile' ? 14.4 : 18;
      for (const where of ['header', '.nt-integrated-route-head']) {
        if (where !== 'header') await openPlanner(t.page);
        const g = await t.page.evaluate(GEOM, [where, pivotY]);
        const tag = (where === 'header' ? 'mapa' : 'planer') + ': ';
        assert.ok(Math.abs(g.face.w - S.dial) < 0.6 && Math.abs(g.face.h - S.dial) < 0.6, tag + 'średnica tarczy ' + g.face.w);
        assert.ok(Math.abs(g.face.cx - S.axis) < 0.6, tag + 'oś x = ' + S.axis + ' (jest ' + g.face.cx + ')');
        assert.ok(Math.hypot(g.pivot.x - g.face.cx, g.pivot.y - g.face.cy) <= 0.5, tag + 'oś igły w środku tarczy ' + JSON.stringify([g.pivot, g.face.cx, g.face.cy]));
        assert.ok(Math.abs(g.needle.w - (kind === 'mobile' ? 13 : 16)) < 0.6 && Math.abs(g.needle.h - (kind === 'mobile' ? 32 : 40)) < 0.6, tag + 'wielkość igły bez zmian');
        assert.ok(Math.abs(g.letter.w - S.nw) < 0.6 && Math.abs(g.letter.h - S.nh) < 0.6, tag + 'wielkość N');
        assert.ok(Math.abs(g.letter.cx - g.face.cx) <= 0.5, tag + 'N nad środkiem tarczy');
        assert.ok(Math.abs(g.face.t - g.letter.b - S.ngap) < 0.6, tag + 'N poza kołem, odstęp ' + (g.face.t - g.letter.b));
        assert.ok(Math.abs(g.letter.t - g.host.b - S.cgap) < 1.1, tag + 'odstęp od przycisku/nagłówka ' + (g.letter.t - g.host.b));
        assert.equal(g.pe, 'none', tag + 'kompas nie przechwytuje dotyku');
        assert.match(g.faceFilter, /drop-shadow/); assert.match(g.letterFilter, /drop-shadow/);
        // pełny obrót (konstrukcja pod przyszłość)
        const orbit = [], rows = [];
        for (let a = 0; a < 360; a += 45) {
          const r = await t.page.evaluate(([w, a, pv]) => { const n = document.querySelector(w).querySelector('.nt-north'); n.style.setProperty('--nt-bearing', a + 'deg'); return null; }, [where, a, pivotY]);
          const q = await t.page.evaluate(GEOM, [where, pivotY]);
          const d = Math.hypot(q.letter.cx - q.face.cx, q.letter.cy - q.face.cy);
          orbit.push(d);
          const clear = Math.max(q.letter.t - HALO - q.host.b, q.host.l - (q.letter.r + HALO), (q.letter.l - HALO) - q.host.r);
          rows.push(a + '°: krawędź L ' + (q.letter.l - HALO).toFixed(1) + ' / G ' + (q.letter.t - HALO).toFixed(1) + ' px, od ' + (where === 'header' ? 'nagłówka' : 'przycisku') + ' ' + clear.toFixed(1) + ' px');
          assert.ok(q.letter.l - HALO >= 4 && q.letter.t - HALO >= 4 && q.letter.r + HALO <= q.vw - 4, tag + a + '°: N ≥ 4 px od krawędzi ' + JSON.stringify(q.letter));
          assert.ok(q.letter.t - HALO >= q.host.b || q.letter.r + HALO <= q.host.l || q.letter.l - HALO >= q.host.r, tag + a + '°: N nie nachodzi na przycisk/nagłówek');
          assert.ok(Math.abs(q.letter.w - S.nw) < 0.6 && Math.abs(q.letter.h - S.nh) < 0.6, tag + a + '°: N pionowa');
          assert.deepEqual([q.face.l, q.face.t, q.face.w].map(Math.round), [g.face.l, g.face.t, g.face.w].map(Math.round), tag + a + '°: tarcza nieruchoma');
          assert.ok(q.needle.l >= q.face.l - 0.5 && q.needle.r <= q.face.r + 0.5 && q.needle.t >= q.face.t - 0.5 && q.needle.b <= q.face.b + 0.5, tag + a + '°: igła w tarczy');
        }
        console.log('  OBRÓT ' + view.key + ' ' + (where === 'header' ? 'mapa' : 'planer') + ' (oś ' + g.face.cx.toFixed(1) + ', promień N ' + orbit[0].toFixed(2) + ' px): ' + rows.join(' | '));
        assert.ok(Math.max(...orbit) - Math.min(...orbit) < 0.8, tag + 'N krąży po okręgu wokół środka tarczy ' + JSON.stringify(orbit.map((x) => +x.toFixed(2))));
        // litera obracana razem z warstwą (opcja --nt-n-upright:0)
        await t.page.evaluate((w) => { const n = document.querySelector(w).querySelector('.nt-north'); n.style.setProperty('--nt-bearing', '90deg'); n.style.setProperty('--nt-n-upright', '0'); }, where);
        const u = await t.page.evaluate(GEOM, [where, pivotY]);
        assert.ok(Math.abs(u.letter.w - S.nh) < 0.6, tag + 'opcja: litera obraca się z warstwą');
        await t.page.evaluate((w) => { const n = document.querySelector(w).querySelector('.nt-north'); n.style.removeProperty('--nt-bearing'); n.style.removeProperty('--nt-n-upright'); }, where);
      }
      await t.context.close();
    });
  }

  for (const view of [VIEWS[0], VIEWS[1], VIEWS[2], VIEWS[4], VIEWS[6]]) {
    await check('UI26-2 ' + view.name + ': brak kolizji z przyciskami mapy; dotyk w tarczę trafia w mapę', async () => {
      const t = await setup(view);
      const inter = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
      const collide = (scope) => (sel) => { const n = document.querySelector(scope + ' .nt-north').getBoundingClientRect();
        return [...document.querySelectorAll(sel)].filter((e) => e.offsetParent && !e.closest('.nt-north')).filter((e) => { const r = e.getBoundingClientRect(); return r.width && !(r.right <= n.left || n.right <= r.left || r.bottom <= n.top || n.bottom <= r.top); }).map((e) => e.id || e.className.toString().slice(0, 40)); };
      const m = await t.page.evaluate((src) => (new Function('return ' + src))()('header')('button,.leaflet-control,.map-toolbar,.nt-map-tools,#nt-main-search-panel:not([hidden])'), collide.toString());
      assert.deepEqual(m, [], 'mapa główna: kolizje ' + JSON.stringify(m));
      const hit = await t.page.evaluate(() => { const f = document.querySelector('header .nt-north-face').getBoundingClientRect(); const e = document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2); return !!(e && e.closest('#map')); });
      assert.equal(hit, true, 'mapa główna: dotyk przechodzi do mapy');
      await openPlanner(t.page);
      const p = await t.page.evaluate((src) => (new Function('return ' + src))()('.nt-integrated-route-head')('button:not(#nt-close-planner-btn)'), collide.toString());
      assert.deepEqual(p, [], 'nakładka planera: kolizje ' + JSON.stringify(p));
      const fr = await t.page.evaluate(() => { const f = document.querySelector('.nt-integrated-route-head .nt-north-face').getBoundingClientRect(), i = document.getElementById('nt-integrated-route-iframe').getBoundingClientRect(); return { x: f.left + f.width / 2 - i.left, y: f.top + f.height / 2 - i.top, box: [f.left - i.left, f.top - i.top, f.right - i.left, f.bottom - i.top] }; });
      const inPlan = await h.plannerFrame(t.page).evaluate((b) => [...document.querySelectorAll('#nt-planner-map-tools .nt-tool-tile,#map .leaflet-control-zoom,#nt-desktop-panel-toggle')].filter((e) => e.offsetParent).filter((e) => { const r = e.getBoundingClientRect(); return !(r.right <= b[0] || b[2] <= r.left || r.bottom <= b[1] || b[3] <= r.top); }).map((e) => e.id || e.className.toString().slice(0, 30)), fr.box);
      assert.deepEqual(inPlan, [], 'planer: kolizje z przyciskami mapy ' + JSON.stringify(inPlan));
      const pHit = await t.page.evaluate(() => { const f = document.querySelector('.nt-integrated-route-head .nt-north-face').getBoundingClientRect(); const e = document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2); return e && e.id; });
      assert.equal(pHit, 'nt-integrated-route-iframe', 'planer: dotyk w tarczę trafia do mapy planera');
      await t.context.close();
    });
  }

  for (const view of [VIEWS[1], VIEWS[2], VIEWS[6]]) {
    await check('UI26-1 + UI26-2 ' + view.name + ': punkt po „Pokaż na mapie” nie leży pod kompasem', async () => {
      const t = await setup(view);
      await t.page.evaluate((a) => {
        const M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
        let tr = M.renameTrip(M.emptyTrip(), 'Kompas');
        tr = M.add(tr, { lat: 59.20, lon: 17.50, name: 'Start', kind: 'start', mode: 'none' });
        tr = M.add(tr, { lat: 59.24, lon: 17.62, name: 'A', kind: 'stop', mode: 'drive' });
        tr = M.add(tr, { lat: 59.22, lon: 17.86, name: 'Cel', kind: 'parking', mode: 'drive' });
        const routes = {};
        for (const s of R.displaySegments(tr, {})) routes[s.key] = { key: s.key, mode: s.mode, status: 'routed', legalAccess: 'unverified', points: [s.from, s.to], km: 9 };
        window.__ntFake.routes[a] = [{ id: 'rk', name: 'Kompas', versionBase: 'rk', versionNumber: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', data: I.pack(tr, routes), manualGaps: [] }];
      }, A.id);
      await h.openPanel(t.page);
      const sel = '#nt-library-layer .lp__more[aria-label="Otwórz Kompas"]';
      await t.page.waitForSelector(sel); await t.page.locator(sel).first().click();
      await t.page.waitForFunction(() => { try { return document.getElementById('nt-integrated-route-iframe').contentWindow.NTPlannerRouteState().routeId === 'rk'; } catch (_) { return false; } }, null, { timeout: 20000 });
      await sleep(400);
      const f = h.plannerFrame(t.page);
      for (let i = 0; i < 3; i++) {
        await f.evaluate(() => { const s = document.getElementById('planner-sheet'); if (innerWidth >= 801) { if (s.parentElement.dataset.desktopCollapsed === 'true') document.getElementById('nt-desktop-panel-toggle').click(); } else for (let k = 0; k < 3 && s.dataset.sheet !== 'expanded'; k++) document.getElementById('sheet-handle').click(); document.getElementById('point-list-section').open = true; });
        await sleep(300);
        await f.evaluate((i) => [...document.querySelectorAll('#points li .point-actions button')].filter((x) => x.textContent === 'Pokaż na mapie')[i].click(), i);
        await sleep(450);
        const c = await t.page.evaluate(() => { const n = document.querySelector('.nt-integrated-route-head .nt-north').getBoundingClientRect(), fr = document.getElementById('nt-integrated-route-iframe').getBoundingClientRect(); return [n.left - fr.left, n.top - fr.top, n.right - fr.left, n.bottom - fr.top]; });
        const hit = await f.evaluate(([i, c]) => { const ic = [...document.querySelectorAll('.leaflet-marker-pane .leaflet-marker-icon')].find((e) => e.textContent.trim().startsWith(String(i + 1))).getBoundingClientRect(); return !(ic.right <= c[0] || c[2] <= ic.left || ic.bottom <= c[1] || c[3] <= ic.top); }, [i, c]);
        assert.equal(hit, false, 'punkt ' + (i + 1) + ' nie pod kompasem');
      }
      await t.context.close();
    });
  }

  // Zrzuty kontrolne (tylko z SHOTS_DIR): pełne ekrany, jasne/ciemne tło mapy, powiększenie kompasu.
  if (SHOTS) {
    await check('UI26-2 zrzuty kontrolne', async () => {
      for (const view of [{ key: 'samsung-412x915', w: 412, h: 915, mobile: true }, { key: 'samsung-360x780', w: 360, h: 780, mobile: true }, { key: 'samsung-poziomo-915x412', w: 915, h: 412, mobile: true }, { key: 'mac-1440x900', w: 1440, h: 900, mobile: false }]) {
        const t = await setup(view, view.mobile ? 3 : 2);
        for (const [bg, label] of [['#24382c', 'ciemne'], ['#eef0e6', 'jasne']]) {
          await t.page.evaluate((bg) => { let s = document.getElementById('ui262-bg'); if (!s) { s = document.createElement('style'); s.id = 'ui262-bg'; document.head.appendChild(s); } s.textContent = '#map,#map .leaflet-container{background:' + bg + '!important}'; }, bg);
          await sleep(150);
          await t.page.screenshot({ path: path.join(SHOTS, view.key + '-mapa-' + label + '.png') });
          const n = await t.page.evaluate(() => { const b = document.querySelector('header .nt-north').getBoundingClientRect(); return { x: b.left - 14, y: b.top - 14, w: b.width + 28, h: b.height + 28 }; });
          await t.page.screenshot({ path: path.join(SHOTS, view.key + '-kompas-mapa-' + label + '-zoom.png'), clip: { x: Math.max(0, n.x), y: Math.max(0, n.y), width: n.w, height: n.h } });
        }
        await openPlanner(t.page);
        for (const [bg, label] of [['#24382c', 'ciemne'], ['#eef0e6', 'jasne']]) {
          await h.plannerFrame(t.page).evaluate((bg) => { let s = document.getElementById('ui262-bg'); if (!s) { s = document.createElement('style'); s.id = 'ui262-bg'; document.head.appendChild(s); } s.textContent = '#map,#map.leaflet-container{background:' + bg + '!important}'; }, bg);
          await sleep(150);
          await t.page.screenshot({ path: path.join(SHOTS, view.key + '-planer-' + label + '.png') });
          const n = await t.page.evaluate(() => { const b = document.querySelector('.nt-integrated-route-head').getBoundingClientRect(), c = document.querySelector('.nt-integrated-route-head .nt-north').getBoundingClientRect(); return { x: 0, y: 0, w: Math.max(b.right, c.right) + 16, h: c.bottom + 14 }; });
          await t.page.screenshot({ path: path.join(SHOTS, view.key + '-kompas-planer-' + label + '-zoom.png'), clip: { x: 0, y: 0, width: n.w, height: n.h } });
        }
        await t.context.close();
      }
    });
  }

  assert.deepEqual(h.errors, [], 'błędy JavaScript: ' + JSON.stringify(h.errors));
  console.log('UI26-2: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · obce hosty: ' + JSON.stringify(h.foreign));
  if (passed !== total) process.exitCode = 1;
  await browser.close();
})();
