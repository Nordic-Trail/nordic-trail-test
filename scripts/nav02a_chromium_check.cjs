#!/usr/bin/env node
// NAV-02 A: płynny znacznik i strzałka — PRAWDZIWY index.html + planner.html (Chromium), Supabase i GPS podstawione.
// Pomiary w ramce planera wyłącznie z DOM (pozycja znacznika na ekranie, przesunięcie warstwy mapy, obrót strzałki) — bez odczytu współrzędnych z aplikacji.
// Przeliczenie pikseli na metry: zoom 17 (NAV-02C), szerokość 59,2° (Web Mercator). Raport bez rzeczywistych pozycji (trasy testowe fikcyjne).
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
const MPP = 156543.03392 * Math.cos(LAT0 * Math.PI / 180) / Math.pow(2, 17); // m/px przy z17 (zoom startowy NAV-02C)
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
    // NAV-02B.1: pomiary tego testu liczone są w układzie z północą u góry (obrót: nav02b1_chromium_check.cjs).
    await page.evaluate((a) => { localStorage.setItem('nt-account-edit-preview-20261204:nt-nav-orientation-v1', '{"drive":"north","walk":"north"}'); window.__ntFake.routes[a] = [window.mkRoute('acc-1', 'Konto Gnesta', 59.2)]; }, A.id);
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

  // ---------- 1. Prosta: 5, 30, 50, 90, 110 km/h — płynność, opóźnienia, brak przekroczeń ----------
  for (const kmh of (COMPARE ? [50, 90] : [5, 30, 50, 90, 110])) {
    await check('NAV-02 A prosta ' + kmh + ' km/h, pomiary co 1 s, wiek 0,3 s: ruch ciągły, kamera bez skoków, brak przekroczenia pomiaru', async () => {
      const t = await setup();
      await t.start(); await t.sample();
      const truth = straight(kmh, 90), plan = steps(truth, Array.from({ length: 14 }, (_, i) => i ? 1000 : 300), { age: 300 });
      const tiles0 = t.tiles.n, me0 = (await t.nav()).moveEnds;
      await t.drive(plan); await sleep(300);
      const { data, em } = await t.harvest(); const st = await t.nav();
      const m = analyse(data, em, plan, { truth });
      m.moveEnds = st.moveEnds - me0; m.tiles = t.tiles.n - tiles0; m.rawPan = st.rawPan;
      METRICS['prosta_' + kmh + (COMPARE ? '_compare' : '')] = m;
      console.log('  ' + kmh + ' km/h: ' + JSON.stringify(m));
      if (!COMPARE) {
        assert.ok(m.overshootMaxM <= MPP * 1.5, 'przekroczenie ostatniego pomiaru ' + m.overshootMaxM + ' m (rozdzielczość ' + MPP.toFixed(2) + ' m/px)');
        assert.ok(m.camStepMax <= 3, 'kamera: krok na klatkę ' + m.camStepMax + ' px');
        assert.ok(m.offCenterMax <= 2.5, 'znacznik w środku mapy ±2,5 px: ' + m.offCenterMax);
        const pxs = kmh / 3.6 / MPP; // px/s
        if (pxs >= 6.7) assert.ok(m.plateauMaxMs <= 150, 'postój obrazu ' + m.plateauMaxMs + ' ms przy ' + pxs.toFixed(1) + ' px/s');
        else console.log('  ograniczenie rozdzielczości: ' + pxs.toFixed(2) + ' px/s → krok 1 px co ' + Math.round(1000 / pxs) + ' ms (postój obrazu ' + m.plateauMaxMs + ' ms)');
        assert.ok(m.extraMax <= 1.2 + 0.15 + MPP / (kmh / 3.6), 'dodatkowe opóźnienie wizualne ' + m.extraMax + ' s (z rozdzielczością 1 px)');
        assert.ok(m.moveEnds >= 8 && m.moveEnds <= 16, 'moveend ' + m.moveEnds + ' na ~13 s');
        assert.ok(m.framesOver100 === 0, 'klatki > 100 ms: ' + m.framesOver100);
      }
      await t.context.close();
    });
  }
  if (COMPARE) { finish(); return; }

  // ---------- 2. Pomiary nieregularne i wiek pomiaru ----------
  await check('NAV-02 A pomiary nieregularne 0,4–2,5 s, wiek 0,3–1,0 s, 50 km/h: zmierzone p95 i maksimum opóźnień; bez przekroczeń; moveend przy zastępowanych odcinkach', async () => {
    const t = await setup(); await t.start(); await t.sample();
    const r = rng(11), gaps = [300]; for (let i = 0; i < 24; i++) gaps.push(Math.round(Math.max(400, Math.min(2500, 1000 + gauss(r) * 500))));
    const truth = straight(50, 30), plan = steps(truth, gaps, { age: 600 });
    plan.forEach((p, i) => { if (i % 5 === 3) { p.age = 1000; } });
    const me0 = (await t.nav()).moveEnds;
    await t.drive(plan); await sleep(300);
    const { data, em } = await t.harvest(); const st = await t.nav();
    const m = analyse(data, em, plan, { truth }); m.moveEnds = st.moveEnds - me0; m.durationS = Math.round(gaps.reduce((a, b) => a + b) / 1000);
    METRICS.nieregularne_50 = m; console.log('  ' + JSON.stringify(m));
    assert.ok(m.overshootMaxM <= MPP * 1.5, 'przekroczenie ' + m.overshootMaxM);
    assert.ok(m.camStepMax <= 3 || m.camJumps3px <= 2, 'kamera bez skoków (poza przeskokami > 3 s)');
    assert.ok(m.moveEnds >= Math.floor(m.durationS / 1.3), 'moveend ' + m.moveEnds + ' / ' + m.durationS + ' s');
    await t.context.close();
  });
  await check('NAV-02 A ciągłe zastępowanie odcinków (pomiary co 0,5 s, z rzadszymi): moveend ≥ 1 na 1,1 s, kafle pobierane', async () => {
    const t = await setup(); await t.start(); await t.sample();
    const gaps = [300]; for (let i = 0; i < 40; i++) gaps.push(i % 7 === 6 ? 1300 : 500);
    const truth = straight(110, 0), plan = steps(truth, gaps, { age: 200 });
    const me0 = (await t.nav()).moveEnds, tl0 = t.tiles.n;
    await t.drive(plan); await sleep(200);
    const { data, em } = await t.harvest(); const st = await t.nav(); const m = analyse(data, em, plan, { truth });
    const dur = gaps.reduce((a, b) => a + b) / 1000; m.moveEnds = st.moveEnds - me0; m.tiles = t.tiles.n - tl0;
    METRICS.zastepowanie_110 = m; console.log('  ' + JSON.stringify(m) + ' czas ' + dur + ' s');
    assert.ok(m.moveEnds >= Math.floor(dur / 1.1), 'moveend ' + m.moveEnds); assert.ok(!TILE || m.tiles > 0, 'kafle pobierane: ' + m.tiles);
    assert.ok(m.camStepMax <= 3);
    await t.context.close();
  });

  // ---------- 3. Rondo i zakręt: kierunek strzałki względem stycznej w wyświetlanym miejscu ----------
  for (const kmh of [15, 25, 30]) {
    await check('NAV-02 A rondo r = 15 m, ' + kmh + ' km/h, kurs GPS (szum 2°, pozycja 0,5 m): błąd strzałki ≤ 15°; zakręt 359° → 1° bez obrotu o 358°', async () => {
      const t = await setup(); await t.start(); await t.sample();
      const v = kmh / 3.6, R = 15, w = v / R, C = { e: 0, n: 0 };
      // dojazd na N (kurs 0°) do punktu (−15, 0) → rondo zgodnie z ruchem wskazówek wokół (0,0) → kurs przechodzi przez 0°/360°
      const truth = (tt) => { const t0 = 4; if (tt < t0) return { e: -R, n: -v * (t0 - tt), h: 0, v }; const a = w * (tt - t0); return { e: -R * Math.cos(a), n: R * Math.sin(a), h: (a * 180 / Math.PI) % 360, v }; };
      const plan = steps(truth, Array.from({ length: 22 }, (_, i) => i ? 1000 : 300), { age: 300, noise: 0.5, seed: kmh });
      await t.drive(plan); await sleep(400);
      const { data, em } = await t.harvest();
      // błąd: kurs strzałki vs styczna w miejscu wyświetlanym (kąt od środka ronda)
      const t0 = em[0].t, S = data.filter((s) => s[1] !== null);
      const first = S.find((s) => s[0] > t0 + 40), L0 = { x: first[1] - first[3], y: first[2] - first[4] }, E0 = plan[0].truth;
      const errs = [], trans = [], rots = [];
      const entry = em.find((e) => e.at - 300 >= 4000).t; // wjazd na rondo (koniec prostej)
      for (const s of S) {
        if (s[5] === null) continue; rots.push(s[5]);
        if (s[0] < entry) continue;
        const e = E0.e + (s[1] - s[3] - L0.x) * MPP, n = E0.n - (s[2] - s[4] - L0.y) * MPP;
        if (Math.hypot(e - C.e, n - C.n) < 8) continue;
        const a = Math.atan2(n - C.n, -(e - C.e)); const tang = ((a * 180 / Math.PI) % 360 + 360) % 360;
        const err = Math.abs((((s[5] % 360) - tang) % 360 + 540) % 360 - 180);
        if (s[0] < entry + 2300) trans.push(err); else errs.push(err); // stan przejściowy: wjazd z prostej (2 s + 1 odcinek)
      }
      let maxRotStep = 0; for (let i = 1; i < rots.length; i++) maxRotStep = Math.max(maxRotStep, Math.abs(rots[i] - rots[i - 1]));
      // dokładność pomiaru: pozycja znacznika zaokrąglona do 1 px (±0,5 px = ±0,6 m) → kąt względem środka ronda ±atan(0,6/15) ≈ ±2,3°
      const quant = Math.atan(0.5 * MPP / R) * 180 / Math.PI;
      const b = [...errs].sort((x, y) => x - y), m = { n: errs.length, mean: +(errs.reduce((x, y) => x + y, 0) / errs.length).toFixed(1), p95: +b[Math.floor(0.95 * b.length)].toFixed(1), max: +b[b.length - 1].toFixed(1),
        transientMax: +Math.max(...trans).toFixed(1), measurementQuantDeg: +quant.toFixed(1), maxRotStepPerFrame: +maxRotStep.toFixed(2), rotEnd: rots.at(-1) };
      METRICS['rondo_' + kmh] = m; console.log('  ' + JSON.stringify(m));
      assert.ok(m.n > 200, 'próbki'); assert.ok(m.p95 <= 15, 'błąd strzałki p95 ' + m.p95 + '°'); assert.ok(m.max <= 15 + quant, 'błąd strzałki max ' + m.max + '° (dokładność pomiaru ±' + quant.toFixed(1) + '°)');
      assert.ok(maxRotStep < 10, 'brak obrotu o ~358° (krok ' + maxRotStep + '°)'); assert.ok(m.rotEnd > 300, 'obrót ciągły przez 360°: ' + m.rotEnd);
      if (kmh === 25) await t.shot('nav02a-rondo-25kmh');
      await t.context.close();
    });
  }

  // ---------- 4. Postój i ruszenie ----------
  await check('NAV-02 A postój 20 s (szum ±0,8 m, prędkość 0) i ruszenie: strzałka zachowuje kierunek, bez drgań i bez ruchu znacznika; po ruszeniu ruch', async () => {
    const t = await setup(); await t.start(); await t.sample();
    const v = 30 / 3.6;
    const truth = (tt) => tt < 15 ? { e: v * tt, n: 0, h: 90, v } : tt < 35 ? { e: v * 15, n: 0, h: 90, v: 0 } : { e: v * 15 + v * (tt - 35), n: 0, h: 90, v };
    const plan = steps(truth, Array.from({ length: 42 }, (_, i) => i ? 1000 : 300), { age: 300 });
    const r = rng(4); for (const p of plan) if (p.truth.v === 0) { const [la, lo] = ll(p.truth.e + gauss(r) * 0.8, gauss(r) * 0.8); p.lat = la; p.lon = lo; p.heading = (Math.round(r() * 360)); p.speed = 0.05; }
    await t.drive(plan); await sleep(300);
    const { data, em } = await t.harvest();
    const stopA = em.find((e) => e.at >= 21300).t, stopB = em.find((e) => e.at >= 35300).t; // postój potwierdzony (3 s + 3 pomiary)
    const stopS = data.filter((s) => s[0] >= stopA && s[0] < stopB && s[1] !== null);
    const lx = stopS.map((s) => s[1] - s[3]), ly = stopS.map((s) => s[2] - s[4]), rot = stopS.map((s) => s[5]).filter((x) => x !== null);
    const m = { stopFrames: stopS.length, markerMovePx: Math.max(...lx) - Math.min(...lx) + Math.max(...ly) - Math.min(...ly), rotRange: +(Math.max(...rot) - Math.min(...rot)).toFixed(2), states: [...new Set(stopS.map((s) => s[6]))], after: data.at(-1)[6] };
    METRICS.postoj = m; console.log('  ' + JSON.stringify(m));
    assert.deepEqual(m.states, ['held'], 'na postoju strzałka z ostatnim kierunkiem'); assert.ok(m.rotRange <= 2, 'drgania strzałki ' + m.rotRange + '°');
    assert.ok(m.markerMovePx <= 1, 'znacznik nieruchomy (filtr 4 m) ' + m.markerMovePx + ' px'); assert.equal(m.after, 'moving');
    await t.shot('nav02a-postoj');
    await t.context.close();
  });

  // ---------- 5. Gesty ----------
  await check('NAV-02 A gesty: przeciągnięcie wyłącza centrowanie od razu (kamera stoi, znacznik jedzie); „Wróć do pozycji” bez skoku znacznika i z ruchem ciągłym', async () => {
    const t = await setup(); await t.start(); await t.sample();
    const truth = straight(50, 90), plan = steps(truth, Array.from({ length: 16 }, (_, i) => i ? 1000 : 300), { age: 300 });
    const driving = t.drive(plan);
    await sleep(4000);
    const touch = await cdpTouch(t), fb = await t.frameBox();
    const x = fb.x + 120, y = fb.y + 300;
    await touch('touchStart', x, y); for (let k = 1; k <= 6; k++) { await touch('touchMove', x + 10 * k, y + 6 * k); await sleep(16); } await touch('touchEnd');
    const tDrag = await t.f().evaluate(() => performance.now());
    await sleep(3000);
    const st1 = await t.nav();
    const rec = await t.f().evaluate(() => !document.getElementById('nt-nav-recenter').hidden);
    await t.f().click('#nt-nav-recenter'); const tRec = await t.f().evaluate(() => performance.now());
    await driving; await sleep(300);
    const { data } = await t.harvest();
    const afterDrag = data.filter((s) => s[0] > tDrag + 1500 && s[0] < tRec - 20); // po wygaśnięciu bezwładności przeciągnięcia (Leaflet)
    const camMove = afterDrag.length ? Math.max(...afterDrag.map((s) => Math.abs(s[3] - afterDrag[0][3]) + Math.abs(s[4] - afterDrag[0][4]))) : -1;
    const mk = afterDrag.map((s) => s[1] - s[3]); const markerMove = Math.max(...mk) - Math.min(...mk);
    const afterRec = data.filter((s) => s[0] > tRec + 60);
    const off = Math.max(...afterRec.map((s) => Math.hypot(s[1] - s[7] / 2, s[2] - s[8] / 2)));
    let step = 0; for (let i = 1; i < afterRec.length; i++) step = Math.max(step, Math.hypot(afterRec[i][3] - afterRec[i - 1][3], afterRec[i][4] - afterRec[i - 1][4]));
    const m = { recenterShown: rec, recenterState: st1.recenter, cameraMovedAfterDragPx: camMove, markerMovedPx: markerMove, offCenterAfterRecenterPx: +off.toFixed(1), camStepAfterRecenter: step };
    METRICS.gest_przeciagniecie = m; console.log('  ' + JSON.stringify(m));
    assert.equal(rec, true); assert.equal(st1.recenter, true);
    const expectPx = (50 / 3.6) / MPP * (afterDrag.at(-1)[0] - afterDrag[0][0]) / 1000;
    assert.equal(camMove, 0, 'kamera nie walczy z użytkownikiem'); assert.ok(markerMove >= 0.6 * expectPx, 'znacznik dalej się przesuwa (' + markerMove + ' px z ~' + expectPx.toFixed(0) + ')');
    assert.ok(off <= 2.5, 'po „Wróć do pozycji” znacznik w środku'); assert.ok(step <= 3, 'ruch ciągły po powrocie');
    await t.context.close();
  });
  for (const kind of ['krótkie dotknięcie', 'pointercancel', 'długie przytrzymanie bez ruchu']) {
    await check('NAV-02 A gesty: ' + kind + ' bez przesunięcia — kamera wstrzymana podczas dotyku, potem automatyczne wznowienie (bez „Wróć do pozycji”)', async () => {
      const t = await setup(); await t.start(); await t.sample();
      const truth = straight(90, 90), plan = steps(truth, Array.from({ length: 12 }, (_, i) => i ? 1000 : 300), { age: 300 });
      const driving = t.drive(plan); await sleep(3500);
      const touch = await cdpTouch(t), fb = await t.frameBox();
      await touch('touchStart', fb.x + 150, fb.y + 320); const tDown = await t.f().evaluate(() => performance.now());
      await sleep(kind === 'długie przytrzymanie bez ruchu' ? 1500 : 600);
      const held = await t.nav();
      if (kind === 'pointercancel') await touch('touchCancel'); else await touch('touchEnd');
      const tUp = await t.f().evaluate(() => performance.now());
      await driving; await sleep(300);
      const { data } = await t.harvest(); const st = await t.nav();
      const during = data.filter((s) => s[0] > tDown + 50 && s[0] < tUp - 10);
      const camDuring = during.length ? Math.max(...during.map((s) => Math.abs(s[3] - during[0][3]) + Math.abs(s[4] - during[0][4]))) : -1;
      const after = data.filter((s) => s[0] > tUp + 450);
      const off = Math.max(...after.map((s) => Math.hypot(s[1] - s[7] / 2, s[2] - s[8] / 2)));
      let step = 0; const aft = data.filter((s) => s[0] > tUp); for (let i = 1; i < aft.length; i++) step = Math.max(step, Math.hypot(aft[i][3] - aft[i - 1][3], aft[i][4] - aft[i - 1][4]));
      const m = { touchesWhileHeld: held.touches, cameraMovedDuringTouchPx: camDuring, offCenterAfterPx: +off.toFixed(1), catchUpStepMaxPx: +step.toFixed(1), recenter: st.recenter, touchesAfter: st.touches };
      METRICS['gest_' + kind] = m; console.log('  ' + JSON.stringify(m));
      assert.equal(held.touches, 1); assert.equal(camDuring, 0, 'kamera wstrzymana');
      assert.equal(st.recenter, false, 'centrowanie nie wyłączone'); assert.equal(st.touches, 0);
      assert.ok(off <= 2.5, 'wznowione centrowanie'); assert.ok(step <= 25, 'doganianie bez skoku (300 ms): ' + step);
      await t.context.close();
    });
  }
  await check('NAV-02 A utrata widoczności strony w trakcie dotyku i jazdy, potem powrót: dotyk wyczyszczony, przeskok do aktualnej pozycji, dalej płynnie', async () => {
    const t = await setup(); await t.start(); await t.sample();
    const truth = straight(50, 90), plan = steps(truth, Array.from({ length: 14 }, (_, i) => i ? 1000 : 300), { age: 300 });
    const driving = t.drive(plan); await sleep(3000);
    const touch = await cdpTouch(t), fb = await t.frameBox();
    await touch('touchStart', fb.x + 150, fb.y + 320); await sleep(200);
    const setVis = (v) => t.f().evaluate((v) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => v !== 'visible' }); document.dispatchEvent(new Event('visibilitychange')); }, v);
    await setVis('hidden'); const hid = await t.nav(); await sleep(2500); await setVis('visible'); const tVis = await t.f().evaluate(() => performance.now());
    await driving; await sleep(300);
    const { data } = await t.harvest(); const st = await t.nav();
    const after = data.filter((s) => s[0] > tVis + 1500); let step = 0; for (let i = 1; i < after.length; i++) step = Math.max(step, Math.hypot(after[i][3] - after[i - 1][3], after[i][4] - after[i - 1][4]));
    const off = Math.max(...after.map((s) => Math.hypot(s[1] - s[7] / 2, s[2] - s[8] / 2)));
    const m = { touchesAfterHidden: hid.touches, offCenterAfterPx: +off.toFixed(1), camStepAfter: step, recenter: st.recenter };
    METRICS.widocznosc = m; console.log('  ' + JSON.stringify(m));
    assert.equal(hid.touches, 0, 'ukrycie strony czyści dotyk'); assert.ok(off <= 2.5); assert.ok(step <= 3); assert.equal(st.recenter, false);
    await touch('touchEnd');
    await t.context.close();
  });

  // ---------- 6. Utrata i odzyskanie GPS ----------
  await check('NAV-02 A utrata GPS w trakcie jazdy (> 30 s): ruch kończy się na ostatnim pomiarze, szara kropka bez kamery; odzyskanie 200 m dalej = przeskok', async () => {
    const t = await setup(); await t.start(); await t.sample();
    const truth = straight(50, 90), plan = steps(truth, Array.from({ length: 6 }, (_, i) => i ? 1000 : 300), { age: 300 });
    await t.drive(plan); const tLast = await t.f().evaluate(() => window.__em.at(-1).t);
    await sleep(33000);
    const st = await t.nav();
    const { data } = await t.harvest();
    const after = data.filter((s) => s[0] > tLast + 1300 && s[1] !== null);
    const mk = after.map((s) => s[1] - s[3]), moved = Math.max(...mk) - Math.min(...mk);
    const states = [...new Set(data.filter((s) => s[0] > tLast + 31500).map((s) => s[6]))];
    await t.sample();
    const far = steps((tt) => ({ e: 200 + 250, n: 0, h: 90, v: 13.9 }), [10], { age: 100 });
    await t.drive(far); await sleep(600);
    const d2 = (await t.harvest()).data.filter((s) => s[1] !== null), st2 = await t.nav();
    const m = { markerMovedAfterLastFixPx: moved, statesAfterLoss: states, position: st.position, afterRegain: d2.at(-1)[6], regainPosition: st2.position };
    METRICS.utrata_gps = m; console.log('  ' + JSON.stringify(m));
    assert.ok(moved <= 1, 'bez ruchu po ostatnim pomiarze (' + moved + ' px)'); assert.deepEqual(states, ['stale']); assert.equal(st.position, 'stale');
    assert.equal(st2.position, 'live'); assert.notEqual(m.afterRegain, 'stale');
    await t.context.close();
  });

  // ---------- 7. Zakończenie w trakcie animacji; wielokrotny start/stop; długie śledzenie ----------
  await check('NAV-02 A zakończenie nawigacji w trakcie animacji: brak oczekujących klatek, nasłuchów i warstw; spóźnione pomiary ignorowane', async () => {
    const t = await setup();
    const base = await t.f().evaluate(() => ({ ...window.__lst }));
    await t.start();
    const truth = straight(90, 90), plan = steps(truth, Array.from({ length: 30 }, (_, i) => i ? 1000 : 300), { age: 300 });
    const driving = t.drive(plan); await sleep(3450); // w połowie odcinka
    const mid = await t.nav();
    await t.end(); await sleep(300); // jednorazowe klatki Leaflet (invalidateSize przy wyjściu) zdążą się wykonać
    const r = await t.f().evaluate(() => ({ nav: window.NTPlannerNavState(), lst: { ...window.__lst }, layers: document.querySelectorAll('.nt-nav-position').length, raf: window.__raf.size }));
    await t.f().evaluate(() => { window.__driveStop = true; window.__emit(59.19, 17.43, 5, 0, 90, 20); });
    await driving; await sleep(200);
    const late = await t.f().evaluate(() => ({ layers: document.querySelectorAll('.nt-nav-position').length, nav: window.NTPlannerNavState() }));
    const m = { loopDuringDrive: mid.loop, after: { loop: r.nav.loop, bound: r.nav.bound, layer: r.nav.layer, layers: r.layers, pendingRaf: r.raf }, listenersDelta: Object.fromEntries(Object.keys(base).map((k) => [k, r.lst[k] - base[k]])), lateLayers: late.layers };
    METRICS.zakonczenie = m; console.log('  ' + JSON.stringify(m));
    assert.equal(mid.loop, true, 'pętla aktywna w trakcie odcinka');
    assert.deepEqual(m.after, { loop: false, bound: false, layer: false, layers: 0, pendingRaf: 0 });
    assert.deepEqual(m.listenersDelta, { pointerup: 0, pointercancel: 0, visibilitychange: 0, pointerdown: 0 }, 'nasłuchy zdjęte');
    assert.equal(late.layers, 0, 'spóźniony pomiar ignorowany');
    await t.context.close();
  });
  await check('NAV-02 A wielokrotne uruchamianie i kończenie (10×, także w trakcie ruchu): bez narastania nasłuchów, klatek i warstw; błędy JS: brak', async () => {
    const t = await setup();
    const base = await t.f().evaluate(() => ({ ...window.__lst }));
    for (let k = 0; k < 10; k++) {
      await t.start({ fallback: k === 7 });
      if (k === 7) await t.f().evaluate(() => { L.Map.prototype._rawPanBy = window.__savedRaw; });
      const plan = steps(straight(30 + k * 8, k * 36), Array.from({ length: 3 }, (_, i) => i ? 700 : 200), { age: 200 });
      await t.drive(plan); await sleep(k % 2 ? 350 : 900);
      await t.end(); await sleep(120);
      await t.f().evaluate(() => { const s = document.getElementById('planner-sheet'); if (innerWidth <= 800 && s.dataset.sheet !== 'expanded') document.getElementById('sheet-handle').click(); });
      await sleep(250);
    }
    const r = await t.f().evaluate(() => ({ nav: window.NTPlannerNavState(), lst: { ...window.__lst }, layers: document.querySelectorAll('.nt-nav-position').length, raf: window.__raf.size, watchers: window.__geo.watchers.size }));
    const m = { loop: r.nav.loop, bound: r.nav.bound, layers: r.layers, pendingRaf: r.raf, watchers: r.watchers, listenersDelta: Object.fromEntries(Object.keys(base).map((k) => [k, r.lst[k] - base[k]])), errors: h.errors.length };
    METRICS.start_stop_10x = m; console.log('  ' + JSON.stringify(m));
    assert.deepEqual([m.loop, m.bound, m.layers, m.pendingRaf, m.watchers], [false, false, 0, 0, 0]);
    assert.deepEqual(m.listenersDelta, { pointerup: 0, pointercancel: 0, visibilitychange: 0, pointerdown: 0 });
    assert.deepEqual(h.errors, []);
    await t.context.close();
  });
  await check('NAV-02 A długie ciągłe śledzenie (150 s, 70 km/h, łagodne łuki): płynność stała w czasie, moveend ≈ 1/s, bez narastania DOM i pamięci', async () => {
    const t = await setup(); await t.start();
    const v = 70 / 3.6, truth = (tt) => { const h = 90 + 60 * Math.sin(tt / 25); const a = (tt) => 90 + 60 * Math.sin(tt / 25); let e = 0, n = 0; const dt = 0.25; for (let x = 0; x < tt; x += dt) { const hh = a(x) * Math.PI / 180; e += v * dt * Math.sin(hh); n += v * dt * Math.cos(hh); } return { e, n, h, v }; };
    const plan = steps(truth, Array.from({ length: 150 }, (_, i) => i ? 1000 : 300), { age: 300, noise: 0.6, seed: 5 });
    const me0 = (await t.nav()).moveEnds;
    const DOMQ = () => { const all = [...document.getElementsByTagName('*')].filter((e) => !e.closest('.leaflet-tile-container')); const hist = {}; for (const e of all) { const k = e.tagName + '.' + (e.getAttribute('class') || '').split(' ')[0]; hist[k] = (hist[k] || 0) + 1; } return { dom: all.length, nav: document.querySelectorAll('.nt-nav-position').length, hist, heap: performance.memory ? performance.memory.usedJSHeapSize : null }; };
    const mem0 = await t.f().evaluate(DOMQ);
    const driving = t.drive(plan);
    const parts = [];
    let elapsed = 0;
    for (const at of [10000, 70000, 130000]) {
      await sleep(at - elapsed); elapsed = at + 12000;
      await t.sample(); await sleep(12000); const { data, em } = await t.harvest();
      const fr = data.filter((s) => s[1] !== null); let mx = 0, j = 0; for (let i = 1; i < fr.length; i++) { const d = Math.hypot(fr[i][3] - fr[i - 1][3], fr[i][4] - fr[i - 1][4]); mx = Math.max(mx, d); if (d > 3) j++; }
      const dts = fr.slice(1).map((s, i) => s[0] - fr[i][0]).sort((a, b) => a - b);
      const dq = await t.f().evaluate(DOMQ);
      parts.push({ dom: dq.dom, at: at / 1000, frames: fr.length, camStepMax: +mx.toFixed(1), jumps: j, frameP95: +dts[Math.floor(dts.length * 0.95)].toFixed(1), over100: dts.filter((d) => d > 100).length });
    }
    await driving;
    const st = await t.nav();
    const mem1 = await t.f().evaluate(DOMQ);
    const histDiff = Object.fromEntries(Object.keys({ ...mem0.hist, ...mem1.hist }).map((k) => [k, (mem1.hist[k] || 0) - (mem0.hist[k] || 0)]).filter(([, v]) => v));
    const m = { parts, moveEndsPerS: +((st.moveEnds - me0) / 150).toFixed(2), domDeltaWithoutTiles: mem1.dom - mem0.dom, domGrowthAfter22s: parts[2].dom - parts[0].dom, histDiff, navElements: [mem0.nav, mem1.nav], heapDeltaMB: mem0.heap ? +((mem1.heap - mem0.heap) / 1048576).toFixed(1) : null };
    METRICS.dlugie_sledzenie = m; console.log('  ' + JSON.stringify(m));
    for (const p of parts) { assert.ok(p.camStepMax <= 3, 'kamera ' + JSON.stringify(p)); assert.equal(p.over100, 0); }
    assert.ok(m.moveEndsPerS >= 0.8 && m.moveEndsPerS <= 1.3, 'moveend/s ' + m.moveEndsPerS); assert.ok(Math.abs(m.domGrowthAfter22s) <= 3, 'DOM (bez kafli) narasta w czasie: ' + JSON.stringify(m.parts.map((p) => p.dom)) + ' ' + JSON.stringify(histDiff)); assert.ok(m.navElements[1] <= 2, 'warstwy pozycji');
    await t.context.close();
  });

  // ---------- 7b. Obciążenie: pętla nie pracuje na postoju; 4× spowolnienie CPU ----------
  await check('NAV-02 A obciążenie: na potwierdzonym postoju pętla klatek zatrzymana (0 kl./s), po ruszeniu wznowiona', async () => {
    const t = await setup(); await t.start();
    const v = 30 / 3.6, truth = (tt) => tt < 15 ? { e: v * tt, n: 0, h: 90, v } : { e: v * 15, n: 0, h: 90, v: 0 };
    const plan = steps(truth, Array.from({ length: 24 }, (_, i) => i ? 1000 : 300), { age: 300 });
    for (const p of plan) if (p.truth.v === 0) p.speed = 0.05;
    const driving = t.drive(plan);
    await sleep(8000); const moving = await t.nav();
    await driving; await sleep(1500);
    const idle = []; for (let k = 0; k < 10; k++) { idle.push((await t.nav()).loop); await sleep(100); }
    const m = { loopWhileMoving: moving.loop, loopOnStopSamples: idle.filter(Boolean).length, marker: (await t.nav()).marker };
    METRICS.petla_postoj = m; console.log('  ' + JSON.stringify(m));
    assert.equal(m.loopWhileMoving, true); assert.equal(m.loopOnStopSamples, 0, 'pętla stoi na postoju');
    await t.context.close();
  });
  // ---------- NAV-02A.1: liczba klatek na postoju przy TRWAJĄCYCH pomiarach ----------
  await check('NAV-02A.1 postój z trwającymi pomiarami (identyczne i zamrożone filtrem 4 m): klatki ≤ 3/s; ruszenie wznawia płynny ruch; po 120 s kropka; utrata GPS przy zatrzymanej animacji', async () => {
    const t = await setup(); await t.start();
    const v = 30 / 3.6, r = rng(8);
    // 15 s jazdy, 135 s postoju z pomiarami co 1 s (najpierw 30 s identycznych, potem szum ±0,6 m), ruszenie 6 s, potem brak pomiarów (utrata GPS)
    const truth = (tt) => tt < 15 ? { e: v * tt, n: 0, h: 90, v } : tt < 150 ? { e: v * 15, n: 0, h: 90, v: 0 } : { e: v * 15 + v * (tt - 150), n: 0, h: 90, v };
    const plan = steps(truth, Array.from({ length: 156 }, (_, i) => i ? 1000 : 300), { age: 300 });
    for (const p of plan) if (p.truth.v === 0) { p.speed = 0.05; p.heading = null; if (p.at > 45300) { const [la, lo] = ll(p.truth.e + gauss(r) * 0.6, gauss(r) * 0.6); p.lat = la; p.lon = lo; } }
    const rate = async (ms) => { const a = await t.f().evaluate(() => [window.__rafCalls, performance.now()]); await sleep(ms); const b = await t.f().evaluate(() => [window.__rafCalls, performance.now(), document.querySelector('.nt-nav-arrow') ? 'strzałka' : document.querySelector('.nt-nav-position-stale') ? 'szara' : document.querySelector('.nt-nav-position-live') ? 'kropka' : 'brak']); return { perS: +((b[0] - a[0]) / ((b[1] - a[1]) / 1000)).toFixed(2), marker: b[2] }; };
    const driving = t.drive(plan);
    await sleep(8000); const moving = await rate(3000);
    await sleep(14000); const stopIdentical = await rate(10000);      // ok. 25–35 s: identyczne pomiary
    await sleep(15000); const stopFrozen = await rate(10000);         // ok. 50–60 s: szum ±0,6 m, pozycja zamrożona
    await sleep(70000); const before120 = await rate(3000);           // ok. 130–133 s (postój od ~18 s): strzałka
    await sleep(9000); const after120 = await rate(3000);             // ok. 142–145 s (> 120 s od zatrzymania ~19 s): kropka
    await sleep(6000); const resumed = await rate(3000);              // ok. 151–154 s: ruszenie (od 150 s)
    await driving; await sleep(1500);
    await sleep(31000); const lost = await rate(5000); const st = await t.nav();
    const m = { moving, stopIdentical, stopFrozen, before120, after120, resumed, lost, lostPosition: st.position, loopAfterLoss: st.loop };
    METRICS.nav02a1_klatki_postoj = m; console.log('  ' + JSON.stringify(m));
    assert.ok(moving.perS > 40, 'w ruchu pętla pracuje: ' + moving.perS);
    assert.ok(stopIdentical.perS <= 3, 'identyczne pomiary: ' + stopIdentical.perS + ' kl./s');
    assert.ok(stopFrozen.perS <= 3, 'zamrożona pozycja: ' + stopFrozen.perS + ' kl./s');
    assert.equal(before120.marker, 'strzałka'); assert.equal(after120.marker, 'kropka', 'po 120 s postoju kropka');
    assert.ok(resumed.perS > 40, 'ruszenie wznawia płynny ruch: ' + resumed.perS);
    assert.equal(lost.marker, 'szara'); assert.equal(st.position, 'stale'); assert.equal(st.loop, false); assert.ok(lost.perS <= 1, 'utrata GPS: ' + lost.perS + ' kl./s');
    await t.context.close();
  });

  await check('NAV-02 A obciążenie: 4× spowolnienie CPU (CDP), 110 km/h — kamera bez skoków > 3 px, brak przekroczeń (raport klatek)', async () => {
    const t = await setup(); await t.start();
    const c = await t.context.newCDPSession(t.page); await c.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await t.sample();
    const truth = straight(110, 135), plan = steps(truth, Array.from({ length: 14 }, (_, i) => i ? 1000 : 300), { age: 300 });
    await t.drive(plan); await sleep(300);
    const { data, em } = await t.harvest();
    await c.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const m = analyse(data, em, plan, { truth }); m.framesOver33Pct = +(m.framesOver33 / m.frames * 100).toFixed(2);
    METRICS.cpu_4x_110 = m; console.log('  ' + JSON.stringify(m));
    assert.ok(m.camStepMax <= 3, 'kamera ' + m.camStepMax); assert.ok(m.overshootMaxM <= MPP * 1.5); assert.equal(m.framesOver100, 0, 'klatki > 100 ms');
    await t.context.close();
  });

  // ---------- 8. Tryb awaryjny bez _rawPanBy ----------
  await check('NAV-02 A tryb awaryjny bez _rawPanBy: publiczne animowane panBy — ruch ciągły, znacznik w środku, moveend i kafle przy ciągłym ruchu', async () => {
    const t = await setup(); await t.start({ fallback: true }); await t.sample();
    const truth = straight(90, 45), plan = steps(truth, Array.from({ length: 14 }, (_, i) => i ? 1000 : 300), { age: 300 });
    const me0 = (await t.nav()).moveEnds, tl0 = t.tiles.n;
    await t.drive(plan); await sleep(300);
    const { data, em } = await t.harvest(); const st = await t.nav();
    const m = analyse(data, em, plan, { truth }); m.rawPan = st.rawPan; m.moveEnds = st.moveEnds - me0; m.tiles = t.tiles.n - tl0;
    METRICS.tryb_awaryjny_90 = m; console.log('  ' + JSON.stringify(m));
    assert.equal(m.rawPan, false); assert.ok(m.camStepMax <= 3, 'kamera ' + m.camStepMax); assert.ok(m.offCenterMax <= 3, 'środek ' + m.offCenterMax);
    assert.ok(m.overshootMaxM <= MPP * 1.5); assert.ok(m.moveEnds >= 9, 'moveend ' + m.moveEnds); assert.ok(!TILE || m.tiles > 0);
    await t.f().evaluate(() => { L.Map.prototype._rawPanBy = window.__savedRaw; });
    await t.context.close();
  });

  // ---------- 9. Strzałka przy z12–z16 (zrzuty), wygląd ----------
  await check('NAV-02 A strzałka „Skrzydła”: geometria i kolory zatwierdzone, rozmiar 28/30/32/34/36/36 px przy z12–z17 (NAV-02C), nad warstwami (640), bez dotyku', async () => {
    const t = await setup({ dpr: 3 }); await t.start();
    const plan = steps(straight(40, 60), Array.from({ length: 6 }, (_, i) => i ? 1000 : 300), { age: 200 });
    await t.drive(plan); await sleep(1200);
    const info = await t.f().evaluate(() => { const a = document.querySelector('.nt-nav-arrow'), svg = a.querySelector('svg'), paths = [...svg.querySelectorAll('path')];
      const pane = a.closest('.leaflet-pane'); return { d: paths.map((p) => p.getAttribute('d')), fill: paths.map((p) => p.getAttribute('fill')), stroke: paths.map((p) => p.getAttribute('stroke')), viewBox: svg.getAttribute('viewBox'),
        z: getComputedStyle(pane).zIndex, pe: getComputedStyle(pane).pointerEvents, filter: getComputedStyle(svg).filter, rot: svg.style.transform }; });
    assert.equal(info.viewBox, '0.5 0.5 23 23');
    assert.deepEqual(info.d, ['M12 1.4 21.6 21 12 16.9 2.4 21Z', 'M12 1.4 21.6 21 12 16.9 2.4 21Z', 'M12 4 19.35 18.85 12 15.7Z']);
    assert.deepEqual(info.fill, ['#ffffff', '#70D5FF', '#35A6D6']); assert.deepEqual(info.stroke.slice(0, 2), ['#ffffff', '#252934']);
    assert.equal(info.z, '640'); assert.equal(info.pe, 'none'); assert.match(info.filter, /drop-shadow/); assert.match(info.rot, /rotate\(/);
    const sizes = {};
    const fb = await t.frameBox();
    for (const z of [17, 16, 15, 14, 13, 12]) {
      if (z < 17) { await t.page.mouse.move(fb.x + 195, fb.y + 300); await t.page.mouse.wheel(0, 60); await sleep(600); } // 5 zmian zoomu < 5 s: pozycja pozostaje aktualna
      const r = await t.f().evaluate(() => { const s = document.querySelector('.nt-nav-arrow svg').getBoundingClientRect(), a = document.querySelector('.nt-nav-arrow').getBoundingClientRect(); return { w: parseFloat(getComputedStyle(document.querySelector('.nt-nav-arrow svg')).width), x: a.left + a.width / 2, y: a.top + a.height / 2 }; });
      sizes[z] = r.w;
      await t.shot('nav02a-strzalka-z' + z, { x: fb.x + r.x - 30, y: fb.y + r.y - 30, width: 60, height: 60 });
    }
    METRICS.strzalka_rozmiary = sizes; console.log('  rozmiary: ' + JSON.stringify(sizes) + ' ' + JSON.stringify(info));
    assert.deepEqual(sizes, { 17: 36, 16: 36, 15: 34, 14: 32, 13: 30, 12: 28 });
    await t.context.close();
  });

  // ---------- 10. Nagranie symulowanego przejazdu: prosta → rondo → prosta → postój → ruszenie ----------
  if (VIDEO) await check('NAV-02 A nagranie: przejazd z rondem i postojem (symulacja)', async () => {
    const t = await setup({ video: true }); await t.start();
    const v = 30 / 3.6, R = 18, w = v / R;
    const truth = (tt) => {
      if (tt < 6) return { e: -R, n: -v * (6 - tt), h: 0, v };
      const ra = Math.PI * 1.5; const tr = ra / w;
      if (tt < 6 + tr) { const a = w * (tt - 6); return { e: -R * Math.cos(a), n: R * Math.sin(a), h: (a * 180 / Math.PI) % 360, v }; }
      const t2 = tt - 6 - tr; const ex = { e: -R * Math.cos(ra), n: R * Math.sin(ra) }; // wyjazd na W
      if (t2 < 6) return { e: ex.e - v * t2, n: ex.n, h: 270, v };
      if (t2 < 14) return { e: ex.e - v * 6, n: ex.n, h: 270, v: 0 };
      return { e: ex.e - v * 6 - v * (t2 - 14), n: ex.n, h: 270, v };
    };
    const plan = steps(truth, Array.from({ length: 40 }, (_, i) => i ? 1000 : 300), { age: 300, noise: 0.4, seed: 3 });
    for (const p of plan) if (p.truth.v === 0) { p.speed = 0.05; p.heading = null; }
    await t.drive(plan); await sleep(800);
    const vid = t.page.video(); await t.context.close();
    if (vid) { const src = await vid.path(); fs.renameSync(src, path.join(VIDEO, 'nav02a-przejazd-rondo-postoj.webm')); }
  });

  finish();
  function finish() {
    if (process.env.METRICS_OUT) fs.writeFileSync(process.env.METRICS_OUT, JSON.stringify(METRICS, null, 1));
    assert.deepEqual(h.errors, [], 'błędy JavaScript: ' + JSON.stringify(h.errors));
    console.log('NAV-02 A' + (COMPARE ? ' (porównanie)' : '') + ': ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · obce hosty: ' + JSON.stringify(h.foreign));
    browser.close().then(() => process.exit(process.exitCode || 0));
  }
})();
