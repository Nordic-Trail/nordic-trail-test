'use strict';
// NAV-02B.1.1: podążanie po gestach, zoomie, „Wróć do pozycji” i kompasie w PRAWDZIWYM index.html + planner.html (Chromium). GPS, konto i kafle podstawione.
// node scripts/nav02b11_chromium_check.cjs   (LEAFLET_DIR, CHROME_PATH, SHOTS_DIR, ONLY — jak pozostałe kontrole; wymaga pngjs)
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
  // Warunek zaliczenia: dalsza jazda, dwa zakręty i kompas w obie strony bez ponownego uruchamiania nawigacji.
  const accept = async (t) => { await drive(t, 3, HDG); await drive(t, 4, 150); await bearing(t, 150, 'zakręt 1'); await t.tap(); await drive(t, 3, 150); await bearing(t, 0, 'północ'); await t.tap(); await drive(t, 5, 230); await bearing(t, 230, 'zakręt 2'); };
  const back = async (t) => { assert.equal((await t.st()).recenter, true, '„Wróć do pozycji” widoczne'); await t.f().click('#nt-nav-recenter'); await sleep(500); await centered(t, 'po „Wróć”'); };
  const begin = async (o) => { const t = await setup(o); await t.start(); await t.go(4); await centered(t, 'start'); return t; };
  const pin = (t) => t.f().evaluate(() => { const r = document.querySelector('.leaflet-marker-pane .number').getBoundingClientRect(), f = window.frameElement.getBoundingClientRect(); return [r.left + r.width / 2 + f.left, r.top + r.height / 2 + f.top]; });
  const mark = (t, p) => t.f().evaluate(([x, y]) => { const f = window.frameElement.getBoundingClientRect(); window.__tg = document.elementFromPoint(x - f.left, y - f.top); return !!window.__tg.closest('.leaflet-marker-icon'); }, p);
  const conn = (t) => t.f().evaluate(() => window.__tg.isConnected);
  const cut = (t) => t.f().evaluate(() => window.__tg.closest('.leaflet-marker-icon').remove()); // wymuszone usunięcie elementu spod palca
  const onPin = async (t) => { t.m += 14; t.gps = at(t.m); await t.emit({ ...t.gps, h: HDG, v: 14 }); await sleep(300); const p = await pin(t); assert.ok(await mark(t, p), 'palec na znaczniku'); return p; };
  const move = async (t, fn, n = 12) => { for (let i = 1; i <= n; i++) { await t.touch('touchMove', fn(i / n)); await sleep(20); } };

  await check('znacznik pod palcem podczas jazdy: nie znika do podniesienia palca; dotknięcie nie zatrzymuje podążania', async () => {
    const t = await begin(); const p = await onPin(t); await t.touch('touchStart', [p]); await sleep(400); assert.equal(await conn(t), true, 'znacznik pozostaje'); assert.equal((await t.st()).touches, 1);
    await t.touch('touchEnd', []); await sleep(500); await centered(t, 'po dotknięciu'); await accept(t); await t.context.close();
  });
  await check('przesunięcie zaczęte na znaczniku: mapa pod palcem, „Wróć”, jazda i zakręty', async () => {
    const t = await begin(); const p = await onPin(t); await t.touch('touchStart', [p]); await move(t, (k) => [[p[0] + 80 * k, p[1] - 60 * k]]); await sleep(150); await t.touch('touchEnd', []); await sleep(400); assert.ok(await off(t) > 60, 'mapa przesunięta'); await back(t); await accept(t); await t.context.close();
  });
  for (const end of ['touchEnd', 'touchCancel']) await check('znacznik usunięty w trakcie dotyku, zakończenie ' + end + ': brak blokady', async () => {
    const t = await begin(); const p = await onPin(t); await t.touch('touchStart', [p]); await sleep(60); await cut(t); assert.equal(await conn(t), false); await sleep(100); await t.touch(end, []); await sleep(500); await centered(t, 'po ' + end);
    await t.drag(60, -60); await back(t); await accept(t); await t.context.close();
  });
  await check('dwa palce, jeden na usuniętym znaczniku i podniesiony wcześniej: drugi nadal wstrzymuje kamerę, potem podążanie wraca', async () => {
    const t = await begin(); const p = await onPin(t), q = [p[0], p[1] - 220]; await t.touch('touchStart', [p, q]); await sleep(60); await cut(t); assert.equal((await t.st()).touches, 2);
    await t.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: q[0], y: q[1], id: 1 }] }); await sleep(150); assert.equal((await t.st()).touches, 1, 'jeden palec został');
    const d0 = await off(t); t.m += 14; t.gps = at(t.m); await t.emit({ ...t.gps, h: HDG, v: 14 }); await sleep(900); assert.ok(await off(t) > d0 + 4, 'kamera stoi, dopóki palec leży'); await t.touch('touchEnd', []); await sleep(600); await centered(t, 'po drugim palcu'); await accept(t); await t.context.close();
  });
  await check('dwa palce na TYM SAMYM usuniętym znaczniku, podnoszone kolejno', async () => {
    const t = await begin(); const p = await onPin(t), a = [p[0] - 5, p[1]], b = [p[0] + 5, p[1]]; await t.touch('touchStart', [a, b]); await sleep(60); await cut(t); assert.equal((await t.st()).touches, 2);
    await t.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: b[0], y: b[1], id: 1 }] }); await sleep(120); assert.equal((await t.st()).touches, 1); await t.touch('touchEnd', []); await sleep(600); assert.equal((await t.st()).touches, 0);
    if ((await t.st()).recenter) await back(t); await accept(t); await t.context.close();
  });
  await check('zoom palcami: jeden palec na znaczniku usuniętym w trakcie; „Wróć”; następny zoom palcami działa', async () => {
    const t = await begin(); const p = await onPin(t), q = [p[0], p[1] - 220]; const z = (await t.st()).zoom; await t.touch('touchStart', [p, q]); await move(t, (k) => [p, [q[0], q[1] + 60 * k]]); await cut(t); await move(t, (k) => [p, [q[0], q[1] + 60 + 60 * k]]); await t.touch('touchEnd', []); await sleep(700);
    let s = await t.st(); assert.ok(s.zoom < z, 'oddalono'); await back(t); const z1 = (await t.st()).zoom; const c = [190, 330]; await t.touch('touchStart', [[c[0] - 90, c[1]], [c[0] + 90, c[1]]]); await move(t, (k) => [[c[0] - 90 + 50 * k, c[1]], [c[0] + 90 - 50 * k, c[1]]]); await t.touch('touchEnd', []); await sleep(700); s = await t.st(); assert.ok(s.zoom < z1, 'drugi zoom'); await back(t); await accept(t); await t.context.close();
  });
  await check('anulowanie gestu: przesunięcie i zoom palcami przerwane przez system', async () => {
    const t = await begin(); await t.touch('touchStart', [[180, 330]]); await move(t, (k) => [[180 + 80 * k, 330]]); await t.touch('touchCancel', []); await sleep(500); await back(t); await drive(t, 2, HDG);
    await t.touch('touchStart', [[100, 330], [280, 330]]); await move(t, (k) => [[100 + 50 * k, 330], [280 - 50 * k, 330]]); await t.touch('touchCancel', []); await sleep(700); await back(t); await accept(t); await t.context.close();
  });
  for (const how of ['kompas', '„Wróć”']) await check('zaległa blokada (koniec dotyku nie dotarł do strony): ' + how + ' ją usuwa, kompas obraca mapę', async () => {
    const t = await begin(); await t.f().evaluate(() => { window.__lose = true; });
    if (how === 'kompas') { await t.touch('touchStart', [[180, 330]]); await sleep(60); await t.touch('touchEnd', []); } else { await t.touch('touchStart', [[180, 330]]); await move(t, (k) => [[180 + 80 * k, 330]]); await t.touch('touchEnd', []); }
    await t.f().evaluate(() => { window.__lose = false; }); await sleep(200); assert.equal((await t.st()).touches, 1, 'blokada wywołana'); await drive(t, 2, HDG, false); assert.ok(await off(t) > 10, 'bez podążania');
    if (how === 'kompas') { await t.tap(); await drive(t, 3, HDG); await bearing(t, 0, 'północ po blokadzie'); await t.tap(); await drive(t, 3, HDG); await bearing(t, HDG, 'kierunek po blokadzie'); } else await t.f().evaluate(() => document.getElementById('nt-nav-recenter').click());
    await sleep(500); await centered(t, 'po odblokowaniu'); await accept(t); await t.context.close();
  });
  await check('zaległy zoom palcami (koniec gestu nie dotarł do strony): „Wróć” kończy go i przywraca podążanie', async () => {
    const t = await begin(); await t.drag(60, 40); await t.f().evaluate(() => { window.__lose = true; }); await t.touch('touchStart', [[100, 330], [280, 330]]); await move(t, (k) => [[100 + 50 * k, 330], [280 - 50 * k, 330]]); await t.touch('touchEnd', []); await t.f().evaluate(() => { window.__lose = false; }); await sleep(300);
    let s = await t.st(); assert.deepEqual([s.touches, s.zoomHeld], [2, true]); await t.f().evaluate(() => document.getElementById('nt-nav-recenter').click()); await sleep(900); s = await t.st(); assert.equal(s.zoom % 1, 0, 'pełny poziom zoomu'); await centered(t, 'po „Wróć”'); await accept(t); await t.context.close();
  });
  await check('trwający dotyk: „Wróć” i kompas nie uznają go za zakończony; podążanie wraca po podniesieniu palca', async () => {
    const t = await begin(); await t.drag(70, -60); await t.touch('touchStart', [[120, 330]]); await sleep(100); await t.f().evaluate(() => document.getElementById('nt-nav-recenter').click()); await t.page.evaluate(() => document.getElementById('nt-compass-btn').click()); await sleep(300);
    let s = await t.st(); assert.deepEqual([s.touches, s.recenter], [1, false], 'palec nadal na mapie'); const b = s.turn.bearing, d0 = await off(t); assert.ok(d0 > 40, 'mapa nie wyrwana spod palca ' + d0); await drive(t, 2, HDG, false); s = await t.st(); assert.equal(s.touches, 1); assert.equal(s.turn.bearing, b, 'bez obrotu pod palcem');
    await t.touch('touchEnd', []); await sleep(600); await centered(t, 'po podniesieniu'); await drive(t, 3, HDG); await bearing(t, 0, 'północ'); await t.tap(); await accept(t); await t.context.close();
  });
  await check('trwający zoom palcami: „Wróć” w trakcie nie przerywa gestu, a jego koniec nie wyłącza podążania', async () => {
    const t = await begin(); await t.drag(70, -60); await t.touch('touchStart', [[100, 330], [280, 330]]); await move(t, (k) => [[100 + 30 * k, 330], [280 - 30 * k, 330]]); await t.f().evaluate(() => document.getElementById('nt-nav-recenter').click()); await sleep(100); let s = await t.st(); assert.deepEqual([s.touches, s.zoomHeld, s.recenter], [2, true, false]);
    await move(t, (k) => [[130 + 25 * k, 330], [250 - 25 * k, 330]]); await t.touch('touchEnd', []); await sleep(900); await centered(t, 'po geście'); await accept(t); await t.context.close();
  });
  for (const ms of [0, 40, 120, 220]) await check('„Wróć” ' + ms + ' ms po „−” (animacja zoomu): podążanie nie zostaje ponownie wyłączone', async () => {
    const t = await begin(); await t.drag(80, -90); const z = (await t.st()).zoom; await t.f().evaluate((ms) => new Promise((r) => { document.querySelector('.leaflet-control-zoom-out').click(); const go = () => { document.getElementById('nt-nav-recenter').click(); r(); }; if (ms) setTimeout(go, ms); else go(); }), ms); await sleep(900);
    assert.equal((await t.st()).zoom, z - 1, 'zoom dokończony'); await centered(t, 'po animacji'); await accept(t); await t.context.close();
  });
  await check('„Wróć” w trakcie animacji po zoomie palcami: podążanie nie zostaje ponownie wyłączone', async () => {
    const t = await begin(); await t.drag(60, 50); await t.touch('touchStart', [[100, 330], [280, 330]]); await move(t, (k) => [[100 + 50 * k, 330], [280 - 50 * k, 330]]); await t.touch('touchEnd', []); await sleep(30); await t.f().evaluate(() => document.getElementById('nt-nav-recenter').click()); await sleep(900); await centered(t, 'po animacji'); await accept(t); await t.context.close();
  });
  for (const pref of ['heading', 'north']) await check('+ i − przy włączonym podążaniu (' + pref + '): podążanie i orientacja bez zmian, także na zakręcie', async () => {
    const t = await begin({ pref: '{"drive":"' + pref + '"}' }); const z = (await t.st()).zoom; for (const [b, dz] of [['out', -1], ['out', -2], ['in', -1], ['in', 0]]) { await t.f().click('.leaflet-control-zoom-' + b); await drive(t, 1, HDG); const s = await t.st(); assert.deepEqual([s.zoom, s.turn.choice], [z + dz, pref]); }
    await t.f().click('.leaflet-control-zoom-out'); await drive(t, 4, 150); await bearing(t, pref === 'north' ? 0 : 150, 'zakręt'); await t.context.close();
  });
  await check('+ i − przy wyłączonym podążaniu: nie włączają go i nie zmieniają orientacji; „Wróć” przywraca', async () => {
    const t = await begin(); await t.drag(80, -90); const b0 = (await t.st()).turn.bearing; for (const b of ['out', 'out', 'in']) { await t.f().click('.leaflet-control-zoom-' + b); await sleep(600); assert.equal((await t.st()).recenter, true, b); }
    await drive(t, 3, 150, false); const s = await t.st(); assert.deepEqual([s.recenter, s.turn.bearing, s.turn.choice], [true, b0, 'heading']); assert.ok(await off(t) > 30); await back(t); await accept(t); await t.context.close();
  });
  await check('zoom palcami bezpośrednio po „−”: nadal wyłącza podążanie (nie jest brany za przycisk)', async () => {
    const t = await begin(); await t.f().click('.leaflet-control-zoom-out'); await sleep(500); await t.touch('touchStart', [[100, 330], [280, 330]]); await move(t, (k) => [[100 + 50 * k, 330], [280 - 50 * k, 330]]); await t.touch('touchEnd', []); await sleep(700); await back(t); await accept(t); await t.context.close();
  });
  await check('zakończenie nawigacji z palcem na znaczniku: znaczniki narysowane, brak dotyków, druga sesja podąża', async () => {
    const t = await begin(); const p = await onPin(t); await t.touch('touchStart', [p]); await sleep(300); await t.f().evaluate(() => document.getElementById('nt-nav-end').click()); await sleep(300); await t.touch('touchEnd', []); await sleep(300);
    const s = await t.st(); assert.deepEqual([s.touches, s.zoomHeld, s.bound, s.mode], [0, false, false, false]); assert.ok(await t.f().evaluate(() => document.querySelectorAll('.leaflet-marker-pane .number').length) >= 1); await t.start(); await t.go(4); await centered(t, 'druga sesja'); await accept(t); await t.context.close();
  });
  if (!ONLY) { assert.deepEqual(h.errors, [], 'błędy JS'); }
  console.log('NAV-02B.1.1: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · błędy JS: ' + JSON.stringify(h.errors) + ' · obce hosty: ' + JSON.stringify([...new Set(h.foreign || [])]));
  await browser.close(); process.exit(passed === total ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
