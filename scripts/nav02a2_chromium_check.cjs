#!/usr/bin/env node
// NAV-02A.2 / NAV-02A.2.1: aktualność pozycji (D-1; szara kropka #8a948f, kamera nie podąża za pozycją nieaktualną),
// regresja błędów z audytu (A: odczyt odrzucony, B: prędkość bez pomiaru), zmiana trybu jazda ↔ marsz przy celu,
// zamknięcie planera w nawigacji (I-1, D-3) — PRAWDZIWY index.html + planner.html (Chromium),
// Supabase i GPS podstawione. Przejazdy po geometrii trasy (jazda i marsz) oraz w pobliżu celu. Trasy testowe fikcyjne.
// Pomiary pozycji znacznika wyłącznie z DOM (warstwa mapy + znacznik), kalibracja na pierwszym pomiarze; zoom stały 17 (start NAV-02C).
// Zmienne: CHROME_PATH, LEAFLET_DIR, METRICS_OUT (JSON wyników macierzy D-1), ONLY (filtr), POOL (równoległe przebiegi macierzy, domyślnie 3),
// MATRIX=tryb,X,seria (jeden przebieg macierzy, np. jazda,10,B), DBG=1 (szczegóły pozycji w metrach — tylko trasy testowe).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');

const ONLY = process.env.ONLY || '';
const METRICS = {};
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


