'use strict';
// NAV-02C: zoom 17–19, symbole strzałka/samochód i panel „Znacznik pozycji” w PRAWDZIWYM index.html + planner.html (Chromium). GPS, konto i kafle podstawione.
// node scripts/nav02c_chromium_check.cjs   (LEAFLET_DIR, CHROME_PATH, SHOTS_DIR, ONLY — jak pozostałe kontrole; wymaga pngjs)
// Geometria: oczekiwane położenie na ekranie liczone z numeru kafla (z/x/y) i kąta, niezależnie od funkcji Leaflet i aplikacji.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
const { PNG } = require('pngjs');
const SHOTS = process.env.SHOTS_DIR || '', ONLY = process.env.ONLY || '', KEY = 'nt-account-edit-preview-20261204:nt-nav-orientation-v1', LOOK = 'nt-account-edit-preview-20261204:nt-nav-marker-v1';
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
  async function setup({ w = 390, hh = 844, mobile = true, modes = ['drive'], pref = null, init = null, pts = null, look = null, dpr = 1, tile = null } = {}) {
    const { context, page } = await h.newApp({ viewport: { width: w, height: hh }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: dpr });
    await context.addInitScript(DEVICE); if (init) await context.addInitScript(init);
    if (look) await context.addInitScript(([k, v]) => { try { if (!sessionStorage.getItem('nt-test-look')) { sessionStorage.setItem('nt-test-look', '1'); localStorage.setItem(k, v); } } catch (_) {} }, [LOOK, look]);
    const net = { tiles: 0, z: new Set() }; await context.route('https://tile.openstreetmap.org/**', (r) => { net.tiles++; const m = r.request().url().match(/(\d+)\/(\d+)\/(\d+)\.png/).slice(1).map(Number); net.z.add(m[0]); r.fulfill(tile ? { status: 200, contentType: 'image/svg+xml', body: tile(...m) } : { status: 200, contentType: 'image/png', body: TILE }); });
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
  // Jazda po rzeczywistym kursie; co sekundę: pojazd w środku mapy, bez „Wróć do pozycji”, bez blokad.
  const drive = async (t, n, hd, follow = true) => { for (let i = 0; i < n; i++) { const k = Math.cos(t.gps.lat * Math.PI / 180), a = hd * Math.PI / 180; t.gps = { lat: t.gps.lat + 14 * Math.cos(a) / MPD, lon: t.gps.lon + 14 * Math.sin(a) / (MPD * k) }; await t.emit({ ...t.gps, h: hd, v: 14 }); await sleep(1000); if (follow) await centered(t, 'jazda ' + hd.toFixed(0) + '° s' + (i + 1)); } };
  const off = async (t) => Math.hypot(...(await t.geo()).center);
  const centered = async (t, w) => { const d = await off(t), s = await t.st(); assert.ok(d <= 3, w + ': pojazd ' + d.toFixed(1) + ' px od środka ' + JSON.stringify(s)); assert.deepEqual([s.recenter, s.touches, s.zoomHeld], [false, 0, false], w); };
  const bearing = async (t, b, w) => { const x = (await t.st()).turn.bearing; assert.ok(Math.abs(diff(x, b)) < 6, w + ': kąt mapy ' + x + ', oczekiwany ' + b); assert.ok(Math.abs(diff((await t.compass()).deg, -x)) < 1, w + ': igła'); };
  // Warunek zaliczenia: dalsza jazda, dwa zakręty i kompas w obie strony bez ponownego uruchamiania nawigacji.
  const accept = async (t) => { await drive(t, 3, HDG); await drive(t, 4, 150); await bearing(t, 150, 'zakręt 1'); await t.tap(); await drive(t, 3, 150); await bearing(t, 0, 'północ'); await t.tap(); await drive(t, 5, 230); await bearing(t, 230, 'zakręt 2'); };
  const back = async (t) => { assert.equal((await t.st()).recenter, true, '„Wróć do pozycji” widoczne'); await t.f().click('#nt-nav-recenter'); await sleep(500); await centered(t, 'po „Wróć”'); };
  const begin = async (o) => { const t = await setup(o); await t.start(); await t.go(4); await centered(t, 'start'); return t; };
  const pin = (t) => t.f().evaluate(() => { const r = document.querySelector('.leaflet-marker-pane .number').getBoundingClientRect(), f = window.frameElement.getBoundingClientRect(); return [r.left + r.width / 2 + f.left, r.top + r.height / 2 + f.top]; });
  const grab = (t, p) => t.f().evaluate(([x, y]) => { const f = window.frameElement.getBoundingClientRect(); window.__tg = document.elementFromPoint(x - f.left, y - f.top); return !!window.__tg.closest('.leaflet-marker-icon'); }, p);
  const conn = (t) => t.f().evaluate(() => window.__tg.isConnected);
  const cut = (t) => t.f().evaluate(() => window.__tg.closest('.leaflet-marker-icon').remove()); // wymuszone usunięcie elementu spod palca
  const onPin = async (t) => { t.m += 14; t.gps = at(t.m); await t.emit({ ...t.gps, h: HDG, v: 14 }); await sleep(300); const p = await pin(t); assert.ok(await grab(t, p), 'palec na znaczniku'); return p; };
  const move = async (t, fn, n = 12) => { for (let i = 1; i <= n; i++) { await t.touch('touchMove', fn(i / n)); await sleep(20); } };

  const look = async (t) => (await t.st()).look;
  const btn = (t) => t.page.locator('#nt-marker-btn');
  const sheet = (t) => t.f().locator('#nt-marker-sheet');
  const pick = async (t, symbol, color) => { await btn(t).click(); await t.f().locator('#nt-marker-sheet input[value=' + symbol + ']').click(); if (color) await t.f().locator('#nt-marker-sheet input[value=' + color + ']').click(); await t.f().click('.nt-marker-done'); await sleep(250); };
  const plus = async (t, n = 1, how = 'in') => { for (let i = 0; i < n; i++) { await t.f().click('.leaflet-control-zoom-' + how); await sleep(500); } };
  // Kąt przodu symbolu na ekranie = obrót rysunku − kąt mapy; położenie środka pojemnika.
  const mark = (t) => t.f().evaluate(() => { const a = document.querySelector('.nt-nav-arrow'); if (!a) return { kind: document.querySelector('.nt-nav-position-stale') ? 'szara' : document.querySelector('.nt-nav-position-live') ? 'kropka' : 'brak' }; const s = a.querySelector('svg'), r = s.getBoundingClientRect(), b = a.getBoundingClientRect(), t = (window.NTPlannerNavState().turn || { bearing: 0 }).bearing;
    return { kind: s.getAttribute('viewBox').startsWith('-22') ? 'samochód' : 'strzałka', w: parseFloat(getComputedStyle(s).width), angle: ((parseFloat(/rotate\(([-\d.]+)/.exec(s.style.transform)[1]) - t) % 360 + 360) % 360, c: [b.left + b.width / 2, b.top + b.height / 2], s: [r.left + r.width / 2, r.top + r.height / 2], fill: s.innerHTML.includes('#E5383B') ? 'red' : s.innerHTML.includes('#E4E9EC') ? 'white' : 'blue' }; });
  const pinch = async (t, from, to, c = [190, 330], end = 'touchEnd') => { await t.touch('touchStart', [[c[0] - from, c[1]], [c[0] + from, c[1]]]); await move(t, (k) => { const d = from + (to - from) * k; return [[c[0] - d, c[1]], [c[0] + d, c[1]]]; }); await t.touch(end, []); await sleep(800); };

  await check('start na zoomie 17; + do 18 i 19 podczas podążania; przy 19 przycisk + wygaszony; kafle nigdy powyżej 19', async () => {
    const t = await begin(); assert.equal((await t.st()).zoom, 17); assert.equal((await t.st()).maxZoom, 19); const inn = () => t.f().evaluate(() => { const a = document.querySelector('.leaflet-control-zoom-in'), o = document.querySelector('.leaflet-control-zoom-out'); return { off: a.classList.contains('leaflet-disabled'), aria: a.getAttribute('aria-disabled'), c: getComputedStyle(a).color, o: getComputedStyle(o).color, cur: getComputedStyle(a).cursor }; });
    assert.equal((await inn()).off, false); for (const z of [18, 19]) { await plus(t); await drive(t, 2, HDG); assert.equal((await t.st()).zoom, z); }
    const a = await inn(); assert.deepEqual([a.off, a.aria, a.cur], [true, 'true', 'not-allowed']); assert.notEqual(a.c, a.o); await t.shot('zoom19-granica'); await t.f().evaluate(() => document.querySelector('.leaflet-control-zoom-in').click()); await sleep(500); await centered(t, 'kliknięcie wygaszonego +'); assert.equal((await t.st()).zoom, 19);
    await accept(t); await plus(t, 1, 'out'); assert.equal((await inn()).off, false); assert.ok(t.net.z.has(19) && Math.max(...t.net.z) === 19, [...t.net.z].join()); await t.f().click('#nt-nav-end'); await sleep(400); assert.equal((await t.st()).maxZoom, 19); await t.context.close();
  });
  await check('+ i − w widoku ręcznym do 19: podążanie wyłączone do „Wróć”, zoom zachowany', async () => {
    const t = await begin(); await t.drag(80, -90); await plus(t, 2); let s = await t.st(); assert.deepEqual([s.zoom, s.recenter], [19, true]); await back(t); assert.equal((await t.st()).zoom, 19); await drive(t, 3, HDG); await plus(t, 1, 'out'); assert.equal((await t.st()).zoom, 18); await accept(t); await t.context.close();
  });
  for (const z of [17, 18, 19]) await check('„Wróć” na zoomie ' + z + ': po przesunięciu zoom zostaje, podążanie, zakręty i kompas działają', async () => {
    const t = await begin(); await plus(t, z - 17); await t.drag(90, -80); assert.ok(await off(t) > 60); await back(t); assert.equal((await t.st()).zoom, z); await accept(t); assert.equal((await t.st()).zoom, z); await t.context.close();
  });
  for (const [z0, how, z1] of [[17, 'in', 18], [18, 'in', 19], [19, 'out', 18]]) for (const ms of [0, 120]) await check('„Wróć” ' + ms + ' ms po zmianie ' + z0 + ' → ' + z1 + ' (animacja zoomu)', async () => {
    const t = await begin(); await plus(t, z0 - 17); await t.drag(70, -80); await t.f().evaluate(([how, ms]) => new Promise((r) => { document.querySelector('.leaflet-control-zoom-' + how).click(); const go = () => { document.getElementById('nt-nav-recenter').click(); r(); }; if (ms) setTimeout(go, ms); else go(); }), [how, ms]); await sleep(900);
    assert.equal((await t.st()).zoom, z1); await centered(t, 'po animacji'); await drive(t, 3, 150); await bearing(t, 150, 'zakręt'); await t.context.close();
  });
  await check('zoom palcami 17 → 19 i próba dalej: widok ręczny, „Wróć” zachowuje 19, podążanie i obrót wracają', async () => {
    const t = await begin(); await pinch(t, 30, 150); let s = await t.st(); assert.ok(s.zoom >= 18 && s.recenter, JSON.stringify(s)); await pinch(t, 30, 150); s = await t.st(); assert.equal(s.zoom, 19); await pinch(t, 40, 120); assert.equal((await t.st()).zoom, 19); await back(t); assert.equal((await t.st()).zoom, 19); await accept(t); await pinch(t, 120, 50); assert.ok((await t.st()).zoom < 19); await back(t); await t.context.close();
  });
  await check('zoom 19: znacznik trasy pod palcem podczas przerysowania nie blokuje podążania', async () => {
    const t = await setup(); await t.start(); await t.go(1); await plus(t, 2); assert.equal((await t.st()).zoom, 19, 'z19 przed dotknięciem'); const p = await onPin(t); assert.equal((await t.st()).zoom, 19); await t.touch('touchStart', [p]); await sleep(60); await cut(t); assert.equal(await conn(t), false, 'znacznik usunięty spod palca'); assert.equal((await t.st()).touches, 1); await t.touch('touchEnd', []); await sleep(500); await centered(t, 'po dotyku'); await drive(t, 3, HDG); assert.equal((await t.st()).zoom, 19); await t.touch('touchStart', [[190, 330]]); await sleep(1200); await t.touch('touchEnd', []); await sleep(600); await centered(t, 'przytrzymanie na z19'); await accept(t); await t.context.close();
  });
  await check('kafle przy z18–19 z obrotem: geometria warstw zgodna podczas jazdy 50 km/h (gęsty pomiar pokrycia: nav02c1_coverage_check.cjs)', async () => {
    const t = await begin(); for (const z of [17, 18, 19]) { if (z > 17) await plus(t); const n0 = t.net.tiles, bad = []; for (let i = 0; i < 6; i++) { await drive(t, 1, HDG); const g = await t.geo(); bad.push(g.corners); assert.ok(g.tiles <= 1.5, z + ' ' + JSON.stringify(g)); } await sleep(1300); /* koniec płynnego odcinka: znacznik na ostatnim pomiarze */ const g = await t.geo(); assert.ok(g.tiles <= 1.5 && g.pos <= 2 && g.acc <= 2, z + ' ' + JSON.stringify(g)); console.log('  z' + z + ': nowe kafle / 6 s = ' + (t.net.tiles - n0) + ', puste rogi w kolejnych sekundach = ' + JSON.stringify(bad)); assert.ok(bad.every((b) => (b.length ?? b) === 0), 'puste rogi z' + z); } await t.context.close();
  });
  await check('zmiana symbolu i koloru: bez skoku pozycji, zoom, orientacja, podążanie i sesja bez zmian', async () => {
    const t = await begin(); await plus(t); await drive(t, 2, HDG); const s0 = await t.st(), m0 = await mark(t); assert.deepEqual([m0.kind, m0.w], ['strzałka', 36]);
    for (const [sym, col] of [['car', 'blue'], ['car', 'red'], ['car', 'white'], ['arrow', null]]) { await t.emit({ ...t.gps, h: HDG, v: 14 }); /* świeży pomiar w tym samym miejscu: wolny komputer nie przekroczy 5 s ważności GPS */ await pick(t, sym, col); if (process.env.SLOW_MS) await sleep(+process.env.SLOW_MS); const s = await t.st(), m = await mark(t); assert.deepEqual([m.kind, m.w, m.fill], sym === 'car' ? ['samochód', 44, col] : ['strzałka', 36, 'blue']); for (const q of [m.c, m.s]) assert.ok(Math.hypot(q[0] - m0.c[0], q[1] - m0.c[1]) <= 1, 'środek ' + JSON.stringify([m0, m])); assert.ok(Math.abs(diff(m.angle, m0.angle)) < 1); assert.deepEqual([s.zoom, s.recenter, s.phase, s.turn.choice, s.turn.bearing], [s0.zoom, false, 'active', s0.turn.choice, s0.turn.bearing]); }
    await pick(t, 'car', 'red'); await accept(t); assert.equal(await t.f().evaluate(() => window.__watch()), 1); await t.context.close();
  });
  await check('panel w widoku ręcznym: otwarcie, zmiana i zamknięcie nie włączają podążania ani nie ruszają mapy', async () => {
    const t = await begin(); await t.drag(80, -90); const c0 = await off(t), b0 = (await t.st()).turn.bearing; await pick(t, 'car', 'white'); const s = await t.st(); assert.deepEqual([s.recenter, s.turn.bearing, s.touches], [true, b0, 0]); assert.ok(Math.abs(await off(t) - c0) < 1); await drive(t, 2, HDG, false); assert.ok(await off(t) > 40); await back(t); await accept(t); await t.context.close();
  });
  await check('kierunek samochodu: do góry przy mapie wg jazdy, zgodnie z kursem przy północy u góry', async () => {
    const t = await begin({ look: '{"symbol":"car","color":"red"}' }); await drive(t, 5, 150); let m = await mark(t); assert.equal(m.kind, 'samochód'); assert.ok(Math.abs(diff(m.angle, 0)) < 8, 'wg jazdy ' + m.angle); await t.tap(); await drive(t, 4, 230); m = await mark(t); assert.ok(Math.abs(diff(m.angle, 230)) < 8, 'północ ' + m.angle); await t.context.close();
  });
  await check('wielkość symbolu z12–z19 i stały środek', async () => {
    const t = await begin({ look: '{"symbol":"car","color":"blue"}', pref: '{"drive":"north"}' }); await plus(t, 2); const w = {}; let c = null; for (let z = 19; z >= 11; z--) { if (z < 19) await plus(t, 1, 'out'); await drive(t, 1, HDG); const m = await mark(t); w[z] = +m.w.toFixed(1); c = c || m.c; assert.ok(Math.hypot(m.s[0] - c[0], m.s[1] - c[1]) <= 1.5, z + ' ' + JSON.stringify([c, m])); } assert.deepEqual([w[19], w[17], w[16], w[12], w[11]], [44, 44, 44, 34.2, 34.2]); await t.context.close();
  });
  await check('zapis: „Gotowe” zapamiętuje, × i Escape nie zmieniają; ponowna nawigacja i ponowne wczytanie strony', async () => {
    const t = await begin(); const raw = () => t.f().evaluate((k) => localStorage.getItem(k), LOOK); assert.equal(await raw(), null);
    for (const how of ['x', 'Escape']) { await btn(t).click(); await t.f().locator('#nt-marker-sheet input[value=car]').click(); if (how === 'x') await t.f().click('.nt-marker-x'); else await t.page.keyboard.press('Escape'); await sleep(150); assert.equal(await sheet(t).isVisible(), false); assert.equal((await t.st()).mode, true, 'nawigacja trwa'); assert.equal(await raw(), null); assert.equal((await look(t)).symbol, 'arrow'); }
    await pick(t, 'car', 'red'); assert.equal(await raw(), '{"symbol":"car","color":"red"}'); await btn(t).click(); assert.deepEqual(await t.f().evaluate(() => [...document.querySelectorAll('#nt-marker-sheet input:checked')].map((i) => i.value)), ['car', 'red']); await t.f().click('.nt-marker-x');
    await t.f().click('#nt-nav-end'); await sleep(300); assert.equal(await btn(t).isVisible(), false); await t.start(); await t.go(4); assert.equal((await mark(t)).fill, 'red'); await t.f().evaluate(() => location.reload()).catch(() => {}); await sleep(2500); assert.equal(await t.f().evaluate(() => { const s = window.NordicNavMarker.createStore().get(); return s.symbol + s.color; }), 'carred'); await t.context.close();
  });
  await check('pamięć niedostępna: nawigacja działa, wybór działa do zamknięcia strony', async () => {
    const t = await begin({ init: () => { const g = Storage.prototype.getItem, s = Storage.prototype.setItem; Storage.prototype.getItem = function (k) { if (/nav-marker/.test(k)) throw new DOMException('x', 'SecurityError'); return g.call(this, k); }; Storage.prototype.setItem = function (k, v) { if (/nav-marker/.test(k)) throw new DOMException('x', 'QuotaExceededError'); return s.call(this, k, v); }; } });
    await pick(t, 'car', 'white'); assert.equal((await mark(t)).fill, 'white'); await accept(t); await t.f().click('#nt-nav-end'); await sleep(300); await t.start(); await t.go(4); assert.equal((await mark(t)).kind, 'samochód'); await t.context.close();
  });
  await check('samochód → pieszo → samochód na trasie mieszanej; wybór zachowany', async () => {
    const pts = [0, 140, 200, 400].map((m) => { const p = at(m); return [p.lat, p.lon]; }), t = await setup({ modes: ['drive', 'walk', 'drive'], pts, look: '{"symbol":"car","color":"red"}' }); await t.start(); const seen = []; const step = async (n, v) => { for (let i = 0; i < n; i++) { await t.go(1, { v }); const m = await mark(t), l = await look(t); seen.push([Math.round(t.m), l.kind, m.kind]); assert.equal(l.symbol, 'car'); } };
    await step(8, 14); await step(20, 4); await step(10, 12); console.log('  ' + JSON.stringify(seen)); const kinds = seen.filter((x) => /samochód|strzałka/.test(x[2])); assert.ok(kinds.every((x) => (x[1] === 'drive') === (x[2] === 'samochód')), 'symbol = rodzaj odcinka'); assert.deepEqual(seen.map((x) => x[1]).filter((k, i, a) => k !== a[i - 1]), ['drive', 'walk', 'drive']); await t.context.close();
  });
  await check('postój, brak kierunku, pozycja nieaktualna i utrata GPS — samochód i strzałka', async () => {
    for (const symbol of ['car', 'arrow']) { const name = symbol === 'car' ? 'samochód' : 'strzałka'; const t = await setup({ look: JSON.stringify({ symbol, color: 'red' }) }); await t.start(); await t.emit({ ...at(0), v: 0 }); await sleep(400); assert.equal((await mark(t)).kind, 'kropka', 'brak kierunku'); await t.go(13); assert.equal((await mark(t)).kind, name); for (let i = 0; i < 9; i++) { await t.emit({ ...t.gps, v: 0 }); await sleep(1000); } assert.equal((await mark(t)).kind, name, 'postój'); assert.equal((await look(t)).kind, 'drive');
      await sleep(6000); assert.equal((await mark(t)).kind, 'szara', 'nieaktualna'); assert.match(await t.f().textContent('.nt-nav-status-text'), /Pozycja sprzed/); if (symbol === 'car') { await sleep(26500); assert.equal((await mark(t)).kind, 'szara', 'utrata'); assert.match(await t.f().textContent('.nt-nav-status-text'), /Brak sygnału GPS/); } await t.go(4); assert.equal((await mark(t)).kind, name, 'powrót'); await t.context.close(); }
  });
  await check('panel klawiaturą: Enter otwiera, strzałki wybierają, Enter zatwierdza, fokus wraca; Escape nie zamyka planera', async () => {
    const t = await begin({ w: 1280, hh: 800, mobile: false }); await btn(t).focus(); await t.page.keyboard.press('Enter'); await sleep(250); assert.equal(await sheet(t).isVisible(), true); assert.equal(await btn(t).getAttribute('aria-expanded'), 'true'); assert.equal(await t.f().evaluate(() => document.activeElement.value), 'arrow');
    await t.page.keyboard.press('ArrowRight'); await t.page.keyboard.press('Tab'); await t.page.keyboard.press('ArrowRight'); assert.equal(await t.f().evaluate(() => document.activeElement.value), 'red'); await t.shot('panel-komputer'); await t.page.keyboard.press('Enter'); await sleep(250); assert.deepEqual([(await look(t)).drawn, await sheet(t).isVisible(), await t.page.evaluate(() => document.activeElement.id)], ['car-red', false, 'nt-marker-btn']);
    await t.page.keyboard.press('Enter'); await sleep(200); await btn(t).focus(); await t.page.keyboard.press('Escape'); await sleep(200); assert.equal(await sheet(t).isVisible(), false, 'Escape ze strony nadrzędnej'); assert.equal(await t.page.evaluate(() => document.getElementById('nt-integrated-route-overlay').hidden), false); assert.equal((await t.st()).mode, true); await centered(t, 'po panelu'); await t.context.close();
  });
  await check('panel dotykiem (prawdziwe zdarzenia dotyku): wybór i „Gotowe”; mapa nie otrzymuje dotyku', async () => {
    const t = await begin(); const tapAt = async (loc) => { const b = await loc.boundingBox(); await t.touch('touchStart', [[b.x + b.width / 2, b.y + b.height / 2]]); await sleep(50); await t.touch('touchEnd', []); await sleep(250); }; await tapAt(btn(t)); await tapAt(t.f().locator('.nt-marker-option', { hasText: 'Samochód' })); await tapAt(t.f().locator('.nt-marker-option', { hasText: 'Biały' })); assert.equal((await t.st()).touches, 0); await tapAt(t.f().locator('.nt-marker-done')); assert.equal((await look(t)).drawn, 'car-white'); await centered(t, 'po panelu'); await accept(t); await t.context.close();
  });
  await check('koniec nawigacji i zamknięcie planera przy otwartym panelu: panel i przycisk znikają', async () => {
    const t = await begin(); await btn(t).click(); await t.f().evaluate(() => document.getElementById('nt-nav-end').click()); await sleep(400); assert.deepEqual([await sheet(t).isVisible(), await btn(t).isVisible()], [false, false]); await t.start(); await t.go(2); assert.equal(await btn(t).isVisible(), true); await btn(t).click(); await t.page.click('#nt-close-planner-btn'); await sleep(500); assert.equal(await btn(t).isVisible(), false); assert.equal((await t.st()).phase, 'idle'); await t.context.close();
  });
  for (const [w, hh, mobile] of [[320, 568, true], [360, 640, true], [360, 780, true], [412, 915, true], [640, 360, true], [1280, 800, false]]) await check('układ ' + w + '×' + hh + ': przycisk bez kolizji, panel mieści się w całości', async () => {
    const t = await begin({ w, hh, mobile }); await t.drag(60, 40).catch(() => {}); if (!mobile) { await t.page.mouse.move(500, 300); await t.page.mouse.down(); await t.page.mouse.move(600, 340, { steps: 5 }); await t.page.mouse.up(); await sleep(300); }
    await t.tap(); await sleep(100); const hit = (a, b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height; const B = await btn(t).boundingBox(); assert.ok(B.width >= 44 && B.height >= 44 && B.x >= 0 && B.y + B.height <= hh);
    for (const [n, l] of [['kompas', t.page.locator('#nt-compass-btn')], ['podpowiedź', t.page.locator('#nt-compass-tip')], ['zamknij', t.page.locator('#nt-close-planner-btn')], ['zoom', t.f().locator('.leaflet-control-zoom')], ['panel nawigacji', t.f().locator('#nt-nav-panel')], ['wróć', t.f().locator('#nt-nav-recenter')]]) if (await l.isVisible()) assert.equal(hit(B, await l.boundingBox()), false, 'kolizja: ' + n);
    await btn(t).click(); await t.f().locator('#nt-marker-sheet input[value=car]').click(); await sleep(300); const S = await sheet(t).boundingBox(), D = await t.f().locator('.nt-marker-done').boundingBox(), sc = await sheet(t).evaluate((e) => [e.scrollHeight, e.clientHeight, e.scrollWidth, e.clientWidth]); assert.ok(S.x >= 0 && S.x + S.width <= w && S.y >= 0 && S.y + S.height <= hh, JSON.stringify(S)); assert.ok(sc[2] <= sc[3], 'bez przewijania w poziomie'); for (const [n, id] of [['przycisk', '#nt-marker-btn'], ['kompas', '#nt-compass-btn'], ['zamknij', '#nt-close-planner-btn']]) assert.equal(hit(S, await t.page.locator(id).boundingBox()), false, 'panel pod: ' + n); assert.ok(D.y + D.height <= hh && D.y + D.height <= S.y + S.height, '„Gotowe” widoczne bez przewijania'); assert.equal(await sheet(t).evaluate((e) => [...e.querySelectorAll('.nt-marker-name')].every((x) => x.getBoundingClientRect().right <= x.parentElement.getBoundingClientRect().right)), true, 'podpisy w ramkach'); console.log('  panel ' + Math.round(S.height) + ' px, przewijanie w pionie: ' + (sc[0] > sc[1]) + ', „Gotowe” widoczne: ' + (D.y + D.height <= hh)); await t.shot('panel-' + w + 'x' + hh);
    if (sc[0] > sc[1]) await t.f().locator('.nt-marker-done').scrollIntoViewIfNeeded(); await t.f().click('.nt-marker-done'); assert.equal((await look(t)).symbol, 'car'); await t.context.close();
  });
  await check('NAV-02C.1: doczytywanie kafli działa tylko w nawigacji; brak pliku nav-tiles.js nie blokuje nawigacji', async () => {
    const own = (t) => t.f().evaluate(() => { const i = window.NTPlannerNavState().tiles; return i && i.active; }); let t = await begin(); assert.equal(await own(t), true); await plus(t, 2); await drive(t, 4, HDG); assert.ok((await t.st()).tiles.updates > 0); await t.f().click('#nt-nav-end'); await sleep(300); assert.equal((await t.st()).tiles, null); await t.start(); await t.go(3); assert.equal(await own(t), true, 'druga sesja'); await t.context.close();
    t = await setup({ init: () => Object.defineProperty(window, 'NordicNavTiles', { get: () => undefined, set() {} }) }); await t.start(); await t.go(4); await centered(t, 'bez modułu'); assert.equal((await t.st()).tiles, null); await accept(t); await t.context.close();
  });
  await check('brak pliku nav-marker.js: planer i trasa nadal się otwierają', async () => {
    const { context, page } = await h.newApp({ viewport: { width: 390, height: 844 } }); await context.route('**/nav-marker.js*', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' })); await h.signIn(page, A); await h.openPanel(page); await page.locator('#nt-library-layer .lp__more').first().click(); const end = Date.now() + 15000; let s = null; while (Date.now() < end) { s = await h.plannerState(page); if (s && s.routeId && s.preview) break; await sleep(100); } assert.ok(s && s.preview, JSON.stringify(s)); await context.close();
  });
  if (!ONLY) { assert.deepEqual(h.errors, [], 'błędy JS'); }
  console.log('NAV-02C: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · błędy JS: ' + JSON.stringify(h.errors) + ' · obce hosty: ' + JSON.stringify([...new Set(h.foreign || [])]));
  await browser.close(); process.exit(passed === total ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
