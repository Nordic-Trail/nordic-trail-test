'use strict';
// NAV-02C.4: rozsuwanie palców PONAD maksymalny zoom 19 — mapa główna, planer i nawigacja. PRAWDZIWY index.html + planner.html (Chromium), dotyk przez CDP, GPS, konto i kafle podstawione.
// node scripts/nav02c4_zoom_limit_check.cjs   (LEAFLET_DIR, CHROME_PATH — jak pozostałe kontrole; wymaga pngjs)
// Zmienne: PLACES=główna,planer,nawigacja  DELAYS=0,200,800 (ms opóźnienia kafla)  HOLD=2000 (ms przytrzymania)  VIEW=390x844  OUT=plik.json  REPORT=1 (sam pomiar, np. dla bazy)  SHOTS_DIR=katalog
// Przypadki: start z 19 (kafle wczytane); start z 18 (kafle poziomu 19 dochodzą w trakcie gestu); przycisk + do 19 i od razu rozsunięcie (kafle 19 jeszcze dochodzą); dwa rozsunięcia z 17; drżenie palców przy limicie.
// Próbka co ok. 50 ms przez cały gest, przytrzymanie i 1,2 s po puszczeniu. Ocena: ŻADNA próbka nie ma pustego miejsca, zoom nigdy nie przekracza 19 i kończy się na 19.
//   Przybliżanie nie odsłania nowego obszaru, więc pełne pokrycie jest wymagane także przy opóźnionych kaflach (widać poprzedni poziom).
// Mapa główna dodatkowo: ściskanie palców przy najmniejszym zoomie 0 — kafle nie mogą zniknąć.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
const { PNG } = require('pngjs');
const list = (k, d) => (process.env[k] || d).split(','), PLACES = list('PLACES', 'główna,planer,nawigacja'), DELAYS = list('DELAYS', '0,200,800').map(Number), HOLD = +(process.env.HOLD || 2000), ONLY = process.env.CASE || '';
const [VW, VH] = (process.env.VIEW || '390x844').split('x').map(Number), REPORT = process.env.REPORT === '1', SHOTS = process.env.SHOTS_DIR || '', KEY = 'nt-account-edit-preview-20261204:nt-nav-orientation-v1', LOOK = 'nt-account-edit-preview-20261204:nt-nav-marker-v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TILE = (() => { const p = new PNG({ width: 256, height: 256 }); for (let i = 0; i < 65536; i++) { const x = i % 256, y = i >> 8, l = x < 2 || y < 2; p.data.set(l ? [90, 100, 90, 255] : ((x >> 5) + (y >> 5)) % 2 ? [205, 216, 196, 255] : [222, 230, 212, 255], i * 4); } return PNG.sync.write(p); })();
const DEVICE = () => {
  if (!/planner\.html/.test(location.pathname)) return;
  // Symulacja końca dotyku, który nie dotarł do strony (pierwszy nasłuch okna zatrzymuje zdarzenie).
  for (const n of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) window.addEventListener(n, (e) => { if (window.__lose && e.isTrusted) e.stopImmediatePropagation(); }, true);
  const W = new Map(); let id = 0, last = 0; window.__old = [];
  Object.defineProperty(Navigator.prototype, 'geolocation', { configurable: true, get: () => ({ watchPosition(ok, err) { W.set(++id, ok); window.__old.push(ok); return id; }, clearWatch(i) { W.delete(i); }, getCurrentPosition(o, e) { e({ code: 1 }); } }) });
  window.__watch = () => W.size;
  window.__emit = (p) => { const ts = p.age ? Date.now() - p.age : Math.max(Date.now(), last + 1); last = Math.max(last, ts); const pos = { coords: { latitude: p.lat, longitude: p.lon, accuracy: p.acc ?? 5, heading: p.h ?? null, speed: p.v ?? null }, timestamp: ts }; for (const f of p.late ? window.__old : [...W.values()]) f(pos); };
  const ra = window.requestAnimationFrame, ca = window.cancelAnimationFrame; window.__cbs = [];
  window.requestAnimationFrame = function (cb) { if (cb.name === 'navFrame') window.__cbs = [cb]; return ra.call(window, cb); }; window.cancelAnimationFrame = (i) => ca.call(window, i);
  // Liczba nasłuchów keydown okna (sprzątanie po obrocie).
  window.__keys = 0; const add = Window.prototype.addEventListener, rem = Window.prototype.removeEventListener;
  window.addEventListener = function (t, f, o) { if (t === 'keydown') window.__keys++; return add.call(window, t, f, o); }; window.removeEventListener = function (t, f, o) { if (t === 'keydown') window.__keys--; return rem.call(window, t, f, o); };
};
const LAT = 59.2, LON = 17.5, K = Math.cos(LAT * Math.PI / 180), MPD = 111194.93, HDG = Math.atan2(0.03 * K, 0.01) * 180 / Math.PI;
const at = (m, side = 0) => { const a = HDG * Math.PI / 180; return { lat: LAT + (m * Math.cos(a) - side * Math.sin(a)) / MPD, lon: LON + (m * Math.sin(a) + side * Math.cos(a)) / (MPD * K) }; };
const diff = (a, b) => ((a - b) % 360 + 540) % 360 - 180;