// ---------- geometria: trasy po łamanej, położenie po drodze s (m) ----------
const MPD = 111194.93;
const ROUTES = {
  jazda: { id: 'acc-d', name: 'Jazda Gnesta', mode: 'drive', pts: [[59.2, 17.50], [59.21, 17.53], [59.22, 17.56]], kmh: 90 },
  marsz: { id: 'acc-w', name: 'Marsz Gnesta', mode: 'walk', pts: [[59.2, 17.50], [59.2015, 17.5045], [59.203, 17.509]], kmh: 5 },
  // NAV-02A.2.1: zmiana trybu na ostatnim odcinku (cel na odcinku marszu / jazdy)
  jazda_marsz: { id: 'acc-dw', name: 'Jazda i marsz', legs: [{ mode: 'drive', pts: [[59.2, 17.50], [59.21, 17.53]] }, { mode: 'walk', pts: [[59.21, 17.53], [59.2108, 17.5315]] }], kmh: 18 },
  marsz_jazda: { id: 'acc-wd', name: 'Marsz i jazda', legs: [{ mode: 'walk', pts: [[59.2, 17.50], [59.2015, 17.5045]] }, { mode: 'drive', pts: [[59.2015, 17.5045], [59.2022, 17.506]] }], kmh: 18 }
};
for (const r of Object.values(ROUTES)) if (r.legs) r.pts = r.legs.reduce((a, l, i) => a.concat(i ? l.pts.slice(1) : l.pts), []);
function poly(pts) {
  const k = Math.cos(pts[0][0] * Math.PI / 180), xy = pts.map(([la, lo]) => [lo * MPD * k, la * MPD]);
  const segs = []; let tot = 0;
  for (let i = 1; i < xy.length; i++) { const l = Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]); segs.push({ a: xy[i - 1], b: xy[i], s0: tot, l }); tot += l; }
  const at = (s) => { s = Math.max(0, Math.min(tot, s)); const g = segs.find((x) => s <= x.s0 + x.l) || segs.at(-1); const f = (s - g.s0) / g.l;
    const x = g.a[0] + (g.b[0] - g.a[0]) * f, y = g.a[1] + (g.b[1] - g.a[1]) * f; return { lat: y / MPD, lon: x / (MPD * k), h: (Math.atan2(g.b[0] - g.a[0], g.b[1] - g.a[1]) * 180 / Math.PI + 360) % 360, x, y }; };
  return { tot, at, k };
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  async function setup(kind = 'jazda', { w = 390, h: hh = 844 } = {}) {
    const route = ROUTES[kind];
    const { context, page } = await h.newApp({ viewport: { width: w, height: hh }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    await context.addInitScript(FAKE_DEVICE);
    await context.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ status: 404, body: '' }));
    await h.signIn(page, A);
    // NAV-02B.1: pomiary tego testu liczone są w układzie z północą u góry (obrót: nav02b1_chromium_check.cjs).
    await page.evaluate(([a, r]) => {
      localStorage.setItem('nt-account-edit-preview-20261204:nt-nav-orientation-v1', '{"drive":"north","walk":"north"}');
      const M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
      const legs = r.legs || [{ mode: r.mode, pts: r.pts }];
      let t = M.renameTrip(M.emptyTrip(), r.name);
      t = M.add(t, { lat: legs[0].pts[0][0], lon: legs[0].pts[0][1], name: 'Start', kind: 'start', mode: 'none' });
      legs.forEach((l, i) => { const e = l.pts.at(-1); t = M.add(t, { lat: e[0], lon: e[1], name: i === legs.length - 1 ? 'Cel' : 'Zmiana', kind: i === legs.length - 1 ? 'parking' : 'stop', mode: l.mode }); });
      const routes = {};
      R.displaySegments(t, {}).forEach((s, i) => { const l = legs[i]; routes[s.key] = { key: s.key, mode: s.mode, status: 'routed', legalAccess: 'unverified', points: [s.from, ...l.pts.slice(1, -1).map(([la, lo]) => ({ lat: la, lon: lo })), s.to], km: 1 }; });
      window.__ntFake.routes[a] = [{ id: r.id, name: r.name, versionBase: r.id, versionNumber: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', data: I.pack(t, routes), manualGaps: [] }];
    }, [A.id, route]);
    const mainBefore = await page.evaluate(() => window.NTMainViewport.read());
    const f = () => h.plannerFrame(page);
    await h.openPanel(page);
    const sel = '#nt-library-layer .lp__more[aria-label="Otwórz ' + route.name + '"]';
    await page.waitForSelector(sel); await page.locator(sel).first().click();
    const end = Date.now() + 20000; while (Date.now() < end) { const st = await h.plannerState(page); if (st && st.routeId === route.id && st.preview) break; await sleep(80); }
    await f().evaluate(() => { window.confirm = () => true; const t = document.getElementById('save-toast'); if (t) t.hidden = true; if (innerWidth <= 800 && document.getElementById('planner-sheet').dataset.sheet !== 'expanded') document.getElementById('sheet-handle').click(); });
    await sleep(350);
    const mainOpen = await page.evaluate(() => window.NTMainViewport.read());
    const P = poly(route.pts), v = route.kmh / 3.6;
    const emit = (s, age, { acc = 5, off = 0, speed } = {}) => { const p = P.at(s), lat = p.lat + off / MPD; return f().evaluate(([a, b, c, d, hd, sp]) => window.__emit(a, b, d, c, hd, sp), [lat, p.lon, age, acc, speed === null ? null : p.h, speed === undefined ? v : speed]); };
    const nav = () => f().evaluate(() => window.NTPlannerNavState());
    // Sonda DOM: rodzaj znacznika, położenie w warstwie mapy (px), położenie na ekranie względem środka mapy, panel.
    const probe = () => f().evaluate(() => {
      const pane = document.querySelector('.leaflet-map-pane'), pp = pane._leaflet_pos || { x: 0, y: 0 }, mr = document.getElementById('map').getBoundingClientRect();
      const pick = [['strzałka', '.nt-nav-arrow'], ['szara', '.nt-nav-position-stale'], ['niebieska', '.nt-nav-position-live:not(.nt-nav-arrow)']];
      let kind = 'brak', el = null; for (const [k, q] of pick) { const e = document.querySelector(q); if (e) { kind = k; el = e; break; } }
      // NAV-02A.2.1: kolor znacznika z DOM (wypełnienie kółka SVG; strzałka: główny kształt) i widoczność (Leaflet nie rysuje kółka poza obszarem mapy: d = 'M0 0')
      const fill = !el ? null : el.tagName === 'path' ? el.getAttribute('fill') : (el.querySelector('path:nth-of-type(2)')?.getAttribute('fill') || null);
      const drawn = !el ? false : el.tagName === 'path' ? el.getAttribute('d') !== 'M0 0' : true;
      const shown = document.querySelectorAll('.nt-nav-position').length;
      let lx = null, ly = null, cx = null, cy = null, ax = null, ay = null;
      // kotwica: znacznik startu trasy (stałe współrzędne) — przesunięcie znacznika pozycji względem niej nie zależy od układu pikseli mapy
      const pin = document.querySelector('.leaflet-marker-pane [title^="1. "]'), pr = pin && pin.getBoundingClientRect();
      if (el) { const b = el.getBoundingClientRect(); const sx = b.left + b.width / 2 - mr.left, sy = b.top + b.height / 2 - mr.top; lx = sx - pp.x; ly = sy - pp.y; cx = sx - mr.width / 2; cy = sy - mr.height / 2;
        if (pr) { ax = b.left + b.width / 2 - (pr.left + pr.width / 2); ay = b.top + b.height / 2 - (pr.bottom); } }
      const panel = document.querySelector('.nt-nav-panel'), s = window.NTPlannerNavState();
      return { kind, fill, drawn, shown, acc: !!document.querySelector('.nt-nav-position-accuracy'), lx, ly, cx, cy, ax, ay, pin: !!pin, px: pp.x, py: pp.y, state: panel && panel.dataset.state, status: document.querySelector('.nt-nav-status-text')?.textContent || '', time: document.querySelector('.nt-nav-time')?.textContent || '',
        phase: s.phase, position: s.position, recenter: s.recenter, watching: s.watching, zoom: window.__zoomProbe ? window.__zoomProbe() : null };
    });
    return { context, page, f, P, v, route, emit, nav, probe, mainBefore, mainOpen, start: async () => { await f().click('#nt-nav-start', { timeout: 15000 }); await sleep(150); }, end: () => f().click('#nt-nav-end') };
  }
  const MPP = (lat) => 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, 17);
  // Przeliczenie położenia znacznika (px warstwy) na metry względem punktu kalibracji (pierwszy pomiar = przeskok).
  // Kotwica: znacznik startu trasy (niezależna od przesunięć układu pikseli Leaflet przy długim przejeździe).
