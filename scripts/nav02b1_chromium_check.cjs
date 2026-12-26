'use strict';
// NAV-02B.1: orientacja mapy w PRAWDZIWYM index.html + planner.html (Chromium). GPS, konto i kafle podstawione.
// node scripts/nav02b1_chromium_check.cjs   (LEAFLET_DIR, CHROME_PATH, SHOTS_DIR, ONLY — jak pozostałe kontrole; wymaga pngjs)
// Geometria: oczekiwane położenie na ekranie liczone z numeru kafla (z/x/y) i kąta, niezależnie od funkcji Leaflet i aplikacji.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium, createHarness, A, B } = require('./nt_app_harness.cjs');
const { PNG } = require('pngjs');
const SHOTS = process.env.SHOTS_DIR || '', ONLY = process.env.ONLY || '', KEY = 'nt-account-edit-preview-20261204:nt-nav-orientation-v1';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, total = 0;
async function check(name, fn) {
  if (ONLY && !name.includes(ONLY)) return; total++;
  try { await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 120000))]); passed++; console.log('PASS: ' + name); }
  catch (e) { console.log('FAIL: ' + name + '\n  ' + (e && e.stack || e)); }
}
const TILE = (() => { const p = new PNG({ width: 256, height: 256 }); for (let i = 0; i < 65536; i++) { const x = i % 256, y = i >> 8, l = x < 2 || y < 2; p.data.set(l ? [90, 100, 90, 255] : ((x >> 5) + (y >> 5)) % 2 ? [205, 216, 196, 255] : [222, 230, 212, 255], i * 4); } return PNG.sync.write(p); })();
const DEVICE = () => {
  if (!/planner\.html/.test(location.pathname)) return;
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

// Zgodność warstw: kafle, przypinki, linia trasy, strzałka/kropka i okrąg dokładności względem jednego kafla odniesienia.
const GEOMETRY = ({ gps, b }) => {
  const q = (s) => [...document.querySelectorAll(s)], C = (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const imgs = q('#map img.leaflet-tile').filter((i) => +getComputedStyle(i).opacity > 0 && !i.closest('.leaflet-tile-container').style.transform.includes('scale(0') && i.offsetWidth === 256);
  const zxy = (i) => i.src.match(/(\d+)\/(\d+)\/(\d+)\.png/).slice(1).map(Number), z = window.NTPlannerNavState().zoom;
  const tiles = imgs.filter((i) => zxy(i)[0] === z); if (!tiles.length) return { err: 'brak kafli z' + z };
  const proj = (la, lo) => { const n = 256 * 2 ** z, s = Math.sin(la * Math.PI / 180); return [(lo + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
  const ref = tiles[0], [, rx, ry] = zxy(ref), rs = C(ref), a = -b * Math.PI / 180;
  const scr = (w) => { const x = w[0] - (rx + .5) * 256, y = w[1] - (ry + .5) * 256; return [rs[0] + x * Math.cos(a) - y * Math.sin(a), rs[1] + x * Math.sin(a) + y * Math.cos(a)]; };
  const d = (p, w) => Math.hypot(p[0] - scr(w)[0], p[1] - scr(w)[1]); const out = { n: tiles.length };
  out.tiles = Math.max(...tiles.map((t) => { const [, x, y] = zxy(t); return d(C(t), [(x + .5) * 256, (y + .5) * 256]); }));
  const pins = q('.leaflet-marker-pane .number').map((e) => ({ c: C(e), t: e.textContent, m: new DOMMatrix(getComputedStyle(e.parentElement === null ? e : e).transform), r: e.getBoundingClientRect() }));
  const P = [[59.2, 17.5], [59.22, 17.56]]; out.pins = pins.length ? Math.max(...pins.filter((p) => /^[12]/.test(p.t)).map((p) => d(p.c, proj(...P[+p.t[0] - 1])))) : null; out.pinCount = pins.length;
  out.pinBox = pins.length ? Math.max(...pins.map((p) => Math.abs(p.r.width - q('.leaflet-marker-pane .number')[0].offsetWidth))) : null; // pionowa treść = prostokąt bez powiększenia
  // linia: punkty wierzchołków ścieżki SVG przeliczone macierzą ekranu; odległość od prostej trasy
  const s0 = scr(proj(59.2, 17.5)), s1 = scr(proj(59.21, 17.53)), L = Math.hypot(s1[0] - s0[0], s1[1] - s0[1]); let w = 0, cnt = 0;
  for (const p of q('.leaflet-overlay-pane path')) { const m = p.getScreenCTM(), len = p.getTotalLength(); if (!len) continue; for (let i = 0; i <= 10; i++) { const u = p.getPointAtLength(len * i / 10).matrixTransform(m), t = ((u.x - s0[0]) * (s1[0] - s0[0]) + (u.y - s0[1]) * (s1[1] - s0[1])) / L / L; if (t < 0 || t > 0.95) continue; cnt++; w = Math.max(w, Math.abs((u.x - s0[0]) * (s1[1] - s0[1]) - (u.y - s0[1]) * (s1[0] - s0[0])) / L); } } out.line = w; out.linePts = cnt;
  const ar = document.querySelector('.nt-nav-arrow') || document.querySelector('.nt-nav-position-live:not(.nt-nav-arrow):not(.nt-nav-position-accuracy)') || document.querySelector('.nt-nav-position-stale'), ac = document.querySelector('.nt-nav-position-accuracy');
  if (gps && ar) out.pos = d(C(ar), proj(gps.lat, gps.lon)); if (gps && ac) { const c = ac.getBBox(), m = ac.getScreenCTM(), u = new DOMPoint(c.x + c.width / 2, c.y + c.height / 2).matrixTransform(m); out.acc = d([u.x, u.y], proj(gps.lat, gps.lon)); }
  const H = document.getElementById('map').getBoundingClientRect(); out.center = ar ? [C(ar)[0] - H.left - H.width / 2, C(ar)[1] - H.top - H.height / 2] : null;
  // rogi ekranu pokryte kaflami
  out.corners = [[4, 4], [H.width - 4, 4], [4, H.height - 4], [H.width - 4, H.height - 4]].filter(([x, y]) => { const c = Math.cos(a), s = Math.sin(a); const rx2 = x + H.left - rs[0], ry2 = y + H.top - rs[1]; const wx = (rx + .5) * 256 + rx2 * c + ry2 * s, wy = (ry + .5) * 256 - rx2 * s + ry2 * c; return !tiles.some((t) => { const [, X, Y] = zxy(t); return X === Math.floor(wx / 256) && Y === Math.floor(wy / 256); }); }).length;
  return out;
};

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  async function setup({ w = 390, hh = 844, mobile = true, modes = ['drive'], pref = null, init = null } = {}) {
    const { context, page } = await h.newApp({ viewport: { width: w, height: hh }, isMobile: mobile, hasTouch: mobile });
    await context.addInitScript(DEVICE); if (init) await context.addInitScript(init);
    const net = { tiles: 0 }; await context.route('https://tile.openstreetmap.org/**', (r) => { net.tiles++; r.fulfill({ status: 200, contentType: 'image/png', body: TILE }); });
    await h.signIn(page, A);
    await page.evaluate(([o, modes, pref, KEY]) => {
      if (pref) localStorage.setItem(KEY, pref);
      const base = window.mkRoute('acc-1', 'Trasa', 59.2), M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
      let t = M.renameTrip(M.emptyTrip(), 'Trasa'); const P = modes.length === 1 ? [[59.2, 17.5], [59.22, 17.56]] : [[59.2, 17.5], [59.21, 17.53], [59.22, 17.56]];
      P.forEach((p, i) => { t = M.add(t, { lat: p[0], lon: p[1], name: 'P' + i, kind: i === 0 ? 'start' : i === P.length - 1 ? 'finish' : 'stop', mode: i ? modes[i - 1] : 'none' }); });
      const routes = {}; for (const s of R.displaySegments(t, {})) routes[s.key] = { key: s.key, mode: s.mode, status: 'routed', legalAccess: 'unverified', points: [s.from, { lat: (s.from.lat + s.to.lat) / 2, lon: (s.from.lon + s.to.lon) / 2 }, s.to], km: 4 };
      window.__ntFake.routes[o] = [{ ...base, data: I.pack(t, routes) }];
    }, [A.id, modes, pref, KEY]);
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
  const aligned = (g, what, { pos = true, tol = 1.6 } = {}) => {
    assert.ok(!g.err, what + ': ' + g.err); assert.ok(g.tiles <= tol, what + ' kafle ' + JSON.stringify(g)); assert.equal(g.corners, 0, what + ' rogi bez kafli ' + JSON.stringify(g));
    if (g.pins !== null) assert.ok(g.pins <= tol && g.pinBox <= 1, what + ' punkty ' + JSON.stringify(g)); assert.ok(g.linePts > 3 && g.line <= tol, what + ' linia ' + JSON.stringify(g));
    if (pos) assert.ok(g.pos <= 2 && g.acc <= 2, what + ' pozycja/okrąg ' + JSON.stringify(g));
  };
  const settle = async (t) => { await t.emit({ ...t.gps, h: HDG, v: 14 }); await sleep(1500); };

  await check('1. samochód domyślnie: kierunek u góry; kompas wskazuje północ; warstwy zgodne; strzałka w środku i w górę', async () => {
    const t = await setup(); const k0 = (await t.clean()).keys; await t.start(); let c = await t.compass(); assert.equal(c.hidden, false); assert.ok(c.w >= 48 && c.h >= 48); assert.match(c.label, /Teraz: Kierunek jazdy u góry/);
    await t.go(7); const s = await t.st(); assert.ok(Math.abs(diff(s.turn.bearing, HDG)) < 1, 'kąt ' + s.turn.bearing); c = await t.compass(); assert.ok(Math.abs(diff(c.deg, -HDG)) < 1);
    await settle(t); const g = await t.geo(); aligned(g, 'jazda'); assert.ok(Math.abs(g.center[0]) <= 1.5 && Math.abs(g.center[1]) <= 1.5, JSON.stringify(g.center)); await t.shot('jazda_390');
    const up = await t.f().evaluate(() => { const m = document.querySelector('.nt-nav-arrow svg').getScreenCTM(); return Math.atan2(m.b, m.a) * 180 / Math.PI; }); assert.ok(Math.abs(diff(up, 0)) < 1.5, 'strzałka ' + up);
    assert.equal(await t.f().evaluate((k) => localStorage.getItem(k), KEY), null, 'bez zapisu, gdy użytkownik nie wybierał'); assert.ok(k0 >= 0); await t.context.close();
  });
  await check('1. pieszo domyślnie: północ u góry i zwykły obszar kafli; osobna pamięć; wybór przeżywa ponowne uruchomienie', async () => {
    const t = await setup({ modes: ['walk'] }); await t.start(); await t.go(6, { v: 1.6 }); let s = await t.st(); assert.deepEqual([s.turn.mode, s.turn.choice, s.turn.bearing, s.turn.wide], ['walk', 'north', 0, false]);
    await t.tap(); assert.match((await t.compass()).tip, /Kierunek marszu u góry/); await t.go(5, { v: 1.6 }); s = await t.st(); assert.ok(Math.abs(diff(s.turn.bearing, HDG)) < 6, 'marsz ' + s.turn.bearing);
    assert.equal(await t.f().evaluate((k) => localStorage.getItem(k), KEY), '{"walk":"heading"}');
    await t.f().evaluate(() => document.getElementById('nt-nav-end').click()); await sleep(400); await t.start(); assert.equal((await t.st()).turn.choice, 'heading'); await t.context.close();
    const u = await setup({ pref: '{"drive":"north","walk":"heading"}' }); await u.start(); await u.go(5); s = await u.st(); assert.deepEqual([s.turn.choice, s.turn.bearing], ['north', 0]); await u.context.close();
  });
  await check('kompas: kierunek → północ → kierunek; podpowiedź; przed ruszeniem mapa stoi', async () => {
    const t = await setup(); await t.start(); await t.tap(); assert.equal((await t.compass()).tip, 'Północ u góry'); await t.tap(); assert.equal((await t.compass()).tip, 'Kierunek jazdy u góry – gdy ruszysz'); assert.equal((await t.st()).turn.bearing, 0);
    await t.go(6); await t.tap(); await t.go(4); const s = await t.st(); assert.deepEqual([s.turn.bearing, s.turn.wide, s.recenter], [0, false, false]); aligned(await (await settle(t), t.geo()), 'północ'); await t.tap(); await t.go(3); assert.ok(Math.abs(diff((await t.st()).turn.bearing, HDG)) < 1); await sleep(300); await t.shot('kompas_390'); await t.context.close();
  });
  await check('3. warstwy zgodne w trakcie obrotu', async () => {
    const t = await setup(); await t.start(); await t.go(6); const seen = new Set();
    for (const hd of [150, 240]) { for (let i = 0; i < 3; i++) { const p = t.gps; await t.emit({ ...p, h: hd, v: 14 }); for (let k = 0; k < 6; k++) { await sleep(150);
      const g = await t.f().evaluate(`(()=>{const G=${GEOMETRY.toString()};const b=window.NTPlannerNavState().turn.bearing;return {b,...G({gps:null,b})};})()`); seen.add(Math.round(g.b / 10)); aligned(g, 'obrót ' + g.b.toFixed(0) + '°', { pos: false }); } } }
    assert.ok(seen.size >= 8, 'zmierzone kąty: ' + seen.size); await t.context.close();
  });
  await check('3. przesunięcie, przybliżenie i oddalenie na obróconej mapie; dwa palce obracają (NAV-02E); „Wróć do pozycji”', async () => {
    const t = await setup(); await t.start(); await t.go(6); await settle(t); const b = (await t.st()).turn.bearing; const c0 = (await t.geo()).center;
    await t.drag(70, -90); let g = await t.geo(); assert.ok(Math.hypot(g.center[0] - c0[0] - 70, g.center[1] - c0[1] + 90) <= 4, 'mapa pod palcem ' + g.center); assert.equal((await t.st()).recenter, true); aligned(g, 'po przesunięciu');
    await t.go(3, { h: 200 }); assert.equal((await t.st()).turn.bearing, b, 'bez centrowania mapa się nie obraca'); await settle(t);
    await t.f().click('.leaflet-control-zoom-out'); await sleep(900); aligned(await t.geo(), 'po oddaleniu'); await t.f().click('.leaflet-control-zoom-in'); await sleep(900); aligned(await t.geo(), 'po przybliżeniu');
    await t.f().click('.leaflet-control-zoom-out'); await sleep(700); const z0 = (await t.st()).zoom, q = [190, 400], pts = (a, r) => [[q[0] + r * Math.cos(a), q[1] + r * Math.sin(a)], [q[0] - r * Math.cos(a), q[1] - r * Math.sin(a)]];
    await t.touch('touchStart', pts(0, 50)); for (let i = 1; i <= 20; i++) { await t.touch('touchMove', pts(i * 0.04, 50 + i * 2.5)); await sleep(20); } await t.touch('touchEnd', []); await sleep(900);
    let s = await t.st(); assert.equal(s.zoom, z0 + 1); assert.ok(Math.abs(diff(s.turn.bearing, b - (0.8 * 180 / Math.PI - 20))) < 1, 'NAV-02E: obrót palców obraca mapę (próg 20° przy przybliżaniu)'); await settle(t); g = await t.geo(); aligned(g, 'po geście dwoma palcami');
    await t.f().click('#nt-nav-recenter'); await sleep(200); g = await t.geo(); assert.ok(Math.hypot(...g.center) <= 2, 'środek ' + g.center); await t.go(4); s = await t.st(); assert.equal(s.recenter, false); assert.ok(Math.abs(diff(s.turn.bearing, HDG)) < 1); await settle(t); aligned(await t.geo(), 'po powrocie');
    await t.drag(60, 60); await t.tap(); await sleep(2500); s = await t.st(); assert.deepEqual([s.turn.bearing, s.recenter], [0, true], 'północ bez centrowania'); await t.tap(); await t.go(4); s = await t.st(); assert.equal(s.recenter, false, 'kierunek u góry przywraca centrowanie'); assert.ok(Math.abs(diff(s.turn.bearing, HDG)) < 1); await t.context.close();
  });
  await check('3. Mac 1440: kółko myszy, przeciąganie i strzałki klawiatury na obróconej mapie; zmiana rozmiaru okna', async () => {
    const t = await setup({ w: 1440, hh: 820, mobile: false }); await t.start(); await t.go(6); await settle(t); aligned(await t.geo(), 'mac'); await t.shot('jazda_1440');
    const c0 = (await t.geo()).center; await t.page.mouse.move(900, 500); await t.page.mouse.down(); for (let i = 1; i <= 10; i++) { await t.page.mouse.move(900 + 8 * i, 500 - 5 * i); await sleep(20); } await sleep(150); await t.page.mouse.up(); await sleep(300);
    let g = await t.geo(); assert.ok(Math.hypot(g.center[0] - c0[0] - 80, g.center[1] - c0[1] + 50) <= 4, 'przeciąganie ' + g.center); aligned(g, 'po przeciągnięciu');
    const pin = await t.geo(); await t.page.mouse.move(700, 400); await t.page.mouse.wheel(0, 400); await sleep(1200); aligned(await t.geo(), 'po kółku');
    await t.f().evaluate(() => document.getElementById('map').focus({ preventScroll: true })); const k0 = (await t.geo()).center; await t.page.keyboard.press('ArrowRight'); await sleep(600); const k1 = (await t.geo()).center; assert.ok(k1[0] - k0[0] < -60 && Math.abs(k1[1] - k0[1]) <= 3, 'strzałka w prawo ' + k0 + ' → ' + k1); assert.ok(pin);
    await t.f().click('#nt-nav-recenter'); await t.page.setViewportSize({ width: 1101, height: 700 }); await sleep(500); await t.go(3); await settle(t); g = await t.geo(); aligned(g, 'po zmianie okna'); assert.ok(Math.hypot(...g.center) <= 2, 'środek ' + g.center); await t.context.close();
  });
  await check('2. pomiar nieaktualny, odrzucony, niedokładny, postój i utrata sygnału nie zmieniają kąta', async () => {
    const t = await setup(); await t.start(); await t.go(5, { age: 7000 }); assert.equal((await t.st()).turn.bearing, 0, 'nieaktualne nie potwierdzają ruchu'); assert.equal((await t.st()).turn.reliable, false);
    await t.go(6); const b = (await t.st()).turn.bearing; assert.ok(Math.abs(diff(b, HDG)) < 1); let s0; const same = async (w) => assert.equal((await t.st()).turn.bearing, b, w);
    await sleep(8000); await t.go(3, { h: 200, age: 6000 }); s0 = await t.st(); assert.deepEqual([s0.aged, s0.position], [true, 'aged'], 'pomiar przyjęty, ale nieaktualny'); await same('aged'); await t.go(5); await t.go(3, { h: 200, age: 60000 }); await same('odrzucony: stary'); await t.go(2, { h: 200, acc: 500 }); await same('odrzucony: dokładność');
    await t.go(3, { h: 200, acc: 40 }); await same('40 m'); await t.go(5, { h: 200, v: 0.4 }); await same('postój'); await sleep(6500); assert.equal((await t.st()).aged, true); await same('pozycja sprzed X s'); await sleep(26000); assert.equal((await t.st()).position, 'stale'); await same('brak sygnału'); aligned(await t.geo(undefined, null), 'brak sygnału', { pos: false });
    assert.equal((await t.st()).loop, false, 'bez pętli animacji'); await t.go(6); assert.ok(Math.abs(diff((await t.st()).turn.bearing, HDG)) < 1); await t.context.close();
  });
  for (const v of [null, -1]) await check('D-1 bez prędkości z urządzenia (coords.speed = ' + v + '): 1,2 m/s nie obraca, 10 m/s obraca', async () => {
    const t = await setup(); await t.start(); for (let i = 0; i < 26; i++) { t.m += 1.2; t.gps = at(t.m); await t.emit({ ...t.gps, v }); await sleep(1000); }
    let s = await t.st(); assert.equal(s.marker.moving, true, 'ruch rozpoznany z pozycji'); assert.deepEqual([s.turn.bearing, s.turn.reliable], [0, false]);
    for (let i = 0; i < 7; i++) { t.m += 10; t.gps = at(t.m); await t.emit({ ...t.gps, v }); await sleep(1000); } s = await t.st(); assert.ok(Math.abs(diff(s.turn.bearing, HDG)) < 1, 'kąt ' + s.turn.bearing); await t.context.close();
  });
  await check('trasa mieszana: samochód → pieszo zmienia orientację na północ dopiero po potwierdzeniu trybu', async () => {
    const t = await setup({ modes: ['drive', 'walk'] }); await t.start(); await t.go(6); assert.equal((await t.st()).turn.mode, 'drive'); t.m = 2042 - 60; await t.go(1, { v: 14 }); t.m = 2055; await t.go(14, { v: 6 }); const s = await t.st(); assert.deepEqual([s.turn.mode, s.turn.choice, s.turn.bearing], ['walk', 'north', 0]); await t.context.close();
  });

  const ends = {
    'Zakończ': async (t) => t.f().evaluate(() => document.getElementById('nt-nav-end').click()),
    'zamknięcie planera': async (t) => t.page.evaluate(() => document.getElementById('nt-close-planner-btn').click()),
    'zmiana konta': async (t) => t.page.evaluate((u) => window.__ntFake.switchDirect(u), B),
    'wylogowanie': async (t) => t.page.evaluate(() => window.__ntFake.signOutRemote()),
    'pagehide': async (t) => t.f().evaluate(() => window.dispatchEvent(new Event('pagehide')))
  };
  for (const [name, end] of Object.entries(ends)) await check('4. ' + name + ' w trakcie obrotu: północ, zwykła mapa, brak nasłuchów; spóźniony pomiar i klatka nic nie robią', async () => {
    const t = await setup(); const k0 = (await t.clean()).keys; await t.start(); assert.equal((await t.clean()).keys, k0 + 1); await t.go(4); await t.emit({ ...at(t.m + 14), h: 230, v: 14 }); await sleep(1000); await t.emit({ ...at(t.m + 28), h: 230, v: 14 }); await sleep(250);
    const frame = t.f(); await end(t); await sleep(600); const c = await t.compass(); assert.deepEqual([c.deg, c.hidden, c.tip], [0, true, '']);
    const dead = name === 'wylogowanie' || name === 'zmiana konta' ? await frame.evaluate(() => typeof window.NTPlannerNavState !== 'function').catch(() => true) : false;
    if (!dead) {
      const ok = async (w) => { const s = await t.clean(); assert.deepEqual([s.rotor, s.direct, s.nav, s.watch, s.keys, s.turn, s.bound, s.loop], [false, true, '', 0, k0, null, false, false], w); }; await ok('po zakończeniu');
      await t.f().evaluate((p) => { for (let i = 0; i < 5; i++) window.__emit({ ...p, h: 230, v: 14, late: true }); for (const cb of window.__cbs) cb(performance.now()); window.NTPlannerCompassTap(); }, at(200)); await sleep(400); await ok('po spóźnionych zdarzeniach'); assert.equal((await t.compass()).deg, 0);
      if (name === 'Zakończ') { const g = await t.geo(0, null); aligned(g, 'zwykła mapa', { pos: false }); const sz = await t.f().evaluate(() => { const p = document.querySelector('.leaflet-marker-pane .number'); return getComputedStyle(p).rotate; }); assert.equal(sz, 'none');
        const P = () => t.f().evaluate(() => { const r = document.querySelector('.leaflet-marker-pane .number').getBoundingClientRect(); return [r.left, r.top]; }); const p0 = await P(); await t.touch('touchStart', [[180, 200]]); for (let i = 1; i <= 10; i++) { await t.touch('touchMove', [[180 + 5 * i, 200 + 3 * i]]); await sleep(20); } await sleep(150); await t.touch('touchEnd', []); await sleep(300); const p1 = await P(); assert.ok(Math.hypot(p1[0] - p0[0] - 50, p1[1] - p0[1] - 30) <= 4, 'przeciąganie po zakończeniu'); await t.start(); await t.go(5); assert.ok(Math.abs(diff((await t.st()).turn.bearing, HDG)) < 1, 'druga sesja'); }
    }
    await t.context.close();
  });
  await check('4. dotarcie do celu: mapa zostaje w miejscu bez GPS, kompas działa, „Zakończ” przywraca północ', async () => {
    const t = await setup(); await t.start(); await t.go(5); const goal = { lat: 59.22, lon: 17.56 }; for (let i = 0; i < 5; i++) { await t.emit({ ...at(4070 + i * 3), h: HDG, v: 3 }); await sleep(700); } let s = await t.st(); if (s.phase !== 'arrived') { for (let i = 0; i < 4; i++) { await t.emit({ ...goal, h: HDG, v: 2 }); await sleep(900); } s = await t.st(); }
    assert.equal(s.phase, 'arrived'); assert.equal(s.watching, false); await t.tap(); await sleep(2500); assert.equal((await t.st()).turn.bearing, 0); await t.f().evaluate(() => document.getElementById('nt-nav-end').click()); await sleep(300); assert.equal((await t.clean()).rotor, false); await t.context.close();
  });

  const faults = {
    'przy starcie: nieobsługiwana wersja Leaflet': { init: () => { if (!/planner/.test(location.pathname)) return; let v; Object.defineProperty(window, 'L', { configurable: true, get: () => v, set(x) { v = x; try { x.version = '2.0.0'; } catch (_) {} } }); } },
    'przy starcie: błąd przenoszenia warstwy': { before: () => { const o = Node.prototype.appendChild; Node.prototype.appendChild = function (n) { if (this.className === 'nt-map-rotor') { Node.prototype.appendChild = o; throw Error('test'); } return o.call(this, n); }; } },
    'w trakcie jazdy: błąd ustawienia kąta': { mid: () => { const r = document.querySelector('.nt-map-rotor'); r.style.setProperty = () => { throw Error('test'); }; } },
    'w trakcie jazdy: warstwa mapy wyjęta z pojemnika i zmiana obszaru': { mid: () => { const r = document.querySelector('.nt-map-rotor'); document.getElementById('map').appendChild(r.firstChild); }, tap: true }
  };
  for (const [name, x] of Object.entries(faults)) await check('5. awaria ' + name + ' → pełna mapa z północą u góry, nawigacja trwa', async () => {
    const t = await setup({ init: x.init || null }); if (x.before) await t.f().evaluate(x.before); await t.start(); await t.go(5);
    if (x.mid) { assert.ok((await t.st()).turn.bearing > 50); await t.f().evaluate(x.mid); if (x.tap) { await t.tap(); await sleep(1500); } for (const hd of [150, 150, 150]) await t.go(1, { h: hd }); }
    let s = await t.st(); assert.deepEqual([s.turn, s.phase, s.watching], [null, 'active', true]); const c = await t.clean(); assert.deepEqual([c.rotor, c.direct], [false, true]); const cc = await t.compass(); assert.deepEqual([cc.deg, cc.hidden], [0, true]);
    await settle(t); let g = await t.geo(0); aligned(g, 'po awarii'); assert.ok(Math.hypot(...g.center) <= 2, 'centrowanie ' + g.center);
    const c0 = g.center; await t.drag(60, -40); g = await t.geo(0); assert.ok(Math.hypot(g.center[0] - c0[0] - 60, g.center[1] - c0[1] + 40) <= 4, 'przesuwanie'); await t.f().click('.leaflet-control-zoom-out'); await sleep(900); aligned(await t.geo(0), 'zoom po awarii'); await t.f().click('#nt-nav-recenter'); await t.go(2); await settle(t); assert.ok(Math.hypot(...(await t.geo(0)).center) <= 2); await t.context.close();
  });
  await check('układ 360×740: przycisk kompasu nie nachodzi na „Zamknij planer” i zoom; bez przewijania w poziomie; podpowiedź mieści się', async () => {
    const t = await setup({ w: 360, hh: 740 }); await t.start(); await t.go(4); await t.tap(); const r = await t.page.evaluate(() => { const q = (i) => document.getElementById(i).getBoundingClientRect(); const c = q('nt-compass-btn'), p = q('nt-close-planner-btn'), i = q('nt-compass-tip'); return { gap: c.top - p.bottom, left: c.left, tip: i.right, tipW: i.width, sw: document.documentElement.scrollWidth - innerWidth }; }); assert.ok(r.gap >= 9 && r.left >= 0 && r.tipW > 40 && r.tip <= 300 && r.sw <= 0, JSON.stringify(r)); await t.shot('podpowiedz_360'); await t.context.close();
  });
  if (!ONLY) { assert.deepEqual(h.errors, [], 'błędy JS'); }
  console.log('NAV-02B.1: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · błędy JS: ' + JSON.stringify(h.errors) + ' · obce hosty: ' + JSON.stringify([...new Set(h.foreign || [])]));
  await browser.close(); process.exit(passed === total ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
