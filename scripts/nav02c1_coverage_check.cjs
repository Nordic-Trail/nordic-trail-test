'use strict';
// NAV-02C.1: gęsty pomiar pokrycia ekranu kaflami podczas podążania w PRAWDZIWYM index.html + planner.html (Chromium). GPS, konto i kafle podstawione.
// node scripts/nav02c1_coverage_check.cjs   (LEAFLET_DIR, CHROME_PATH — jak pozostałe kontrole; wymaga pngjs)
// Co ok. 50 ms cały ekran w siatce ok. 13 px (z rogami): czy w tym miejscu jest ZAŁADOWANY kafel bieżącego zoomu. Obrót i położenie z DOM.
// Zmienne: ZOOMS=16,17,18,19  SPEEDS=10,50,90  DELAYS=0,200,800 (ms opóźnienia kafla)  SHAPES=prosta,zakręty  MODES=heading,north  SECS=12
//   VIEW=390x844  OUT=plik.json  REPORT=1 (sam pomiar, bez oceny — np. dla bazy lub NAV-02C).
// Ocena: przy opóźnieniu 0 ms każda próbka po rozgrzaniu widoku musi mieć pełne pokrycie; opóźnienia są raportowane (to nie jest pomiar sieci komórkowej).
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
const { PNG } = require('pngjs');
const list = (k, d) => (process.env[k] || d).split(','), ZOOMS = list('ZOOMS', '16,17,18,19').map(Number), SPEEDS = list('SPEEDS', '10,50,90').map(Number), DELAYS = list('DELAYS', '0').map(Number), SHAPES = list('SHAPES', 'prosta,zakręty'), MODES = list('MODES', 'heading,north'), SECS = +(process.env.SECS || 12);
const [VW, VH] = (process.env.VIEW || '390x844').split('x').map(Number), REPORT = process.env.REPORT === '1', SHOTS = '', KEY = 'nt-account-edit-preview-20261204:nt-nav-orientation-v1', LOOK = 'nt-account-edit-preview-20261204:nt-nav-marker-v1';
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

  // Jazda i próbkowanie w stronie: pomiar GPS co 1 s, próbka co 50 ms. Zakręty: kurs zmienia się w obie strony (promień ok. 20–140 m).
  const RUN = ({ p0, h0, kmh, shape, secs, warm }) => new Promise((done) => {
    const v = kmh / 3.6, MPD = 111194.93, rate = { 10: 30, 50: 25, 90: 10 }[kmh] || 20; let p = { ...p0 }, h = h0, sec = 0; const map = document.getElementById('map');
    const emit = () => { if (shape !== 'prosta') { for (let i = 0; i < 10; i++) { h += rate / 10 * (Math.floor(sec / 6) % 2 ? -1 : 1); move(v / 10); } } else move(v); sec++; window.__emit({ ...p, h: ((h % 360) + 360) % 360, v }); };
    const move = (m) => { const a = h * Math.PI / 180; p = { lat: p.lat + m * Math.cos(a) / MPD, lon: p.lon + m * Math.sin(a) / (MPD * Math.cos(p.lat * Math.PI / 180)) }; };
    const S = { n: 0, bad: 0, faded: 0, maxArea: 0, gapMs: 0, maxGapMs: 0, corner: 0 }; let gap = null; const s0 = window.NTPlannerNavState(), t0 = performance.now(), frames = []; let lf = null, live = true;
    const raf = (t) => { if (lf !== null && t - t0 > warm) frames.push(t - lf); lf = t; if (live) requestAnimationFrame(raf); }; requestAnimationFrame(raf);
    const sample = () => {
      const now = performance.now(); if (now - t0 < warm) return; const z = window.NTPlannerNavState().zoom, H = map.getBoundingClientRect(), r = document.querySelector('.nt-map-rotor'), m = r && /rotate\(([-\d.]+)deg/.exec(r.style.transform), a = m ? +m[1] * Math.PI / 180 : 0, c = Math.cos(a), s = Math.sin(a);
      const have = new Map(); let ref = null; for (const i of map.querySelectorAll('img.leaflet-tile-loaded')) { const q = i.src.match(/(\d+)\/(\d+)\/(\d+)\.png/); if (!q || +q[1] !== z) continue; have.set(q[2] + '_' + q[3], +i.style.opacity || (i.style.opacity === '' ? 1 : 0)); if (!ref) { const b = i.getBoundingClientRect(); ref = { x: b.left + b.width / 2, y: b.top + b.height / 2, tx: +q[2] + .5, ty: +q[3] + .5 }; } }
      let miss = 0, dim = 0, N = 0, corner = 0; const nx = Math.ceil(H.width / 13), ny = Math.ceil(H.height / 13); for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) { const x = Math.min(Math.max(H.left + i / nx * H.width, H.left + 1), H.right - 1), y = Math.min(Math.max(H.top + j / ny * H.height, H.top + 1), H.bottom - 1); N++; if (!ref) { miss++; continue; } const dx = x - ref.x, dy = y - ref.y, o = have.get(Math.floor(ref.tx + (dx * c + dy * s) / 256) + '_' + Math.floor(ref.ty + (-dx * s + dy * c) / 256)); if (o === undefined) { miss++; if ((i === 0 || i === nx) && (j === 0 || j === ny)) corner++; } else if (o < 0.9) dim++; }
      S.n++; if (miss) { S.bad++; S.maxArea = Math.max(S.maxArea, miss / N); gap ??= now; S.maxGapMs = Math.max(S.maxGapMs, now - gap); } else gap = null; if (corner) S.corner++; if (dim) S.faded++;
    };
    emit(); const e = setInterval(emit, 1000), q = setInterval(sample, 50);
    setTimeout(() => { clearInterval(e); clearInterval(q); live = false; frames.sort((x, y) => x - y); const s1 = window.NTPlannerNavState(); done({ p, h, próbki: S.n, 'z brakiem %': +(100 * S.bad / S.n).toFixed(1), 'pusty róg %': +(100 * S.corner / S.n).toFixed(1), 'największy brak, % ekranu': +(100 * S.maxArea).toFixed(2), 'najdłuższy brak ms': Math.round(S.maxGapMs), 'kafel jeszcze się rozjaśnia %': +(100 * S.faded / S.n).toFixed(1), 'klatka p95 ms': +(frames[Math.floor(frames.length * .95)] || 0).toFixed(1), 'klatki > 50 ms': frames.filter((x) => x > 50).length, moveend: s1.moveEnds - s0.moveEnds, 'sprawdzenia kafli': s1.tiles ? s1.tiles.updates - s0.tiles.updates : null, podążanie: !s1.recenter && s1.touches === 0 }); }, warm + secs * 1000);
  });
  const rows = [];
  for (const delay of DELAYS) for (const mode of MODES) for (const shape of SHAPES) {
    const t = await setup({ w: VW, hh: VH, mobile: VW < 800, pref: JSON.stringify({ drive: mode }) }); t.net.delay = delay; await t.start(); await t.go(4); let p0 = t.gps, h0 = HDG;
    for (const z of ZOOMS) for (const kmh of SPEEDS) {
      for (let k = 0; k < 6; k++) { const d = z - (await t.st()).zoom; if (!d) break; await t.f().click('.leaflet-control-zoom-' + (d > 0 ? 'in' : 'out')); await sleep(450); }
      assert.equal((await t.st()).zoom, z, 'zoom ' + z); const n0 = t.net.tiles, r = await t.f().evaluate(RUN, { p0, h0, kmh, shape, secs: SECS, warm: 4000 + 2 * delay }); p0 = r.p; h0 = shape === 'prosta' ? HDG : r.h; delete r.p; delete r.h;
      const row = { opóźnienie: delay, orientacja: mode, ruch: shape, zoom: z, kmh, ...r, 'nowe kafle/min': Math.round((t.net.tiles - n0) * 60000 / (4000 + 2 * delay + SECS * 1000)) }; rows.push(row); console.log(JSON.stringify(row));
    }
    await t.context.close();
  }
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(rows, null, 1));
  const strict = rows.filter((r) => r.opóźnienie === 0), bad = strict.filter((r) => r['z brakiem %'] > 0 || !r.podążanie);
  console.log((REPORT ? 'POMIAR: ' : bad.length ? 'FAIL: ' : 'PASS: ') + 'pełne pokrycie przy 0 ms: ' + (strict.length - bad.length) + '/' + strict.length + ' przejazdów · błędy JS: ' + JSON.stringify(h.errors));
  await browser.close(); process.exit(!REPORT && (bad.length || h.errors.length) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