const GEOMETRY = () => null;
(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  async function setup({ w = 390, hh = 844, mobile = true, modes = ['drive'], pref = null, init = null, pts = null, look = null, dpr = 1, tile = null } = {}) {
    const { context, page } = await h.newApp({ viewport: { width: w, height: hh }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: dpr });
    await context.addInitScript(DEVICE); if (init) await context.addInitScript(init);
    if (look) await context.addInitScript(([k, v]) => { try { if (!sessionStorage.getItem('nt-test-look')) { sessionStorage.setItem('nt-test-look', '1'); localStorage.setItem(k, v); } } catch (_) {} }, [LOOK, look]);
    const net = { tiles: 0, z: new Set() }; await context.route('https://tile.openstreetmap.org/**', (r) => { net.tiles++; const m = r.request().url().match(/(\d+)\/(\d+)\/(\d+)\.png/).slice(1).map(Number); net.z.add(m[0]); const wait = net.delay || 0; (wait ? sleep(wait) : Promise.resolve()).then(() => r.fulfill(tile ? { status: 200, contentType: 'image/svg+xml', body: tile(...m) } : { status: 200, contentType: 'image/png', body: TILE })).catch(() => {}); });
    await h.signIn(page, A);
    await page.evaluate(([o, modes, pref, KEY, pts]) => {
      if (pref) localStorage.setItem(KEY, pref);
      const base = window.mkRoute('acc-1', 'Trasa', 59.2), M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
      let t = M.renameTrip(M.emptyTrip(), 'Trasa'); const P = pts || (modes.length === 1 ? [[59.2, 17.5], [59.22, 17.56]] : [[59.2, 17.5], [59.21, 17.53], [59.22, 17.56]]);
      P.forEach((p, i) => { t = M.add(t, { lat: p[0], lon: p[1], name: 'P' + i, kind: i === 0 ? 'start' : i === P.length - 1 ? 'finish' : 'stop', mode: i ? modes[i - 1] : 'none' }); });
      const routes = {}; for (const s of R.displaySegments(t, {})) routes[s.key] = { key: s.key, mode: s.mode, status: 'routed', legalAccess: 'unverified', points: [s.from, { lat: (s.from.lat + s.to.lat) / 2, lon: (s.from.lon + s.to.lon) / 2 }, s.to], km: 4 };
      window.__ntFake.routes[o] = [{ ...base, data: I.pack(t, routes) }];
    }, [A.id, modes, pref, KEY, pts]);
    await h.openPanel(page); const sel = '#nt-library-layer .lp__more[aria-label="Otwórz Trasa"]'; await page.waitForSelector(sel); await page.locator(sel).first().click();
    const f = () => h.plannerFrame(page); const end = Date.now() + 20000; while (Date.now() < end) { const s = await h.plannerState(page); if (s && s.routeId === 'acc-1' && s.preview) break; await sleep(80); }
    await f().evaluate(() => { window.confirm = () => true; });
    const t = { context, page, f, net, m: 0, gps: null };
    t.start = async () => { await f().evaluate(() => document.getElementById('nt-nav-start').click()); await sleep(200); };
    t.st = () => f().evaluate(() => window.NTPlannerNavState());
    t.emit = (p) => f().evaluate((x) => window.__emit(x), p);
    t.go = async (n, { h: hd = HDG, v = 14, side = 0, ...x } = {}) => { for (let i = 0; i < n; i++) { t.m += Math.max(v, 0); const p = at(t.m, side); t.gps = p; await t.emit({ ...p, h: hd, v, ...x }); await sleep(1000); } };
    t.compass = () => page.evaluate(() => { const n = document.querySelector('.nt-integrated-route-head .nt-north'), b = document.getElementById('nt-compass-btn'), i = document.getElementById('nt-compass-tip'), r = b.getBoundingClientRect(); return { deg: parseFloat(n.style.getPropertyValue('--nt-bearing')) || 0, hidden: b.hidden, label: b.getAttribute('aria-label'), tip: i.hidden ? '' : i.textContent, w: r.width, h: r.height }; });
    t.tap = async () => { await page.locator('#nt-compass-btn').click(); };
    t.geo = async (b, gps = t.gps) => f().evaluate(GEOMETRY, { gps, b: b ?? ((await t.st()).turn || { bearing: 0 }).bearing });
    t.clean = () => f().evaluate(() => { const m = document.getElementById('map'), p = m.querySelector('.leaflet-map-pane'); return { rotor: !!document.querySelector('.nt-map-rotor'), direct: p.parentNode === m, nav: document.documentElement.dataset.ntNav || '', watch: window.__watch(), keys: window.__keys, turn: window.NTPlannerNavState().turn, bound: window.NTPlannerNavState().bound, loop: window.NTPlannerNavState().loop }; });
    t.touch = async (type, pts) => { t.cdp = t.cdp || await context.newCDPSession(page); return t.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, id) => ({ x: p[0], y: p[1], id })) }); };
    t.drag = async (dx, dy) => { await t.touch('touchStart', [[180, 420]]); for (let i = 1; i <= 10; i++) { await t.touch('touchMove', [[180 + dx * i / 10, 420 + dy * i / 10]]); await sleep(20); } await sleep(150); await t.touch('touchEnd', []); await sleep(350); };
    t.shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, n + '.png') }); };
    return t;
  }


  // Próbkowanie w stronie: od pierwszego dotyku do 1,2 s po puszczeniu palców. Czasy ruchu i puszczenia z prawdziwych zdarzeń dotyku.
  const WATCH = (view) => {
    const map = document.getElementById('map'), S = window.__cov = { samples: [], t0: null, tm: null, te: null, req: [], fr: [], upd: [] }; let live = true, lf = null;
    const on = (e) => { const t = performance.now(); if (e.type === 'touchstart' && S.t0 === null) S.t0 = t; if (e.type === 'touchmove') S.tm = t; if (e.type === 'touchend' && e.touches.length === 0) S.te = t; };
    for (const n of ['touchstart', 'touchmove', 'touchend']) window.addEventListener(n, on, { capture: true, passive: true });
    const mo = new MutationObserver((l) => { const t = performance.now(); let n = 0; for (const m of l) for (const x of m.addedNodes) if (x.nodeName === 'IMG' && x.classList.contains('leaflet-tile')) n++; if (n) { for (let i = 0; i < n; i++) S.req.push(t); S.upd.push(t); } }); mo.observe(map.querySelector('.leaflet-tile-pane'), { childList: true, subtree: true });
    const raf = (t) => { if (S.t0 !== null && S.te === null && lf !== null) S.fr.push(t - lf); lf = t; if (live) requestAnimationFrame(raf); }; requestAnimationFrame(raf);
    const q = setInterval(() => {
      if (S.t0 === null) return; const H = map.getBoundingClientRect(), r = document.querySelector('.nt-map-rotor'), m = r && /rotate\(([-\d.]+)deg/.exec(r.style.transform), a = m ? +m[1] * Math.PI / 180 : 0, c = Math.cos(a), s = Math.sin(a), k = Math.abs(c) + Math.abs(s), T = [];
      for (const i of map.querySelectorAll('img.leaflet-tile-loaded')) { if (+getComputedStyle(i.parentNode).opacity === 0) continue; const b = i.getBoundingClientRect(), h = b.width / k / 2 + .6, x = b.left + b.width / 2, y = b.top + b.height / 2; T.push([x * c + y * s, -x * s + y * c, h]); }
      let miss = 0, N = 0; const nx = Math.ceil(H.width / 20), ny = Math.ceil(H.height / 20); for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) { const x = Math.min(Math.max(H.left + i / nx * H.width, H.left + 1), H.right - 1), y = Math.min(Math.max(H.top + j / ny * H.height, H.top + 1), H.bottom - 1), u = x * c + y * s, v = -x * s + y * c; N++; if (!T.some((t) => Math.abs(u - t[0]) <= t[2] && Math.abs(v - t[1]) <= t[2])) miss++; }
      S.samples.push([performance.now(), miss / N, T.length, window[view].read().zoom]);
    }, 50);
    window.__covEnd = () => { live = false; clearInterval(q); mo.disconnect(); for (const n of ['touchstart', 'touchmove', 'touchend']) window.removeEventListener(n, on, { capture: true }); return S; };
  };

  const CASES = [['start z 19', 19, 1], ['start z 18', 18, 1], ['dwa rozsunięcia z 17', 17, 2], ['drżenie przy limicie z 18', 18, 1, 'drżenie'], ['+ do 19 i od razu rozsunięcie', 18, 1, 'plus']];
  const two = (x) => [[185 - x, 420], [185 + x, 420]];
  const spread = async (t, a, b, ms) => { await t.touch('touchStart', two(a)); const t0 = Date.now(); for (;;) { const k = Math.min(1, (Date.now() - t0) / ms); await t.touch('touchMove', two(a + (b - a) * k)); if (k === 1) return; await sleep(10); } };
  const rows = []; let shift = 0;
  for (const place of PLACES) for (const delay of DELAYS) {
    const main = place === 'główna', nav = place === 'nawigacja', view = main ? 'NTMainViewport' : 'NTPlannerViewport'; let t;
    if (main) {
      const { context, page } = await h.newApp({ viewport: { width: VW, height: VH }, isMobile: true, hasTouch: true }), net = { delay: 0 }; await context.route('https://tile.openstreetmap.org/**', (r) => { (net.delay ? sleep(net.delay) : Promise.resolve()).then(() => r.fulfill({ status: 200, contentType: 'image/png', body: TILE })).catch(() => {}); });
      await h.signIn(page, A); await page.waitForFunction(() => !!window.NTMainViewport); await sleep(800); t = { context, page, net, f: () => page }; t.touch = async (type, pts) => { t.cdp = t.cdp || await context.newCDPSession(page); return t.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, id) => ({ x: p[0], y: p[1], id })) }); };
    } else { t = await setup({ w: VW, hh: VH, pref: '{"drive":"heading"}' }); if (nav) { await t.start(); await t.go(4); } }
    const cases = main ? [...CASES, ['ściskanie przy zoomie 0', 0, 1, 'min']] : CASES;
    for (const [name, z, times, kind] of cases.filter((c) => c[0].includes(ONLY))) {
      t.net.delay = 0;
      if (nav) { if (await t.f().locator('#nt-nav-recenter').isVisible()) { await t.f().click('#nt-nav-recenter'); await sleep(500); } await t.go(1); for (let k = 0; k < 8; k++) { const d = z - (await t.st()).zoom; if (!d) break; await t.f().click('.leaflet-control-zoom-' + (d > 0 ? 'in' : 'out')); await sleep(450); } await t.go(1); }
      else { shift++; await t.f().evaluate(([v, p]) => window[v].apply(p), [view, { lat: kind === 'min' ? 20 : 59.21 + shift * 0.02, lon: 17.53, zoom: z }]); await sleep(1200); }
      const read = () => t.f().evaluate((v) => window[v].read().zoom, view); assert.equal(await read(), z, 'zoom początkowy');
      const on = await t.f().evaluate(([pts, main]) => { const F = main ? { left: 0, top: 0 } : window.frameElement.getBoundingClientRect(); return pts.every(([x, y]) => { const e = document.elementFromPoint(x - F.left, y - F.top); return e && e.closest('#map') && !e.closest('.leaflet-control,button,a'); }); }, [[[145, 420], [225, 420], [115, 420], [255, 420]], main]); assert.ok(on, 'gest zaczyna się na mapie');
      t.net.delay = delay; if (kind === 'plus') { await t.f().click('.leaflet-control-zoom-in'); await sleep(320); assert.equal(await read(), 19); } await t.f().evaluate(WATCH, view);
      for (let i = 0; i < times; i++) { await spread(t, kind === 'min' ? 115 : 40, kind === 'min' ? 40 : 130, 350); if (i < times - 1) { await t.touch('touchEnd', []); await sleep(400); } }
      if (kind === 'drżenie') { const t0 = Date.now(); let k = 0; while (Date.now() - t0 < HOLD) { await t.touch('touchMove', two(130 + 6 * Math.sin(k++ / 3))); await sleep(16); } } else await sleep(HOLD);
      if (SHOTS && delay === 200 && name === 'start z 18') await t.page.screenshot({ path: path.join(SHOTS, place + '-ponad-limitem.png') });
      await t.touch('touchEnd', []); await sleep(1200); const S = await t.f().evaluate(() => window.__covEnd()), end = await read(), zs = S.samples.map((x) => x[3]), held = S.samples.filter((x) => x[0] <= S.te);
      let gap = 0, st = null; for (const x of S.samples) { if (x[1] > 0) { st ??= x[0]; gap = Math.max(gap, x[0] - st); } else st = null; }
      const row = { miejsce: place, opóźnienie: delay, przypadek: name, próbki: S.samples.length, 'najwyższy zoom w geście': +Math.max(...zs).toFixed(2), 'najniższy zoom w geście': +Math.min(...zs).toFixed(2), 'zoom po geście': end, 'próbki z pustym miejscem %': +(100 * S.samples.filter((x) => x[1] > 0).length / S.samples.length).toFixed(1), 'największy brak, % ekranu': +(100 * Math.max(...S.samples.map((x) => x[1]))).toFixed(1), 'najdłuższy brak ms': Math.round(gap), 'próbki bez żadnego kafla': S.samples.filter((x) => !x[2]).length, 'brak tuż przed puszczeniem, % ekranu': +(100 * held.at(-1)[1]).toFixed(1) };
      row.wynik = kind === 'min' ? row['próbki bez żadnego kafla'] === 0 && row['najniższy zoom w geście'] >= 0 : row['największy brak, % ekranu'] === 0 && row['najwyższy zoom w geście'] <= 19 && end === 19;
      rows.push(row); console.log(JSON.stringify(row)); await sleep(delay + 300);
    }
    await t.context.close();
  }
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(rows, null, 1));
  const bad = rows.filter((r) => !r.wynik);
  console.log((REPORT ? 'POMIAR: ' : bad.length ? 'FAIL: ' : 'PASS: ') + 'mapa widoczna przez cały gest przy granicy zoomu: ' + (rows.length - bad.length) + '/' + rows.length + ' · błędy JS: ' + JSON.stringify(h.errors));
  await browser.close(); process.exit(!REPORT && (bad.length || h.errors.length) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
