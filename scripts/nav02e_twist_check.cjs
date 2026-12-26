'use strict';
// NAV-02E: obrót mapy dwoma palcami w nawigacji (samochód i pieszo) w PRAWDZIWYM index.html + planner.html (Chromium). Dotyk przez CDP; GPS, konto i kafle podstawione.
// node scripts/nav02e_twist_check.cjs   (LEAFLET_DIR, CHROME_PATH, SHOTS_DIR, ONLY — jak pozostałe kontrole; wymaga pngjs)
// Geometria: oczekiwane położenie na ekranie liczone z numeru kafla (z/x/y) i kąta, niezależnie od funkcji Leaflet i aplikacji.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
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
  // Jazda po rzeczywistym kursie; co sekundę: pojazd w środku mapy, bez „Wróć do pozycji”, bez blokad.
  const drive = async (t, n, hd, follow = true) => { for (let i = 0; i < n; i++) { const k = Math.cos(t.gps.lat * Math.PI / 180), a = hd * Math.PI / 180; t.gps = { lat: t.gps.lat + 14 * Math.cos(a) / MPD, lon: t.gps.lon + 14 * Math.sin(a) / (MPD * k) }; await t.emit({ ...t.gps, h: hd, v: 14 }); await sleep(1000); if (follow) await centered(t, 'jazda ' + hd.toFixed(0) + '° s' + (i + 1)); } };
  const off = async (t) => Math.hypot(...(await t.geo()).center);
  const centered = async (t, w) => { const d = await off(t), s = await t.st(); assert.ok(d <= 3, w + ': pojazd ' + d.toFixed(1) + ' px od środka ' + JSON.stringify(s)); assert.deepEqual([s.recenter, s.touches, s.zoomHeld], [false, 0, false], w); };
  const bearing = async (t, b, w) => { const x = (await t.st()).turn.bearing; assert.ok(Math.abs(diff(x, b)) < 6, w + ': kąt mapy ' + x + ', oczekiwany ' + b); assert.ok(Math.abs(diff((await t.compass()).deg, -x)) < 1, w + ': igła'); };

  // Miejsce na świecie (0–1) pod punktem ekranu, z położenia i skali jednego kafla — niezależnie od funkcji Leaflet i aplikacji.
  const world = (t, p) => t.f().evaluate(([px, py]) => {
    const F = window.frameElement.getBoundingClientRect(), x = px - F.left, y = py - F.top, m = /rotate\(([-\d.]+)deg/.exec(document.querySelector('.nt-map-rotor').style.transform), a = m ? +m[1] * Math.PI / 180 : 0, c = Math.cos(a), s = Math.sin(a);
    let best = null; for (const i of document.querySelectorAll('#map img.leaflet-tile-loaded')) { const b = i.getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2, d = Math.hypot(cx - x, cy - y); if (!best || d < best.d) best = { i, cx, cy, d, side: b.width / (Math.abs(c) + Math.abs(s)) }; }
    const [z, X, Y] = best.i.src.match(/(\d+)\/(\d+)\/(\d+)\.png/).slice(1).map(Number), dx = x - best.cx, dy = y - best.cy, n = 2 ** z;
    return { x: (X + .5 + (dx * c + dy * s) / best.side) / n, y: (Y + .5 + (-dx * s + dy * c) / best.side) / n, px: best.side * n };
  }, p);
  const pair = ([x, y], deg, r) => { const a = deg * Math.PI / 180; return [[x - r * Math.cos(a), y - r * Math.sin(a)], [x + r * Math.cos(a), y + r * Math.sin(a)]]; };
  // Gest: obrót palców (° zgodnie z zegarem), rozsunięcie r0→r1, przesunięcie środka. Po każdym kroku miejsce pod środkiem palców ma zostać pod nim.
  const twist = async (t, deg, { c = [195, 400], r0 = 80, r1 = 80, dx = 0, dy = 0, n = 24, hold = null, end = true } = {}) => {
    await t.touch('touchStart', pair(c, 0, r0).slice(0, 1)); await t.touch('touchStart', pair(c, 0, r0)); await sleep(40); const w0 = await world(t, c); let slip = 0;
    for (let i = 1; i <= n; i++) { const k = i / n, m = [c[0] + dx * k, c[1] + dy * k]; await t.touch('touchMove', pair(m, deg * k, r0 + (r1 - r0) * k)); await sleep(40); if (i % 4 === 0) { const w = await world(t, m); slip = Math.max(slip, Math.hypot(w.x - w0.x, w.y - w0.y) * w.px); } }
    const mid = (await t.st()).turn.bearing; if (hold) await hold(); if (end) { await t.touch('touchEnd', []); await sleep(700); } return { slip, mid };
  };
  const begin = async (o) => { const t = await setup(o); await t.start(); const walk = o && o.modes && o.modes[0] === 'walk'; await t.go(walk ? 6 : 4, walk ? { v: 1.6 } : {}); await centered(t, 'start'); return t; };
  const aligned = async (t, w) => { const g = await t.geo(); for (const k of ['tiles', 'pins', 'line', 'pos', 'acc']) if (typeof g[k] === 'number') assert.ok(g[k] < 3, w + ' ' + k + ' ' + JSON.stringify(g)); };
  const back = async (t) => { assert.equal((await t.st()).recenter, true, '„Wróć do pozycji” widoczne'); await t.f().click('#nt-nav-recenter'); await sleep(1800); };
  const label = (t) => t.page.evaluate(() => document.getElementById('nt-compass-btn').getAttribute('aria-label'));

  for (const [name, modes, v, home] of [['samochód', ['drive'], 14, HDG], ['pieszo', ['walk'], 1.6, 0]]) {
    const more = (t, n, hd) => t.go(n, { v, h: hd });
    await check(name + ': obrót 60° z progiem 10° → mapa o 50°, miejsce pod palcami stoi, kompas i warstwy zgodne', async () => {
      const t = await begin({ modes }), b0 = (await t.st()).turn.bearing, r = await twist(t, 60); const s = await t.st();
      assert.ok(Math.abs(diff(r.mid, b0 - 50)) < 1, 'kąt ' + r.mid + ' z ' + b0); assert.ok(r.slip < 3, 'poślizg ' + r.slip); assert.ok(Math.abs(diff(s.turn.bearing, b0 - 50)) < 1); assert.equal(s.turn.manual, true); assert.equal(s.recenter, true); assert.equal(s.touches, 0); assert.equal(s.zoom, 17);
      assert.ok(Math.abs(diff((await t.compass()).deg, -s.turn.bearing)) < 1, 'igła'); assert.match(await label(t), /obrócona ręcznie.*Północ/); await sleep(500); await aligned(t, 'po obrocie'); assert.ok((await t.st()).turn.wide); await t.shot(name + '-obrot');
      await more(t, 6, 200); assert.ok(Math.abs(diff((await t.st()).turn.bearing, b0 - 50)) < 1, 'GPS nie zmienia kąta');
      await back(t); const e = await t.st(); assert.equal(e.recenter, false); assert.equal(e.turn.manual, false); await more(t, 5, HDG); await centered(t, 'po „Wróć”'); await bearing(t, home, 'orientacja po „Wróć”'); await t.context.close();
    });
    await check(name + ': obrót + rozsunięcie + przesunięcie naraz; miejsce pod palcami stoi', async () => {
      const t = await begin({ modes }), b0 = (await t.st()).turn.bearing, r = await twist(t, -70, { c: [150, 330], r0: 50, r1: 100, dx: 60, dy: 90 }), s = await t.st();
      assert.ok(r.slip < 3, 'poślizg ' + r.slip); assert.equal(s.zoom, 18); assert.ok(diff(s.turn.bearing, b0) >= 49 && diff(s.turn.bearing, b0) <= 61, 'kąt ' + diff(s.turn.bearing, b0)); await sleep(600); await aligned(t, 'po geście');
      const b1 = s.turn.bearing; await t.drag(60, -40); assert.ok(Math.abs(diff((await t.st()).turn.bearing, b1)) < .01); await twist(t, 40); assert.ok(Math.abs(diff((await t.st()).turn.bearing, b1 - 30)) < 1, 'drugi obrót od bieżącego kąta'); await t.context.close();
    });
    await check(name + ': kompas ustawia północ, kolejne dotknięcie kierunek; zapis dopiero przy wyborze', async () => {
      const t = await begin({ modes }); await twist(t, 60); const saved = () => t.page.evaluate((k) => localStorage.getItem(k), KEY); await t.tap(); await sleep(3000); let s = await t.st(); assert.equal(s.turn.bearing, 0); assert.equal(s.turn.manual, true); assert.equal(s.recenter, true); assert.equal(await saved(), null); assert.match(await label(t), /Północ u góry\. Zmień/);
      await more(t, 3, 200); assert.equal((await t.st()).turn.bearing, 0); await t.tap(); await more(t, 6, HDG); s = await t.st(); assert.equal(s.turn.choice, 'heading'); await bearing(t, HDG, 'kierunek'); await centered(t, 'kierunek'); await t.context.close();
    });
  }
  await check('zwykłe rozsuwanie z lekkim skrętem nie obraca mapy', async () => { const t = await begin(), b = (await t.st()).turn.bearing; const r = await twist(t, 15, { r0: 45, r1: 120 }); assert.equal((await t.st()).turn.manual, false); assert.ok(Math.abs(diff(r.mid, b)) < 1); await t.context.close(); });
  await check('postój: obrót, „Wróć” — kierunek sprzed gestu bez ruszania', async () => { const t = await begin(); await t.go(3, { v: 0 }); const b = (await t.st()).turn.bearing; await twist(t, 90); await back(t); await sleep(1500); await bearing(t, b, 'postój'); await t.context.close(); });
  await check('„Wróć” z palcami na mapie: dalszy ruch tych palców nie obraca; następny gest działa', async () => {
    const t = await begin(); await twist(t, 60, { end: false, hold: async () => { await t.f().evaluate(() => document.getElementById('nt-nav-recenter').click()); await sleep(100); await t.touch('touchMove', pair([195, 400], 100, 80)); await sleep(100); } }); assert.equal((await t.st()).turn.manual, false); await t.touch('touchEnd', []); await sleep(800); await t.go(4); await bearing(t, HDG, 'po puszczeniu'); await centered(t, 'po puszczeniu');
    await twist(t, 50); assert.equal((await t.st()).turn.manual, true); await t.context.close();
  });
  await check('trzeci palec kończy obrót bez skoku', async () => {
    const t = await begin(); await twist(t, 50, { end: false }); const b = (await t.st()).turn.bearing, p = pair([195, 400], 50, 80); await t.touch('touchStart', [...p, [300, 600]]); await t.touch('touchMove', [...pair([195, 400], 90, 80), [300, 600]]); await sleep(100); assert.ok(Math.abs(diff((await t.st()).turn.bearing, b)) < .01);
    await t.touch('touchEnd', []); await sleep(700); const s = await t.st(); assert.equal(s.touches, 0); assert.ok(Math.abs(diff(s.turn.bearing, b)) < .01); await t.context.close();
  });
  for (const [name, modes, v] of [['samochód', ['drive'], 14], ['pieszo', ['walk'], 1.6]]) {
    await check(name + ': przerwanie gestu przez system (touchcancel) — kąt zostaje, brak blokad, następny gest i „Wróć” działają', async () => {
      const t = await begin({ modes }), b0 = (await t.st()).turn.bearing; await twist(t, 60, { end: false }); await t.touch('touchCancel', []); await sleep(800); let s = await t.st();
      assert.deepEqual([s.touches, s.zoomHeld, s.turn.manual, s.recenter], [0, false, true, true]); assert.ok(Math.abs(diff(s.turn.bearing, b0 - 50)) < 1, 'kąt ' + s.turn.bearing);
      await t.go(3, { v, h: 200 }); assert.ok(Math.abs(diff((await t.st()).turn.bearing, b0 - 50)) < 1); await twist(t, 40); assert.ok(Math.abs(diff((await t.st()).turn.bearing, b0 - 80)) < 1, 'następny gest');
      await back(t); await t.go(5, { v }); await centered(t, 'po „Wróć”'); await bearing(t, modes[0] === 'walk' ? 0 : HDG, 'po „Wróć”'); await t.context.close();
    });
    await check(name + ': puszczenie jednego palca — kąt zostaje, drugi palec nie obraca; ponowne dołożenie palca bez skoku', async () => {
      const t = await begin({ modes }); await twist(t, 50, { end: false }); const b = (await t.st()).turn.bearing, p = pair([195, 400], 50, 80); const raw = (type, l) => t.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: l.map(([id, x, y]) => ({ id, x, y })) });
      const count = () => t.f().evaluate(() => window.NTPlannerNavState().touches); assert.equal(await count(), 2); await raw('touchEnd', [[0, ...p[0]]]); await sleep(500); assert.equal(await count(), 1, 'na mapie został jeden palec');
      for (let i = 1; i <= 6; i++) { await raw('touchMove', [[1, p[1][0] - 8 * i, p[1][1] - 6 * i]]); await sleep(25); } assert.equal(await count(), 1); assert.ok(Math.abs(diff((await t.st()).turn.bearing, b)) < .01, 'jeden palec');
      const q = [p[1][0] - 48, p[1][1] - 36]; await raw('touchStart', [[1, ...q], [0, q[0] - 100, q[1] - 60]]); await sleep(60); assert.equal(await count(), 2); assert.ok(Math.abs(diff((await t.st()).turn.bearing, b)) < .01, 'dołożenie palca');
      await t.touch('touchEnd', []); await sleep(800);
      const s = await t.st(); assert.deepEqual([s.touches, s.zoomHeld], [0, false]); await back(t); await t.go(5, { v }); await centered(t, 'po „Wróć”'); await t.context.close();
    });
    await check(name + ': postój — sam obrót włącza widok ręczny; próg bez skoku; zoom bez zmian', async () => {
      const t = await begin({ modes }); await t.go(3, { v: 0 }); const b0 = (await t.st()).turn.bearing, c = [195, 400]; await t.touch('touchStart', pair(c, 0, 80)); let prev = b0, step = 0, started = null;
      for (let d = 1; d <= 30; d++) { await t.touch('touchMove', pair(c, d, 80)); await sleep(35); const x = (await t.st()).turn.bearing, k = Math.abs(diff(x, prev)); if (k > .01 && started === null) started = d; step = Math.max(step, k); prev = x; }
      await t.touch('touchEnd', []); await sleep(700); const s = await t.st(); assert.ok(started >= 10 && started <= 12, 'start przy ' + started + '°'); assert.ok(step <= 1.5, 'największy krok ' + step + '° na 1° palców'); assert.ok(Math.abs(diff(s.turn.bearing, b0 - 20)) < 1); assert.deepEqual([s.turn.manual, s.recenter, s.zoom], [true, true, 17]);
      await t.go(3, { v: 0 }); await t.go(5, { v, h: 200 }); assert.ok(Math.abs(diff((await t.st()).turn.bearing, b0 - 20)) < 1, 'po ruszeniu'); await t.context.close();
    });
    await check(name + ': zwykły zoom płynny; zoom z obrotem bez skoku skali i miejsca pod palcami przy progu', async () => {
      const t = await begin({ modes }), c = [195, 400];
      for (const deg of [0, 45]) {
        await t.touch('touchStart', pair(c, 0, 50)); await sleep(40); const w0 = await world(t, c); let worst = 0, slip = 0, big = 0, pb = (await t.st()).turn.bearing;
        for (let i = 1; i <= 30; i++) { const r = 50 + 50 * i / 30; await t.touch('touchMove', pair(c, deg * i / 30, r)); await sleep(45); const w = await world(t, c); worst = Math.max(worst, Math.abs(Math.log2(w.px / w0.px) - Math.log2(r / 50))); slip = Math.max(slip, Math.hypot(w.x - w0.x, w.y - w0.y) * w.px); const x = (await t.st()).turn.bearing; big = Math.max(big, Math.abs(diff(x, pb))); pb = x; }
        await t.touch('touchEnd', []); await sleep(800); console.log('  ' + JSON.stringify({ tryb: name, obrót: deg, odchyłka_zoomu: +worst.toFixed(3), poślizg_px: +slip.toFixed(2), krok_kąta: +big.toFixed(2) }));
        assert.ok(worst < .03, 'zoom ' + worst); assert.ok(slip < 3, 'poślizg ' + slip); assert.ok(deg ? big <= 2.2 && big > 1 : big < .01, 'krok kąta ' + big); assert.equal((await t.st()).turn.manual, deg > 0);
        if (!deg) { await back(t); await t.go(1, { v }); }
      }
      await t.context.close();
    });
  }
  await check('koniec nawigacji w trakcie obrotu: zwykła mapa z północą u góry, druga sesja od nowa', async () => {
    const t = await begin(); await twist(t, 60, { end: false }); await t.f().evaluate(() => document.getElementById('nt-nav-end').click()); await sleep(200); await t.touch('touchMove', pair([195, 400], 90, 80)); await t.touch('touchEnd', []); await sleep(500); const c = await t.clean(); assert.equal(c.rotor, false); assert.equal(c.direct, true); assert.equal((await t.st()).bound, false);
    await t.start(); await t.go(4); assert.equal((await t.st()).turn.manual, false); await bearing(t, HDG, 'druga sesja'); await t.context.close();
  });
  await check('poza nawigacją gest nie obraca mapy planera', async () => { const t = await setup(); for (const k of ['touchStart', 'touchMove']) await t.touch(k, pair([195, 300], k === 'touchStart' ? 0 : 60, 80)); await sleep(100); assert.equal(await t.f().evaluate(() => !!document.querySelector('.nt-map-rotor')), false); await t.touch('touchEnd', []); await t.context.close(); });
  if (!ONLY) assert.deepEqual(h.errors, [], 'błędy JS');
  console.log('NAV-02E: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · błędy JS: ' + JSON.stringify(h.errors));
  await browser.close(); process.exit(passed === total ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
