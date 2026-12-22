#!/usr/bin/env node
// NAV-02A.2: audyt gestów podczas aktywnej nawigacji (przybliżanie dwoma palcami, przeciąganie, podwójne stuknięcie), niezmienność
// zapisanej trasy oraz przekazanie widoku przy zamknięciu planera (I-1). Prefiks środowiska (GPS, liczniki, próbnik) jak w nav02a_chromium_check.cjs.
// D-2: gest przy limicie zoomu nawigacji bez rzeczywistej zmiany widoku nie wyłącza centrowania.
// Pomiary w ramce planera wyłącznie z DOM (pozycja znacznika na ekranie, przesunięcie warstwy mapy, obrót strzałki) — bez odczytu współrzędnych z aplikacji.
// Przeliczenie pikseli na metry: zoom 16, szerokość 59,2° (Web Mercator). Raport bez rzeczywistych pozycji (trasy testowe fikcyjne).
// Zmienne: CHROME_PATH, LEAFLET_DIR, SHOTS_DIR (zrzuty), VIDEO_DIR (nagranie), METRICS_OUT (JSON metryk), ONLY (filtr), COMPARE=1 (tylko pomiar płynności — także dla bazy b588ae0).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
let PNG = null; try { PNG = require('pngjs').PNG; } catch (_) {}

const SHOTS = process.env.SHOTS_DIR || '', VIDEO = process.env.VIDEO_DIR || '', ONLY = process.env.ONLY || '', COMPARE = process.env.COMPARE === '1';
const METRICS = {};
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, total = 0;
async function check(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  total++;
  try { await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 300000))]); passed++; console.log('PASS: ' + name); }
  catch (e) { console.log('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; }
}

// ---------- GPS i Wake Lock podstawione w ramce planera; liczniki nasłuchów (pointer/visibility) ----------
const FAKE_DEVICE = () => {
  if (!/planner\.html/.test(location.pathname)) return;
  const watchers = new Map(); let id = 0, last = 0;
  const G = window.__geo = { watchers };
  Object.defineProperty(Navigator.prototype, 'geolocation', { configurable: true, get() { return {
    watchPosition(ok, err) { const i = ++id; watchers.set(i, { ok, err }); return i; }, clearWatch(i) { watchers.delete(i); }, getCurrentPosition(ok, err) { err({ code: 1 }); } }; } });
  Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get() { return { request() { return Promise.resolve({ release() { return Promise.resolve(); }, addEventListener() {} }); } }; } });
  window.__emit = (lat, lon, acc, age, heading, speed) => {
    const ts = Math.max(Date.now() - (age || 0), last + 1); last = ts;
    const coords = { latitude: lat, longitude: lon, accuracy: acc };
    coords.heading = heading == null ? null : heading; coords.speed = speed == null ? null : speed;
    for (const w of [...watchers.values()]) w.ok({ coords, timestamp: ts });
  };
  // Przejazd w stronie (bez opóźnień Playwright): kroki {dt, lat, lon, acc, age, heading, speed, at}; zapis czasu emisji.
  window.__em = [];
  window.__drive = (steps) => new Promise((res) => {
    let i = 0;
    const next = () => { if (i >= steps.length || window.__driveStop) { res(i); return; } const s = steps[i]; setTimeout(() => {
      if (window.__driveStop) { res(i); return; }
      window.__emit(s.lat, s.lon, s.acc, s.age, s.heading, s.speed); window.__em.push({ t: performance.now(), i, at: s.at }); i++; next(); }, s.dt); };
    next();
  });
  // Liczniki nasłuchów (sprzątanie po zakończeniu): okno i dokument, typy pointerup/pointercancel/visibilitychange.
  const cnt = window.__lst = { pointerup: 0, pointercancel: 0, visibilitychange: 0, pointerdown: 0 };
  for (const T of [Window.prototype, Document.prototype, HTMLElement.prototype]) {
    const add = T.addEventListener, rem = T.removeEventListener;
    T.addEventListener = function (t, f, o) { if (t in cnt && f && !(f.__c)) { f.__c = 1; cnt[t]++; } return add.call(this, t, f, o); };
    T.removeEventListener = function (t, f, o) { if (t in cnt && f && f.__c) { f.__c = 0; cnt[t]--; } return rem.call(this, t, f, o); };
  }
  const ra = window.requestAnimationFrame, ca = window.cancelAnimationFrame, pend = window.__raf = new Set();
  window.__rafCalls = 0;
  window.requestAnimationFrame = function (cb) { window.__rafCalls++; const id = ra.call(window, (t) => { pend.delete(id); cb(t); }); pend.add(id); return id; };
  window.cancelAnimationFrame = function (id) { pend.delete(id); return ca.call(window, id); };
};