const geo = (t, cal, p) => ({ x: cal.p.x + (p.ax - cal.ax) * MPP(cal.p.lat), y: cal.p.y - (p.ay - cal.ay) * MPP(cal.p.lat) });

  // ---------- 1. D-1: macierz opóźnień 5/10/15/25/31 s × jazda/marsz × seria A/B, po geometrii trasy ----------
  const LIMIT = { jazda: 5, marsz: 15 };
  const RESULTS = [];
  async function matrixRun(kind, X, series) {
    const t = await setup(kind); await t.start();
    const s0 = kind === 'jazda' ? 1500 : 150, sAt = (sec) => s0 + t.v * sec;
    const T0 = Date.now(), at = (sec) => sleep(Math.max(0, T0 + sec * 1000 - Date.now()));
    const lastFresh = 5, measAt = series === 'A' ? 8 : 6 + 40 - X, deliverAt = series === 'A' ? measAt + X : 46;
    let cal = null;
    for (let k = 0; k <= lastFresh; k++) { await at(k); await t.emit(sAt(k - 0.3), 300); if (k === 0) { await sleep(120); const p = await t.probe(); cal = { ax: p.ax, ay: p.ay, p: t.P.at(sAt(-0.3)) }; assert.ok(p.pin, 'kotwica (znacznik startu) w DOM'); } }
    await at(deliverAt - 0.15); const pre = await t.probe();
    await at(deliverAt); await t.emit(sAt(measAt), X * 1000);
    await at(deliverAt + 0.6); const p1 = await t.probe();
    await at(deliverAt + 1.2); await t.emit(sAt(deliverAt + 1.2 - 0.3), 300);
    await at(deliverAt + 1.9); const p2 = await t.probe();
    const silence = deliverAt - (lastFresh - 0.3);
    const exp = { pre: silence > 30 ? 'utrata' : silence > LIMIT[kind] ? 'nieaktualna' : 'live', acceptedAged: X <= 30 && X > LIMIT[kind], accepted: X <= 30 };
    const truthNow = t.P.at(sAt(deliverAt + 0.6)), d1 = p1.ax === null ? null : geo(t, cal, p1), meas = t.P.at(sAt(measAt));
    const r = { seria: series, tryb: kind, opóźnienie_s: X, cisza_s: +silence.toFixed(1), przed: pre.kind + '/' + pre.state, po_pomiarze: p1.kind + (p1.acc ? '+koło' : '') + '/' + p1.state, kolor: p1.fill, widoczna: p1.drawn, status: p1.status,
      błąd_m: d1 ? Math.round(dist(truthNow, d1)) : null, od_pomiaru_m: d1 ? Math.round(dist(meas, d1)) : null, kamera_przesunięta_px: Math.round(Math.hypot(p1.px - pre.px, p1.py - pre.py)),
      po_świeżym: p2.kind + '/' + p2.state, kolor_po_świeżym: p2.fill, środek_po_świeżym_px: p2.cx === null ? null : +Math.hypot(p2.cx, p2.cy).toFixed(1), recenter: p2.recenter };
    if (process.env.DBG) { const dp = pre.ax === null ? null : geo(t, cal, pre), last = t.P.at(sAt(lastFresh - 0.3)); const d2 = geo(t, cal, p2), tr2 = t.P.at(sAt(deliverAt + 1.2 - 0.3)); console.log('  dbg2', JSON.stringify({ err2: Math.round(dist(tr2, d2)), p1, p2 })); console.log('  dbg', JSON.stringify({ d1, dpre: dp, meas: { x: meas.x, y: meas.y }, last: { x: last.x, y: last.y }, cal })); }
    RESULTS.push(r); console.log('  ' + JSON.stringify(r));
    // asercje
    const GREY = '#8a948f';
    if (exp.pre === 'utrata') { assert.equal(pre.kind, 'szara', 'utrata > 30 s'); assert.equal(pre.fill, GREY); assert.equal(pre.state, 'noSignal'); }
    else if (exp.pre === 'nieaktualna') { assert.equal(pre.kind, 'szara'); assert.equal(pre.fill, GREY); assert.equal(pre.acc, false); assert.equal(pre.shown, 1, 'tylko szara kropka'); assert.equal(pre.state, 'aged'); assert.match(pre.status, /^Pozycja sprzed \d+ s$/); }
    else assert.ok(['strzałka', 'niebieska'].includes(pre.kind), 'pozycja aktualna przed pomiarem: ' + pre.kind);
    if (!exp.accepted) { assert.equal(p1.kind, pre.kind, 'pomiar > 30 s odrzucony'); assert.equal(r.kamera_przesunięta_px, 0); }
    else if (X === LIMIT[kind]) { assert.ok(['szara', 'strzałka', 'niebieska'].includes(p1.kind), 'granica limitu (wiek = limit ± ms): oba wyniki dopuszczalne; reguła „>” sprawdzana w nav02a2.test.mjs'); }
    else if (exp.acceptedAged) {
      assert.equal(p1.kind, 'szara', 'pomiar opóźniony = szara kropka'); assert.equal(p1.fill, GREY, 'kolor #8a948f'); assert.equal(p1.acc, false, 'bez koła dokładności'); assert.equal(p1.shown, 1, 'bez strzałki');
      assert.equal(p1.state, 'aged'); assert.match(p1.status, /^Pozycja sprzed \d+ s$/); assert.equal(p1.time, '', 'bez prognozy czasu');
      assert.equal(r.kamera_przesunięta_px, 0, 'NAV-02A.2.1 D: kamera nie przeskakuje do pozycji nieaktualnej');
      if (p1.drawn) assert.ok(r.od_pomiaru_m <= 3, 'szara kropka w miejscu pomiaru opóźnionego: ' + r.od_pomiaru_m);
    } else { assert.ok(['strzałka', 'niebieska'].includes(p1.kind)); assert.notEqual(p1.state, 'aged'); assert.ok(r.od_pomiaru_m <= 3); }
    assert.ok(['strzałka', 'niebieska'].includes(p2.kind), 'świeży pomiar przywraca zwykły znacznik'); assert.notEqual(p2.state, 'aged'); assert.equal(p2.recenter, false);
    assert.ok(p2.kind === 'strzałka' ? p2.fill === '#70D5FF' : p2.fill === '#2f80ed', 'kolor pozycji aktualnej: ' + p2.fill);
    assert.ok(r.środek_po_świeżym_px <= 3, 'kamera wraca na pozycję (centrowanie włączone): ' + r.środek_po_świeżym_px);
    assert.equal(p2.phase, 'active');
    await t.end(); await t.context.close();
  }
  if (!ONLY || 'D-1 macierz'.includes(ONLY) || ONLY.includes('D-1 macierz')) {
    const jobs = []; for (const series of ['A', 'B']) for (const kind of ['jazda', 'marsz']) for (const X of [5, 10, 15, 25, 31]) jobs.push([kind, X, series]);
    if (process.env.MATRIX) { const [k, x, se] = process.env.MATRIX.split(','); jobs.splice(0, jobs.length, [k, +x, se]); }
    let i = 0; const pool = +(process.env.POOL || 3);
    await Promise.all(Array.from({ length: pool }, async () => { while (i < jobs.length) { const j = jobs[i++]; await check('D-1 macierz ' + j[2] + ' ' + j[0] + ' opóźnienie ' + j[1] + ' s', () => matrixRun(...j)); } }));
    if (process.env.METRICS_OUT) fs.writeFileSync(process.env.METRICS_OUT, JSON.stringify(RESULTS, null, 1));
  }

  // ---------- 2. D-1: w pobliżu celu — pomiar nieaktualny nie potwierdza dotarcia ----------
  for (const [kind, age] of [['jazda', 8000], ['jazda', 29000], ['marsz', 20000]]) {
    await check('D-1 cel (' + kind + ', pomiar sprzed ' + age / 1000 + ' s w punkcie celu): brak dotarcia i brak zakończenia; świeży pomiar w celu → dotarcie', async () => {
      const t = await setup(kind); await t.start();
      const sEnd = t.P.tot;
      for (let k = 0; k < 6; k++) { await t.emit(sEnd - 200 + k * (kind === 'jazda' ? 25 : 14), 300); await sleep(1000); } // ostatni świeży pomiar ≥ 70 m przed celem
      const before = await t.probe();
      // cisza dłuższa niż wiek pomiaru: pomiar opóźniony jest nowszy niż ostatni świeży (inaczej silnik odrzuca kolejność)
      await sleep(age + 1000);
      const quiet = await t.probe();
      await t.emit(sEnd, age); await sleep(700);
      const mid = await t.probe(), st = await t.nav();
      const m = { przed: before.kind + '/' + before.state + '/' + before.status, cisza: quiet.kind + '/' + quiet.state, po: mid.kind + '/' + mid.state, faza: st.phase, gps: st.watching, znacznik_przesunięty_px: Math.round(Math.hypot(mid.lx - quiet.lx, mid.ly - quiet.ly)) };
      console.log('  ' + JSON.stringify(m));
      assert.notEqual(mid.state, 'arrived', 'nieaktualny pomiar nie potwierdza celu'); assert.equal(st.phase, 'active'); assert.equal(st.watching, true, 'GPS działa dalej');
      assert.equal(m.znacznik_przesunięty_px, 0, 'pomiar nieaktualny w promieniu celu pominięty');
      await t.emit(sEnd, 300); await sleep(700);
      const fin = await t.probe(), st2 = await t.nav(); m.po_świeżym = fin.state + '/' + st2.phase + '/gps:' + st2.watching; console.log('  ' + JSON.stringify(m));
      assert.equal(fin.state, 'arrived'); assert.equal(st2.watching, false);
      await t.end(); await t.context.close();
    });
  }
  await check('D-1 cel: pomiar opóźniony POZA promieniem celu trafia do silnika (przygaszony), dotarcie dopiero ze świeżego pomiaru', async () => {
    const t = await setup('jazda'); await t.start();
    const sEnd = t.P.tot;
    for (let k = 0; k < 5; k++) { await t.emit(sEnd - 400 + k * 25, 300); await sleep(1000); }
    await sleep(8000); await t.emit(sEnd - 120, 7000); await sleep(600);
    const a = await t.probe(); console.log('  ' + JSON.stringify({ kind: a.kind, fill: a.fill, state: a.state, status: a.status })); assert.equal(a.kind, 'szara'); assert.equal(a.fill, '#8a948f'); assert.equal(a.state, 'aged');
    await t.emit(sEnd - 5, 300); await sleep(700);
    const b = await t.probe(); assert.equal(b.state, 'arrived');
    await t.end(); await t.context.close();
  });

  // ---------- 3. D-1: odzyskanie sygnału respektuje ręczne wyłączenie centrowania ----------
  for (const gap of [8, 35]) {
    await check('D-1 odzyskanie po ' + gap + ' s z ręcznie wyłączonym centrowaniem: kamera stoi, „Wróć do pozycji” widoczne; po kliknięciu centrowanie', async () => {
      const t = await setup('jazda'); await t.start();
      const c = await t.context.newCDPSession(t.page), fb = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
      const s0 = 1500; for (let k = 0; k < 4; k++) { await t.emit(s0 + k * 25, 300); await sleep(1000); }
      const x = fb.x + 150, y = fb.y + 330;
      await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let k = 1; k <= 6; k++) { await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 12 * k, y: y + 5 * k }] }); await sleep(16); }
      await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(1500);
      const a = await t.probe(); assert.equal(a.recenter, true);
      await sleep(gap * 1000);
      const lost = await t.probe(); assert.equal(lost.kind, 'szara'); assert.equal(lost.fill, '#8a948f'); assert.equal(lost.state, gap > 30 ? 'noSignal' : 'aged');
      await t.emit(s0 + (3 + gap + 1.5) * 25, 300); await sleep(900);
      const b = await t.probe();
      const m = { przed: lost.kind, po: b.kind + '/' + b.state, recenter: b.recenter, kamera_px: Math.round(Math.hypot(b.px - lost.px, b.py - lost.py)), przycisk: await t.f().evaluate(() => !document.getElementById('nt-nav-recenter').hidden) };
      console.log('  ' + JSON.stringify(m));
      assert.equal(b.recenter, true, 'centrowanie pozostaje wyłączone'); assert.equal(m.kamera_px, 0, 'kamera nie wraca sama'); assert.equal(m.przycisk, true);
      await t.f().click('#nt-nav-recenter'); await sleep(500);
      const r = await t.probe(); assert.equal(r.recenter, false); assert.ok(Math.hypot(r.cx, r.cy) <= 3);
      await t.end(); await t.context.close();
    });
  }

  // ---------- 3b. NAV-02A.2.1: regresja A i B, kamera przy pomiarze opóźnionym, zmiana trybu przy celu ----------
  const GREY = '#8a948f';
  await check('NAV-02A.2.1 A: odczyt odrzucony (dokładność 120 m, prędkość 1 m/s) w stanie nieaktualnym — szara kropka i „Pozycja sprzed X s” bez zmian, kamera stoi', async () => {
    const t = await setup('jazda'); await t.start();
    for (let k = 0; k < 4; k++) { await t.emit(1500 + k * 25, 300); await sleep(1000); }
    await sleep(6500); const a = await t.probe();
    assert.equal(a.kind, 'szara'); assert.equal(a.fill, GREY); assert.equal(a.state, 'aged');
    await t.emit(1500 + 3 * 25 + 150, 0, { acc: 120, speed: 1 }); await sleep(700);
    const b = await t.probe(); await sleep(2500); const c = await t.probe();
    const m = { przed: a.kind + '/' + a.state, po: b.kind + '/' + b.state, później: c.kind + '/' + c.state, kamera_px: Math.round(Math.hypot(b.px - a.px, b.py - a.py)), znacznik_px: Math.round(Math.hypot(b.ax - a.ax, b.ay - a.ay)) };
    console.log('  ' + JSON.stringify(m));
    assert.equal(b.kind, 'szara'); assert.equal(b.fill, GREY); assert.equal(b.state, 'aged'); assert.equal(c.state, 'aged'); assert.equal(b.position, 'aged');
    assert.equal(m.kamera_px, 0); assert.equal(m.znacznik_px, 0);
    await t.end(); await t.context.close();
  });
  await check('NAV-02A.2.1 B: poza trasą pomiar z prędkością 1 m/s, potem pomiary bez prędkości — po 6 s szara kropka „Pozycja sprzed 6 s” (limit 5 s)', async () => {
    const t = await setup('jazda'); await t.start();
    await t.emit(1500, 300, { off: 600, speed: 1 }); await sleep(1000);
    for (let k = 1; k < 5; k++) { await t.emit(1500 + k * 2, 300, { off: 600, speed: null }); await sleep(1000); }
    const a = await t.probe(); assert.equal(a.state, 'offRoute');
    await sleep(5600); const b = await t.probe();
    console.log('  ' + JSON.stringify({ przed: a.kind + '/' + a.state, po: b.kind + '/' + b.state, status: b.status, kolor: b.fill }));
    assert.equal(b.kind, 'szara'); assert.equal(b.fill, GREY); assert.equal(b.state, 'aged'); assert.match(b.status, /^Pozycja sprzed [67] s$/);
    await t.end(); await t.context.close();
  });
  await check('NAV-02A.2.1 D: opóźniony pierwszy pomiar sesji — szara kropka, widok trasy bez zmian; świeży pomiar → kamera na pozycji', async () => {
    const t = await setup('jazda'); await t.start(); await sleep(300);
    const a = await t.probe();
    await t.emit(1500, 8000); await sleep(800); const b = await t.probe();
    const m = { po: b.kind + '/' + b.state, kolor: b.fill, kamera_px: Math.round(Math.hypot(b.px - a.px, b.py - a.py)) };
    await t.emit(1525, 300); await sleep(900); const c = await t.probe(); m.po_świeżym = c.kind + '/' + c.state; m.środek_px = +Math.hypot(c.cx, c.cy).toFixed(1);
    console.log('  ' + JSON.stringify(m));
    assert.equal(b.kind, 'szara'); assert.equal(b.fill, GREY); assert.equal(b.state, 'aged'); assert.equal(m.kamera_px, 0, 'kamera nie przeskakuje');
    assert.ok(['strzałka', 'niebieska'].includes(c.kind)); assert.ok(m.środek_px <= 3, 'kamera na świeżej pozycji');
    await t.end(); await t.context.close();
  });
  for (const [name, age, expectArrive] of [['marsz_jazda', 10000, false], ['jazda_marsz', 20000, false], ['jazda_marsz', 10000, true]]) {
    await check('NAV-02A.2.1 zmiana trybu przy celu (' + name + ', pomiar sprzed ' + age / 1000 + ' s w celu): ' + (expectArrive ? 'dotarcie zgodne z limitem odcinka celu (marsz 15 s)' : 'brak dotarcia i brak zakończenia; świeży pomiar → dotarcie'), async () => {
      const t = await setup(name); await t.start();
      const tot = t.P.tot, legEnd = (() => { const r = ROUTES[name], l0 = poly(r.legs[0].pts); return l0.tot; })();
      // świeże pomiary: marsz → jazda — ostatni przyjęty na odcinku MARSZU (limit 15 s), cel na odcinku jazdy (limit 5 s);
      // jazda → marsz — ostatni przyjęty na początku odcinka marszu (~40 m przed celem)
      const from = Math.max(0, legEnd - 70), to = name === 'marsz_jazda' ? legEnd - 10 : tot - 40;
      for (let k = 0; k <= 6; k++) { await t.emit(from + (to - from) * k / 6, 300, { speed: null }); await sleep(900); }
      const st0 = await t.probe();
      await sleep(age + 2000);
      const quiet = await t.probe();
      await t.emit(tot, age, { speed: null }); await sleep(800);
      const mid = await t.probe(), nv = await t.nav();
      const m = { przed: st0.kind + '/' + st0.state, cisza: quiet.kind + '/' + quiet.state, po: mid.kind + '/' + mid.state, faza: nv.phase, gps: nv.watching };
      console.log('  ' + JSON.stringify(m));
      if (expectArrive) { assert.equal(mid.state, 'arrived'); }
      else {
        assert.notEqual(mid.state, 'arrived', 'nieaktualny pomiar nie potwierdza celu'); assert.equal(nv.phase, 'active'); assert.equal(nv.watching, true);
        assert.equal(Math.round(Math.hypot(mid.ax - quiet.ax, mid.ay - quiet.ay)), 0, 'pomiar pominięty');
        await t.emit(tot, 300, { speed: null }); await sleep(800); assert.equal((await t.probe()).state, 'arrived');
      }
      await t.end().catch(() => {}); await t.context.close();
    });
  }

  // ---------- 4. I-1 i D-3: zamknięcie planera w nawigacji ----------
  const near = (a, b) => Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lon - b.lon) < 1e-9 && a.zoom === b.zoom;
  const overlayHidden = (t) => t.page.evaluate(() => document.getElementById('nt-integrated-route-overlay').hidden);
  await check('I-1 zamknięcie planera podczas aktywnej nawigacji: mapa główna zachowuje wcześniejszy widok (bez pozycji GPS)', async () => {
    const t = await setup('jazda'); await t.start();
    await t.f().evaluate(() => window.__emit(59.25, 17.6, 5, 0, null, 0)); await sleep(1200); // pozycja 3–5 km od trasy
    await t.page.click('#nt-close-planner-btn'); await sleep(700);
    const v = await t.page.evaluate(() => window.NTMainViewport.read());
    const m = { zamknięty: await overlayHidden(t), widok_bez_zmian: near(v, t.mainOpen), odległość_od_GPS_m: Math.round(Math.hypot((v.lat - 59.25) * MPD, (v.lon - 17.6) * MPD * Math.cos(59.25 * Math.PI / 180))) };
    console.log('  ' + JSON.stringify(m));
    assert.equal(m.zamknięty, true); assert.equal(m.widok_bez_zmian, true); assert.ok(m.odległość_od_GPS_m > 1000);
    const st = await t.nav(); assert.equal(st.phase, 'idle'); assert.equal(st.watching, false);
    // ponowne otwarcie planera: widok z mapy głównej, nie z GPS
    await t.page.click('#nt-open-planner-btn'); await sleep(900);
    const pv = await t.f().evaluate(() => window.NTPlannerViewport.read());
    assert.ok(pv && Math.hypot((pv.lat - 59.25) * MPD, (pv.lon - 17.6) * MPD * 0.51) > 1000, 'planer po ponownym otwarciu bez widoku z GPS');
    await t.context.close();
  });
  await check('I-1 zamknięcie planera po dotarciu do celu (panel „Dotarłeś do celu”): mapa główna zachowuje wcześniejszy widok', async () => {
    const t = await setup('jazda'); await t.start();
    const sEnd = t.P.tot; for (let k = 0; k < 6; k++) { await t.emit(sEnd - 125 + k * 25, 300); await sleep(900); }
    assert.equal((await t.probe()).state, 'arrived');
    await t.page.click('#nt-close-planner-btn'); await sleep(700);
    const v = await t.page.evaluate(() => window.NTMainViewport.read());
    assert.equal(await overlayHidden(t), true); assert.equal(near(v, t.mainOpen), true);
    await t.context.close();
  });
  await check('I-1 „Zakończ” (trasa ważna) i zamknięcie: widok trasy przekazany mapie głównej, nie pozycja GPS', async () => {
    const t = await setup('jazda'); await t.start();
    await t.f().evaluate(() => window.__emit(59.25, 17.6, 5, 0, null, 0)); await sleep(1200);
    await t.end(); await sleep(500);
    await t.page.click('#nt-close-planner-btn'); await sleep(700);
    const v = await t.page.evaluate(() => window.NTMainViewport.read());
    const dGps = Math.hypot((v.lat - 59.25) * MPD, (v.lon - 17.6) * MPD * Math.cos(59.25 * Math.PI / 180)), dRoute = Math.hypot((v.lat - 59.21) * MPD, (v.lon - 17.53) * MPD * Math.cos(59.21 * Math.PI / 180));
    console.log('  ' + JSON.stringify({ odległość_od_GPS_m: Math.round(dGps), od_środka_trasy_m: Math.round(dRoute), zoom: v.zoom }));
    assert.equal(await overlayHidden(t), true); assert.ok(dRoute < 1500 && dGps > 3000, 'widok trasy');
    await t.context.close();
  });
  await check('D-3 odmowa zamknięcia planera (otwarte okno) nie kończy nawigacji; zamknięcie po zamknięciu okna kończy', async () => {
    const t = await setup('jazda'); await t.start();
    await t.emit(1500, 300); await sleep(900);
    await t.f().evaluate(() => document.getElementById('nt-insert-point-dialog').showModal());
    await t.page.click('#nt-close-planner-btn'); await sleep(600);
    const a = await t.nav(), ov1 = await overlayHidden(t);
    console.log('  ' + JSON.stringify({ planer_zamknięty: ov1, faza: a.phase, gps: a.watching, tryb: a.mode }));
    assert.equal(ov1, false, 'zamknięcie odrzucone'); assert.equal(a.phase, 'active'); assert.equal(a.watching, true); assert.equal(a.mode, true);
    await t.emit(1525, 300); await sleep(700); assert.ok(['strzałka', 'niebieska'].includes((await t.probe()).kind), 'nawigacja działa dalej');
    await t.f().evaluate(() => document.getElementById('nt-insert-point-dialog').close());
    await t.page.click('#nt-close-planner-btn'); await sleep(700);
    const b = await t.nav(); assert.equal(await overlayHidden(t), true); assert.equal(b.phase, 'idle'); assert.equal(b.watching, false);
    await t.context.close();
  });

  console.log('NAV-02A.2: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · błędy JS: ' + JSON.stringify(h.errors) + ' · obce hosty: ' + JSON.stringify(h.foreign));
  assert.deepEqual(h.errors, []);
  browser.close().then(() => process.exit(process.exitCode || 0));
})();