// Próbnik klatek (DOM): środek znacznika na ekranie, położenie warstwy mapy (_leaflet_pos), obrót strzałki, stan.
const SAMPLER = () => {
  if (window.__smp) return;
  const S = window.__smp = { on: true, data: [] };
  const pane = document.querySelector('.leaflet-map-pane'), mapEl = document.getElementById('map');
  const tick = () => {
    if (!S.on) return;
    const arrow = document.querySelector('.nt-nav-arrow');
    const el = arrow || document.querySelector('.nt-nav-position-live:not(.nt-nav-arrow)') || document.querySelector('.nt-nav-position-stale');
    const pp = pane._leaflet_pos || { x: 0, y: 0 }, mr = mapEl.getBoundingClientRect();
    let r = null; if (el) { const b = el.getBoundingClientRect(); r = { x: b.left + b.width / 2 - mr.left, y: b.top + b.height / 2 - mr.top }; }
    const svg = arrow && arrow.querySelector('svg'); const m = svg && /rotate\(([-\d.]+)deg\)/.exec(svg.style.transform || '');
    S.data.push([performance.now(), r ? r.x : null, r ? r.y : null, pp.x, pp.y, m ? +m[1] : null, arrow ? (arrow.dataset.state || 'arrow') : el ? (el.classList.contains('nt-nav-position-stale') ? 'stale' : 'dot') : 'none', mr.width, mr.height,
      svg ? svg.getBoundingClientRect().width : null]);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

// ---------- geometria testowa (płaska Ziemia lokalnie) ----------
const LAT0 = 59.185, LON0 = 17.42, K = Math.cos(LAT0 * Math.PI / 180), MPD = 111194.93;
const ll = (e, n) => [LAT0 + n / MPD, LON0 + e / (MPD * K)];
const MPP = 156543.03392 * Math.cos(LAT0 * Math.PI / 180) / Math.pow(2, 16); // m/px przy z16
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function gauss(r) { const u = Math.max(1e-12, r()), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
// Trasa jako funkcja czasu → {e, n, h (kurs), v}; kroki pomiarów z odstępami `gaps` (ms), wiek `age`.
function steps(truth, gaps, { age = 300, acc = 5, noise = 0, seed = 1, withHeading = true, withSpeed = true } = {}) {
  const r = rng(seed); let at = 0; const out = [];
  for (const g of gaps) {
    at += g; const p = truth((at - age) / 1000);
    const nz = noise && out.length > 0; // pierwszy pomiar bez szumu: punkt kalibracji pikseli → metry
    const [lat, lon] = ll(p.e + (nz ? gauss(r) * noise : 0), p.n + (nz ? gauss(r) * noise : 0));
    out.push({ dt: g, lat, lon, acc, age, at, heading: withHeading && p.v >= 0.5 ? (p.h + (noise ? gauss(r) * 2 : 0) + 360) % 360 : null, speed: withSpeed ? p.v : null, truth: p });
  }
  return out;
}
const straight = (kmh, dir = 90) => (t) => { const v = kmh / 3.6, a = dir * Math.PI / 180; return { e: v * t * Math.sin(a), n: v * t * Math.cos(a), h: dir, v }; };

// Analiza próbek (Node): metry z pikseli warstwy, kalibracja na pierwszym pomiarze (przeskok).
function analyse(samples, em, plan, { truth, fromMs = 2500 } = {}) {
  const S = samples.filter((s) => s[1] !== null).map((s) => ({ t: s[0], sx: s[1], sy: s[2], px: s[3], py: s[4], rot: s[5], st: s[6], w: s[7], h: s[8], aw: s[9] }));
  if (!em.length) return null;
  const t0 = em[0].t, first = S.find((s) => s.t > t0 + 40); // pierwsza klatka po pierwszym pomiarze (przeskok)
  const L = (s) => ({ x: s.sx - s.px, y: s.sy - s.py });
  const L0 = L(first), f0 = plan[0].truth, E0 = { e: f0.e, n: f0.n };
  // pozycja wyświetlana w metrach względem układu trasy: pierwsza ramka = pierwszy pomiar (bez szumu w kalibracji)
  const geo = (s) => { const l = L(s); return { e: E0.e + (l.x - L0.x) * MPP, n: E0.n - (l.y - L0.y) * MPP }; };
  const extra = [], tot = [], camStep = [], over = [], frameDt = []; let maxPlat = 0, plat = 0, prev = null, resolutionLimited = 0;
  let k = 0;
  for (const s of S) {
    if (prev) frameDt.push(s.t - prev.t);
    while (k + 1 < em.length && em[k + 1].t <= s.t) k++;
    if (s.t < t0 + fromMs || !prev) { prev = s; continue; }
    const fx = plan[em[k].i].truth, g = geo(s), v = fx.v;
    // na odcinku: odległość od ostatniego pomiaru (bez szumu), przekroczenie = rzut na kierunek jazdy za pomiarem
    const de = fx.e - g.e, dn = fx.n - g.n, h = fx.h * Math.PI / 180, along = de * Math.sin(h) + dn * Math.cos(h);
    if (v > 0.5) { extra.push(Math.hypot(de, dn) / v); over.push(-along); }
    if (truth && v > 0.5) { const tr = truth((em[k].at + (s.t - em[k].t)) / 1000); tot.push(Math.hypot(tr.e - g.e, tr.n - g.n) / v); }
    camStep.push(Math.hypot(s.px - prev.px, s.py - prev.py));
    const moved = s.sx - s.px !== prev.sx - prev.px || s.sy - s.py !== prev.sy - prev.py;
    if (moved) { if (plat > maxPlat) maxPlat = plat; plat = 0; } else plat += s.t - prev.t;
    prev = s;
  }
  const pct = (a, p) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p / 100 * b.length))]; };
  const r2 = (x) => x === null || x === undefined ? null : Math.round(x * 100) / 100;
  return { frames: S.length, extraP95: r2(pct(extra, 95)), extraMax: r2(Math.max(...extra)), totalP95: r2(pct(tot, 95)), totalMax: r2(tot.length ? Math.max(...tot) : null),
    overshootMaxM: r2(Math.max(0, ...over)), camStepMax: r2(Math.max(...camStep)), camJumps3px: camStep.filter((x) => x > 3).length,
    plateauMaxMs: Math.round(maxPlat), framesOver33: frameDt.filter((d) => d > 34).length, framesOver100: frameDt.filter((d) => d > 100).length, frameP95: r2(pct(frameDt, 95)),
    offCenterMax: r2(Math.max(...S.filter((s) => s.t > t0 + fromMs).map((s) => Math.hypot(s.sx - s.w / 2, s.sy - s.h / 2)))) };
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  // kafle: syntetyczne (szachownica), liczone — sprawdzenie aktualizacji kafli przy ciągłym ruchu
  const TILE = (() => { if (!PNG) return null; const p = new PNG({ width: 256, height: 256 }); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const i = (y * 256 + x) * 4, line = x < 2 || y < 2, c = line ? 70 : ((x >> 5) + (y >> 5)) % 2 ? 196 : 214; p.data[i] = c; p.data[i + 1] = c + (line ? 0 : 8); p.data[i + 2] = c - (line ? 0 : 10); p.data[i + 3] = 255; } return PNG.sync.write(p); })();

  async function setup({ w = 390, h: hh = 844, dpr = 1, video = false } = {}) {
    const opts = { viewport: { width: w, height: hh }, isMobile: true, hasTouch: true, deviceScaleFactor: dpr };
    if (video && VIDEO) opts.recordVideo = { dir: VIDEO, size: { width: w, height: hh } };
    const { context, page } = await h.newApp(opts);
    await context.addInitScript(FAKE_DEVICE);
    const tiles = { n: 0 };
    if (TILE) await context.route('https://tile.openstreetmap.org/**', (route) => { tiles.n++; route.fulfill({ status: 200, contentType: 'image/png', body: TILE }); });
    await h.signIn(page, A);
    await page.evaluate((a) => { window.__ntFake.routes[a] = [window.mkRoute('acc-1', 'Konto Gnesta', 59.2)]; }, A.id);
    const f = () => h.plannerFrame(page);
    await h.openPanel(page);
    await page.waitForSelector('#nt-library-layer .lp__more[aria-label="Otwórz Konto Gnesta"]'); await page.locator('#nt-library-layer .lp__more[aria-label="Otwórz Konto Gnesta"]').first().click();
    const end = Date.now() + 20000; while (Date.now() < end) { const st = await h.plannerState(page); if (st && st.routeId === 'acc-1' && st.preview) break; await sleep(80); }
    await f().evaluate(() => { window.confirm = () => true; const t = document.getElementById('save-toast'); if (t) t.hidden = true; if (innerWidth <= 800 && document.getElementById('planner-sheet').dataset.sheet !== 'expanded') document.getElementById('sheet-handle').click(); });
    await sleep(350);
    const start = async ({ fallback = false } = {}) => {
      if (fallback) await f().evaluate(() => { window.__savedRaw = L.Map.prototype._rawPanBy; delete L.Map.prototype._rawPanBy; });
      if (process.env.DBG) console.log('  dbg: start'); await f().click('#nt-nav-start', { timeout: 15000 }); await sleep(150); if (process.env.DBG) console.log('  dbg: started');
    };
    const nav = () => f().evaluate(() => window.NTPlannerNavState());
    const drive = async (plan) => {
      await f().evaluate(() => { window.__em = []; window.__driveStop = false; });
      await f().evaluate((p) => window.__drive(p), plan.map(({ truth, ...x }) => x));
    };
    const sample = async () => { await f().evaluate(SAMPLER); await f().evaluate(() => { window.__smp.on = true; window.__smp.data = []; }); };
    const harvest = () => f().evaluate(() => { const d = window.__smp ? window.__smp.data : []; if (window.__smp) window.__smp.on = false; window.__smp = null; return { data: d, em: window.__em }; });
    const frameBox = () => page.locator('#nt-integrated-route-iframe').boundingBox();
    const shot = async (name, clip) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png'), clip }); };
    return { context, page, f, start, nav, drive, sample, harvest, frameBox, shot, tiles, end: () => f().click('#nt-nav-end') };
  }
  const cdpTouch = async (t) => { const c = await t.context.newCDPSession(t.page); return (type, x, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x: Math.round(x), y: Math.round(y) }] }); };


  const cdp2 = async (t) => { const c = await t.context.newCDPSession(t.page); return (type, pts) => c.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: Math.round(p[0]), y: Math.round(p[1]), id: p[2] ?? i })) }); };
  const state = (t) => t.f().evaluate(() => { const s = window.NTPlannerNavState(); return { ...s, zoom: s.zoom ?? window.NTPlannerViewport.read()?.zoom, wps: (window.NTPlannerSearchBridge.getWaypoints() || []).length, raf: window.__raf.size, watchers: window.__geo.watchers.size, layers: document.querySelectorAll('.nt-nav-position').length }; });
  const mapCenter = (t) => t.f().evaluate(() => { const r = document.getElementById('map').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const pinch = async (t, { from = 40, to = 120, steps = 8, cx = null, cy = null, lift = 'both' } = {}) => {
    const T = await cdp2(t), fb = await t.frameBox(), mc = await mapCenter(t); const X = fb.x + (cx ?? mc.x), Y = fb.y + (cy ?? mc.y);
    await T('touchStart', [[X - from, Y, 1], [X + from, Y, 2]]);
    for (let k = 1; k <= steps; k++) { const d = from + (to - from) * k / steps; await T('touchMove', [[X - d, Y, 1], [X + d, Y, 2]]); await sleep(16); }
    const mid = await state(t);
    if (lift === 'both') await T('touchEnd', []);
    else if (lift === 'cancel') await T('touchCancel', []);
    else { // najpierw palec 1, potem palec 2 przeciąga dalej
      await T('touchEnd', [[X + to, Y, 2]]); await sleep(50);
      for (let k = 1; k <= 5; k++) { await T('touchMove', [[X + to + 12 * k, Y + 8 * k, 2]]); await sleep(16); }
      await T('touchEnd', []);
    }
    return mid;
  };
  const drivePlan = () => steps(straight(50, 90), Array.from({ length: 14 }, (_, i) => i ? 1000 : 300), { age: 300 });

  for (const [name, opt] of [['rozsunięcie (zoom +)', { from: 40, to: 120 }], ['zsunięcie (zoom −)', { from: 130, to: 40 }], ['palce zdejmowane osobno + dalsze przeciąganie jednym', { from: 40, to: 110, lift: 'separate' }], ['pointercancel w trakcie', { from: 40, to: 110, lift: 'cancel' }]]) {
    await check('AUDYT pinch: ' + name, async () => {
      const t = await setup();
      const z0 = (await state(t)).zoom; await t.start(); const driving = t.drive(drivePlan()); await sleep(3500);
      if (opt.from < opt.to) { await pinch(t, { from: 130, to: 40 }); await sleep(600); }
      const before = await state(t);
      const mid = await pinch(t, opt); await sleep(700);
      const after = await state(t);
      await driving; await sleep(300);
      const later = await state(t);
      const m = { zBefore: before.zoom, zAfter: after.zoom, maxZoom: after.maxZoom, touchesMid: mid.touches, touchesAfter: after.touches, recenter: after.recenter, phase: after.phase, watching: after.watching, routeUnchanged: later.routeUnchanged, wps: [before.wps, later.wps], loopLater: later.loop, layers: later.layers };
      console.log('  ' + JSON.stringify(m));
      assert.equal(mid.touches, 2, 'dwa dotknięcia zarejestrowane'); assert.equal(after.touches, 0, 'licznik dotknięć wyzerowany');
      assert.equal(after.phase, 'active'); assert.equal(after.watching, true);
      assert.ok(after.zoom <= after.maxZoom, 'zoom w limicie nawigacji');
      if (opt.lift !== 'cancel') { assert.notEqual(after.zoom, before.zoom, 'zoom zmieniony'); assert.equal(after.recenter, true, 'stan D po ręcznym zoomie'); }
      assert.equal(later.routeUnchanged, true); assert.equal(later.wps, before.wps, 'brak edycji punktów'); assert.ok(later.layers >= 1, 'znacznik pozycji widoczny');
      // powrót do pozycji po geście
      if (after.recenter) { await t.f().click('#nt-nav-recenter'); await sleep(400); const r = await state(t); assert.equal(r.recenter, false); }
      await t.end(); await sleep(300);
      const fin = await state(t); assert.deepEqual([fin.phase, fin.watchers, fin.raf, fin.layers, fin.bound], ['idle', 0, 0, 0, false]);
      assert.equal(fin.maxZoom, 19, 'limit zoomu przywrócony po zakończeniu');
      await t.context.close();
    });
  }
  await check('AUDYT pinch (D-2): rozsunięcie przy limicie zoomu nawigacji, środek gestu = środek mapy — zoom bez zmian, centrowanie zostaje', async () => {
    const t = await setup(); await t.start(); const driving = t.drive(drivePlan()); await sleep(3500);
    const b = await state(t); assert.equal(b.zoom, b.maxZoom, 'start na limicie');
    for (let k = 0; k < 3; k++) { await pinch(t, { from: 30, to: 160 }); await sleep(600); }
    const s = await state(t); console.log('  ' + JSON.stringify({ zoom: s.zoom, maxZoom: s.maxZoom, recenter: s.recenter, touches: s.touches }));
    assert.ok(s.zoom <= s.maxZoom); assert.equal(s.zoom, b.zoom); assert.equal(s.recenter, false, 'D-2: brak rzeczywistej zmiany widoku = centrowanie włączone'); assert.equal(s.touches, 0);
    await driving; await sleep(300); const after = await t.f().evaluate(() => { const r = document.getElementById('map').getBoundingClientRect(), a = document.querySelector('.nt-nav-arrow') || document.querySelector('.nt-nav-position-live'); const q = a.getBoundingClientRect(); return Math.hypot(q.left + q.width / 2 - r.left - r.width / 2, q.top + q.height / 2 - r.top - r.height / 2); });
    assert.ok(after <= 3, 'kamera wróciła na pozycję: ' + after);
    await t.end(); await t.context.close();
  });
  await check('AUDYT pinch (D-2): rozsunięcie przy limicie poza środkiem mapy — bez „odbicia” widoku, centrowanie zostaje', async () => {
    const t = await setup(); await t.start(); const driving = t.drive(drivePlan()); await sleep(3500);
    const mc = await mapCenter(t);
    await pinch(t, { from: 30, to: 140, cx: mc.x - 100, cy: mc.y + 150 }); await sleep(700);
    const s = await state(t); console.log('  ' + JSON.stringify({ zoom: s.zoom, recenter: s.recenter }));
    assert.equal(s.zoom, s.maxZoom); assert.equal(s.recenter, false, 'D-2: przy limicie zoomu widok się nie przesuwa');
    await driving; await t.end(); await t.context.close();
  });
  await check('AUDYT dwa palce bez ruchu (stuknięcie): centrowanie nie wyłączone, licznik dotknięć 0', async () => {
    const t = await setup(); await t.start(); const driving = t.drive(drivePlan()); await sleep(3500);
    const T = await cdp2(t), fb = await t.frameBox(); await T('touchStart', [[fb.x + 150, fb.y + 360, 1], [fb.x + 240, fb.y + 360, 2]]); await sleep(200); await T('touchEnd', []); await sleep(600);
    const s = await state(t); console.log('  ' + JSON.stringify({ recenter: s.recenter, touches: s.touches, wps: s.wps }));
    assert.equal(s.touches, 0); assert.equal(s.recenter, false); await driving; await t.end(); await t.context.close();
  });
  await check('AUDYT podwójne stuknięcie w nawigacji: brak zoomu i brak nowego punktu', async () => {
    const t = await setup(); await t.start(); const driving = t.drive(drivePlan()); await sleep(3000);
    const b = await state(t); const fb = await t.frameBox();
    await t.page.touchscreen.tap(fb.x + 200, fb.y + 380); await sleep(80); await t.page.touchscreen.tap(fb.x + 200, fb.y + 380); await sleep(500);
    const a = await state(t); console.log('  ' + JSON.stringify({ z: [b.zoom, a.zoom], wps: [b.wps, a.wps], fp: a.routeUnchanged }));
    assert.equal(a.zoom, b.zoom); assert.equal(a.wps, b.wps); assert.equal(a.routeUnchanged, true); await driving; await t.end(); await t.context.close();
  });
  await check('AUDYT niezmienność: zapis trasy na koncie i w pamięci przeglądarki przed/po nawigacji z gestami', async () => {
    const t = await setup();
    const snap = () => t.page.evaluate(() => ({ acc: JSON.stringify(window.__ntFake.routes), writes: window.__ntFake.writes.length, ls: JSON.stringify(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])) }));
    const s0 = await snap(); const fls0 = await t.f().evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])));
    await t.start(); const driving = t.drive(drivePlan()); await sleep(3000); await pinch(t); await sleep(400); await driving; await t.end(); await sleep(400);
    const s1 = await snap(); const fls1 = await t.f().evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])));
    console.log('  ' + JSON.stringify({ accSame: s0.acc === s1.acc, writes: [s0.writes, s1.writes], lsSame: s0.ls === s1.ls, frameLsSame: fls0 === fls1 }));
    assert.equal(s0.acc, s1.acc); assert.equal(s1.writes, s0.writes); assert.equal(s0.ls, s1.ls); assert.equal(fls0, fls1);
    await t.context.close();
  });
  await check('AUDYT zamknięcie planera w nawigacji (I-1): mapa główna bez widoku z ostatniej pozycji GPS', async () => {
    const t = await setup(); await t.start();
    // pozycja 3 km od trasy (prywatne miejsce), następnie zamknięcie planera
    await t.f().evaluate(() => { window.__emit(59.25, 17.6, 5, 0, null, 0); }); await sleep(1200);
    await t.page.click('#nt-close-planner-btn'); await sleep(800);
    const v = await t.page.evaluate(() => window.NTMainViewport.read());
    const d = Math.hypot((v.lat - 59.25) * 111195, (v.lon - 17.6) * 111195 * Math.cos(59.25 * Math.PI / 180));
    console.log('  ' + JSON.stringify({ mainCenterToGpsM: Math.round(d), zoom: v.zoom }));
    assert.ok(d > 1000, 'I-1: mapa główna bez widoku z pozycji GPS');
    await t.context.close();
  });
  finish();
  function finish() {
    console.log('AUDYT gestów: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · błędy JS: ' + JSON.stringify(h.errors) + ' · obce hosty: ' + JSON.stringify(h.foreign));
    if (h.errors.length) process.exitCode = 1;
    browser.close().then(() => process.exit(process.exitCode || 0));
  }
})();
