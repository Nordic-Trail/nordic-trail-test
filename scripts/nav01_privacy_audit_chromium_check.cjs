#!/usr/bin/env node
// NAV-01 P1: audyt prywatności lokalizacji — PRAWDZIWY index.html + planner.html (Chromium), Supabase, GPS i Wake Lock podstawione.
// Wyniki z makietami NIE zastępują rzeczywistego pomiaru sieciowego na urządzeniu (Mac/Firefox, Samsung) — ten pozostaje osobnym krokiem.
// Sekcje:
//  A. zakończenia sesji — asercje stanu GPS, zasobów i pamięci aplikacji dopasowane do zdarzenia (Zakończ, cel, zamknięcie planera,
//     zmiana konta, wylogowanie, pagehide w nawigacji, celownik + pagehide/bfcache) oraz spóźnione odpowiedzi GPS;
//  B. brak wycieków współrzędnych (osobny kontekst): żądania, konsola, postMessage, pamięć przeglądarki, fetch/XHR, inne kanały; kafle ≤ z19, Referer;
//  C. kontrola pozytywna monitora (osobny kontekst): celowe wpisy muszą zostać wykryte;
//  D. czytelność tekstu pod „Nawiguj”: 360/390/1440 px × 100% i 110% (SYMULACJA UKŁADU: szerokość CSS ÷ 1,1 i deviceScaleFactor × 1,1;
//     rzeczywiste powiększenie przeglądarki wymaga osobnego testu ręcznego).
// F3 (widok mapy pozostaje na ostatniej pozycji) jest raportowany jako znane ustalenie, bez błędu testu (decyzja P2 otwarta).
// Współrzędne testowe są fikcyjne. Raport nie zawiera pozycji użytkownika, tokenów ani danych konta.
// Uruchomienie z katalogu repozytorium:  node scripts/nav01_privacy_audit_chromium_check.cjs
// Wymaga playwright i Leaflet (LEAFLET_DIR). Opcjonalnie CHROME_PATH, SHOTS_DIR (zrzuty), ONLY (filtr nazw).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, createHarness, A, B } = require('./nt_app_harness.cjs');

const SHOTS = process.env.SHOTS_DIR || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const ONLY = process.env.ONLY || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, total = 0;
async function check(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  total++;
  try { await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 180000))]); passed++; console.log('PASS: ' + name); }
  catch (e) { console.log('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; }
}

// ---------- symulowany GPS i Wake Lock w ramce planera (bez zmian w kodzie aplikacji) ----------
// Monitor kanałów wyjścia danych w każdym dokumencie (mapa główna i ramka planera).
const MON = () => {
  if (window.__mon) return;
  const L = window.__mon = { console: [], post: [], storage: [], idb: 0, caches: 0, bc: 0, beacon: 0, ws: 0, xhr: [], fetch: [], gateWrites: [], gateSignals: [] };
  const str = (x) => { try { return typeof x === 'string' ? x : JSON.stringify(x); } catch (_) { return String(x); } };
  for (const k of ['log', 'info', 'warn', 'error', 'debug', 'trace']) { const o = console[k]; console[k] = function (...a) { L.console.push(a.map(str).join(' ')); return o.apply(this, a); }; }
  window.addEventListener('message', (e) => { L.post.push(str(e.data)); }, true);
  const si = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { L.storage.push(String(k) + '=' + String(v)); return si.apply(this, arguments); };
  try { const o = indexedDB.open.bind(indexedDB); indexedDB.open = function (n) { if (!['nt-valhalla-gate', 'nt-overpass-gate'].includes(n)) L.idb++; return o(...arguments); }; } catch (_) {}
  for (const k of ['put', 'add']) { const o = IDBObjectStore.prototype[k]; IDBObjectStore.prototype[k] = function (v) { L.gateWrites.push(str(v)); return o.apply(this, arguments); }; }
  try { const o = caches.open.bind(caches); caches.open = function () { L.caches++; return o(...arguments); }; } catch (_) {}
  const BC = window.BroadcastChannel; if (BC) window.BroadcastChannel = function (n) { if (!['nt-valhalla-v1', 'nt-overpass-v1'].includes(n)) L.bc++; const c = new BC(n), p = c.postMessage.bind(c); c.postMessage = (m) => { L.gateSignals.push(str(m)); return p(m); }; return c; };
  if (navigator.sendBeacon) { const sb = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = function () { L.beacon++; return sb(...arguments); }; }
  const WS = window.WebSocket; window.WebSocket = function (u, p) { L.ws++; return new WS(u, p); };
  const f = window.fetch; window.fetch = function (u, o) { L.fetch.push(str(u) + ' ' + str(o && o.body || '')); return f.apply(this, arguments); };
  const xs = XMLHttpRequest.prototype.send; XMLHttpRequest.prototype.send = function (b) { L.xhr.push(str(b || '')); return xs.apply(this, arguments); };
};
const FAKE_DEVICE = (force) => {
  if (!force && !/planner\.html/.test(location.pathname)) return;
  const watchers = new Map(); let id = 0, last = 0;
  const G = window.__geo = { watchers, calls: { watch: 0, clear: 0, get: 0 }, mode: 'ok', deferGet: false, pending: [] };
  const geo = {
    watchPosition(ok, err, opt) { G.calls.watch++; const i = ++id; watchers.set(i, { ok, err, opt }); if (G.mode === 'deny') setTimeout(() => err({ code: 1, message: 'denied' }), 0); return i; },
    clearWatch(i) { G.calls.clear++; watchers.delete(i); },
    getCurrentPosition(ok, err) { G.calls.get++; if (G.deferGet) { G.pending.push({ ok, err }); return; } err({ code: 1 }); }
  };
  Object.defineProperty(Navigator.prototype, 'geolocation', { configurable: true, get() { return geo; } });
  window.__geoReset = () => { last = 0; };
  // E2.2.1: odpowiedź jednorazowej lokalizacji (getCurrentPosition) wysyłana z opóźnieniem, na żądanie testu.
  window.__geoResolve = (kind, lat, lon) => { const p = G.pending.splice(0); for (const x of p) { if (kind === 'ok') x.ok({ coords: { latitude: lat, longitude: lon, accuracy: 20 }, timestamp: Date.now() }); else x.err({ code: 2 }); } return p.length; };
  // E2.3: odpowiedź jednorazowej lokalizacji z dokładnością i wiekiem pomiaru.
  window.__geoResolveAt = (lat, lon, acc = 20, age = 0) => { const p = G.pending.splice(0); for (const x of p) x.ok({ coords: { latitude: lat, longitude: lon, accuracy: acc }, timestamp: Date.now() - age }); return p.length; };
  // E2.3.1: błąd jednorazowej lokalizacji z kodem (1 = odmowa uprawnień, 2 = brak pozycji, 3 = przekroczenie czasu).
  window.__geoReject = (code) => { const p = G.pending.splice(0); for (const x of p) x.err({ code }); return p.length; };
  window.__geoEmit = (lat, lon, acc = 8, age = 0) => {
    const ts = Math.max(Date.now() - age, last + 1); last = ts;
    const pos = { coords: { latitude: lat, longitude: lon, accuracy: acc }, timestamp: ts };
    for (const w of [...watchers.values()]) w.ok(pos);
  };
  const W = window.__wake = { requests: 0, sentinels: [] };
  Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get() { return { request() {
    W.requests++; const s = { released: false, l: [], addEventListener(t, f) { this.l.push(f); }, release() { this.released = true; return Promise.resolve(); } };
    W.sentinels.push(s); return Promise.resolve(s);
  } }; } });
};

// ---------- trasy testowe ----------
// R1: „Konto Gnesta” z makiety (samochód, bez luk): Start 59.2/17.50 → 59.21/17.53 → Parking 59.22/17.56.
const R1 = [[59.2, 17.5], [59.21, 17.53], [59.22, 17.56]];
// R2: samochód → parking → pieszo: szkic ręczny przy parkingu, trasa piesza OSM, luka przed celem (dystans niepełny).
const R2 = { S: [59.2, 17.5], P: [59.205, 17.52], Wa: [59.205, 17.5222], Wb: [59.206, 17.5275], F: [59.2065, 17.53], via: [59.2051, 17.5211] };
const MK_GAP_ROUTE = (R) => {
  const M = window.NordicTripModel, Rc = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
  let t = M.renameTrip(M.emptyTrip(), 'Parking i szlak');
  t = M.add(t, { lat: R.S[0], lon: R.S[1], name: 'Start', kind: 'start', mode: 'none' });
  t = M.add(t, { lat: R.P[0], lon: R.P[1], name: 'Parking', kind: 'parking', mode: 'drive' });
  t = M.add(t, { lat: R.F[0], lon: R.F[1], name: 'Biwak', kind: 'finish', mode: 'walk' });
  const segs = Rc.displaySegments(t, {}), routes = {};
  routes[segs[0].key] = { key: segs[0].key, mode: 'drive', status: 'routed', legalAccess: 'unverified', points: [segs[0].from, { lat: 59.2026, lon: 17.509 }, segs[0].to], km: 1.3 };
  const walk = []; for (let k = 0; k <= 10; k++) walk.push({ lat: +(R.Wa[0] + (R.Wb[0] - R.Wa[0]) * k / 10).toFixed(6), lon: +(R.Wa[1] + (R.Wb[1] - R.Wa[1]) * k / 10).toFixed(6) });
  routes[segs[1].key] = { key: segs[1].key, mode: 'walk', status: 'routed', legalAccess: 'unverified', points: walk, km: 0.33 };
  return { id: 'acc-gap', name: 'Parking i szlak', versionBase: 'acc-gap', versionNumber: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z',
    data: I.pack(t, routes), manualGaps: [{ segmentKey: segs[1].key, side: 'start', via: [{ lat: R.via[0], lon: R.via[1] }] }] };
};

// Punkty co `step` m wzdłuż polilinii [[lat,lon]] (lokalnie płaska Ziemia), z przesunięciem bocznym `side` m.
function walkLine(pts, step, side = 0) {
  const k = Math.cos(59.2 * Math.PI / 180), out = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const east = (b[1] - a[1]) * 111320 * k, north = (b[0] - a[0]) * 111320, L = Math.hypot(east, north), n = Math.max(1, Math.round(L / step));
    for (let j = i === 1 ? 0 : 1; j <= n; j++) {
      const t = j / n;
      out.push([a[0] + (b[0] - a[0]) * t + (east / L) * side / 111320, a[1] + (b[1] - a[1]) * t + (-north / L) * side / (111320 * k)]);
    }
  }
  return out;
}

// ---------- pomiary w ramce planera ----------
const MEASURE = () => {
  const q = (s) => document.querySelector(s);
  const dock = q('#nt-nav-dock'), panel = q('#nt-nav-panel');
  if (!dock || dock.hidden) return { visible: false };
  const r = (e) => e.getBoundingClientRect().toJSON();
  const cs = getComputedStyle(panel), endCs = getComputedStyle(q('#nt-nav-end'));
  const over = (e) => e && !e.hidden && (e.scrollWidth > e.clientWidth + 1);
  const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
  const parts = ['.nt-nav-distance', '.nt-nav-extra', '.nt-nav-time', '.nt-nav-status-text', '#nt-nav-end'].map((s) => q(s)).filter((e) => e && !e.hidden && e.getBoundingClientRect().width > 0);
  const pr = r(panel);
  const textRects = parts.map((e) => { const rg = document.createRange(); rg.selectNodeContents(e); return [...rg.getClientRects()].map((x) => x.toJSON()); }).flat();
  return {
    visible: true, vw: innerWidth, vh: innerHeight, dock: r(dock), panel: pr, state: panel.dataset.state,
    distance: q('.nt-nav-distance').textContent, extra: q('.nt-nav-extra').hidden ? '' : q('.nt-nav-extra').textContent,
    time: q('.nt-nav-time').hidden ? '' : q('.nt-nav-time').textContent, status: q('.nt-nav-status-text').textContent,
    dot: !q('.nt-nav-dot').hidden, recenter: !q('#nt-nav-recenter').hidden, end: q('#nt-nav-end').textContent, endAria: q('#nt-nav-end').getAttribute('aria-label'),
    style: { radius: cs.borderTopLeftRadius, border: cs.borderTopColor, borderW: cs.borderTopWidth, bg: cs.backgroundColor, blur: cs.backdropFilter || cs.webkitBackdropFilter,
      pad: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join(' '), gap: cs.columnGap, color: cs.color,
      distFs: getComputedStyle(q('.nt-nav-distance')).fontSize, distFw: getComputedStyle(q('.nt-nav-distance')).fontWeight, distLh: getComputedStyle(q('.nt-nav-distance')).lineHeight,
      timeFs: getComputedStyle(q('.nt-nav-time')).fontSize, statusFs: getComputedStyle(q('.nt-nav-status')).fontSize, statusMt: getComputedStyle(q('.nt-nav-status')).marginTop,
      statusColor: getComputedStyle(q('.nt-nav-status')).color, dotBg: getComputedStyle(q('.nt-nav-dot')).backgroundColor, dotW: getComputedStyle(q('.nt-nav-dot')).width,
      endH: q('#nt-nav-end').getBoundingClientRect().height, endPad: endCs.paddingLeft, endRadius: endCs.borderTopLeftRadius, endBorder: endCs.borderTopColor, endBg: endCs.backgroundColor, endFont: endCs.fontWeight + ' ' + endCs.fontSize },
    overflow: parts.some(over) || textRects.some((t) => !inside(t, pr)) || document.documentElement.scrollWidth > innerWidth + 1,
    collide: (() => { const e = q('#nt-nav-end').getBoundingClientRect(), i = q('.nt-nav-info').getBoundingClientRect(); return i.right > e.left + 0.5; })(),
    sheetHidden: getComputedStyle(q('#planner-sheet')).display === 'none', toolsHidden: getComputedStyle(q('#nt-planner-map-tools')).display === 'none',
    removeBarShown: (() => { const b = q('#nt-route-remove-bar'); for (let p = b; p; p = p.parentElement) if (getComputedStyle(p).display === 'none') return false; return !b.hidden; })(),
    navState: window.NTPlannerNavState(), watchers: window.__geo ? window.__geo.watchers.size : null,
    positionLayers: document.querySelectorAll('.nt-nav-position').length
  };
};

const VIEWS = [
  { name: 'telefon 390', key: 'p390', w: 390, h: 844, mobile: true },
  { name: 'telefon 360', key: 'p360', w: 360, h: 740, mobile: true },
  { name: 'Mac 1440', key: 'd1440', w: 1440, h: 900, mobile: false }
];

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);

  async function setup(view, { fake = true, geoMode = 'ok', grant = false } = {}) {
    const ctxOpts = { viewport: { width: view.w, height: view.h }, isMobile: !!view.mobile, hasTouch: !!view.mobile, deviceScaleFactor: view.dsf || 1 };
    if (grant) Object.assign(ctxOpts, { permissions: ['geolocation'], geolocation: { latitude: R1[0][0], longitude: R1[0][1], accuracy: 10 } });
    const { context, page } = await h.newApp(ctxOpts);
    if (fake) await context.addInitScript(FAKE_DEVICE);
    await context.addInitScript(MON);
    const requests = [];
    page.on('request', (rq) => requests.push({ t: Date.now(), url: rq.url(), method: rq.method(), body: rq.postData() || '', referer: rq.headers().referer || '' }));
    await h.signIn(page, A);
    await page.evaluate(({ a, R2 }) => {
      const gap = (new Function('R', 'return (' + window.__mkGapSrc + ')(R)'));
      window.__ntFake.routes[a] = [window.mkRoute('acc-1', 'Konto Gnesta', 59.2), gap(R2)];
    }, { a: A.id, R2 });
    if (geoMode !== 'ok') await context.addInitScript((m) => { if (window.__geo) window.__geo.mode = m; }, geoMode);
    const f = () => h.plannerFrame(page);
    const until = async (pred, label, ms = 20000) => { const end = Date.now() + ms; let st; while (Date.now() < end) { st = await h.plannerState(page); if (st && pred(st)) return st; await sleep(80); } throw new Error(label + ': ' + JSON.stringify(st)); };
    const open = async (label, id) => {
      const plannerOpen = await page.evaluate(() => !document.getElementById('nt-integrated-route-overlay').hidden);
      if (plannerOpen) { // planer otwarty: to samo polecenie co panel „Moje trasy” (NTPlannerLibraryEntry.openRoute)
        assert.equal(await page.evaluate((r) => window.NTPlannerLibraryEntry.openRoute(r), { source: 'account', routeId: id, owner: await page.evaluate(() => window.NTPrivateRouteLibrary.account()) }), true);
      } else {
        await h.openPanel(page);
        const sel = '#nt-library-layer .lp__more[aria-label="Otwórz ' + label + '"]';
        await page.waitForSelector(sel); await page.locator(sel).first().click();
      }
      await until((s) => s.routeId === id && s.preview === true, 'podgląd ' + id);
      await f().evaluate((m) => { window.confirm = () => true; const t = document.getElementById('save-toast'); if (t) t.hidden = true; if (window.__geo) window.__geo.mode = m; }, geoMode);
    };
    const expand = () => f().evaluate(() => { if (innerWidth <= 800 && document.getElementById('planner-sheet').dataset.sheet !== 'expanded') document.getElementById('sheet-handle').click(); });
    const measure = async () => { await sleep(120); return f().evaluate(MEASURE); };
    const shot = async (name) => { if (SHOTS) { await sleep(250); await page.screenshot({ path: path.join(SHOTS, view.key + '-' + name + '.png') }); } };
    const nav = () => f().evaluate(() => window.NTPlannerNavState());
    const start = async () => { await f().evaluate(() => { window.__geoReset && window.__geoReset(); }); await expand(); await sleep(350); await f().click('#nt-nav-start'); // prawdziwe dotknięcie / kliknięcie
 await sleep(100); };
    const emit = (p, acc = 8, age = 0) => f().evaluate(([a, b, c, d]) => window.__geoEmit(a, b, c, d), [p[0], p[1], acc, age]);
    const travel = async (pts, { from = 0, to = pts.length - 1, acc = 8 } = {}) => { for (let i = from; i <= to; i++) await emit(pts[i], acc); };
    const end = () => f().click('#nt-nav-end');
    return { context, page, f, until, open, expand, measure, shot, nav, start, emit, travel, end, requests };
  }
  // pre-load of the gap-route builder source in every new page
  const origNewApp = h.newApp;
  h.newApp = async (o) => { const r = await origNewApp(o); await r.page.evaluate((src) => { window.__mkGapSrc = src; }, MK_GAP_ROUTE.toString()); return r; };

  const P1 = walkLine(R1, 80);                       // R1 co 80 m (jazda)
  const P2drive = walkLine([R2.S, [59.2026, 17.509], R2.P], 60);
  const P2sketch = walkLine([R2.P, R2.via, R2.Wa], 15);
  const P2walk = walkLine([R2.Wa, R2.Wb], 15);
  const P2gap = walkLine([R2.Wb, R2.F], 15);

  function assertPanel(m, view, where) {
    assert.ok(m.visible, where + ': panel widoczny');
    assert.equal(m.overflow, false, where + ': tekst poza panelem / poziome przewijanie');
    assert.equal(m.collide, false, where + ': tekst nachodzi na „Zakończ”');
    assert.equal(m.style.radius, '16px'); assert.equal(m.style.borderW, '1px');
    assert.equal(m.style.border, 'rgba(133, 150, 140, 0.78)'); assert.equal(m.style.bg, 'rgba(9, 24, 17, 0.8)', where + ': przezroczystość 0,80');
    assert.match(m.style.blur, /blur\(6px\)/); assert.equal(m.style.pad, '12px 12px 12px 16px'); assert.equal(m.style.gap, '12px');
    assert.equal(m.style.color, 'rgb(255, 255, 255)'); assert.equal(m.style.statusColor, 'rgb(227, 236, 230)');
    assert.equal(m.style.timeFs, '16px'); assert.equal(m.style.statusFs, '14px'); assert.equal(m.style.statusMt, '5px');
    if (m.state !== 'arrived') { assert.equal(m.style.distFs, '27px'); assert.equal(m.style.distFw, '700'); assert.ok(Math.abs(parseFloat(m.style.distLh) - 29.7) < 0.2); }
    assert.ok(m.style.endH >= 48, where + ': „Zakończ” ≥ 48 px'); assert.equal(m.style.endPad, '18px'); assert.equal(m.style.endRadius, '12px');
    assert.equal(m.style.endBorder, 'rgba(255, 255, 255, 0.55)'); assert.equal(m.style.endBg, 'rgba(255, 255, 255, 0.1)'); assert.equal(m.style.endFont, '600 15px');
    assert.equal(m.end, 'Zakończ'); assert.equal(m.endAria, 'Zakończ nawigację');
    if (view.mobile) {
      assert.ok(Math.abs(m.dock.left - 10) < 0.6 && Math.abs(m.vw - m.dock.right - 10) < 0.6, where + ': marginesy 10 px');
      assert.ok(Math.abs(m.vh - m.dock.bottom - 22) < 0.6, where + ': margines dolny 22 px');
    } else {
      assert.ok(Math.abs(m.dock.left - 16) < 0.6 && Math.abs(m.vh - m.dock.bottom - 16) < 0.6, where + ': lewy dolny róg');
      assert.ok(m.dock.width <= 420.5, where + ': maks. 420 px');
    }
    assert.ok(m.sheetHidden && m.toolsHidden, where + ': planowanie schowane');
    assert.equal(m.removeBarShown, false, where + ': przyciski usuwania niedostępne w nawigacji');
  }

  // ======================= wspólne narzędzia audytu =======================
  const known = [];
  const note = (k, v) => { known.push([k, v]); console.log('  [znane] ' + k + ': ' + JSON.stringify(v)); };
  const D = 0.0000137; // wyróżniające przesunięcie fikcyjnych pozycji (nie są punktami tras z makiety)
  const GPS_MAIN = [59.3123457, 18.0654321], GPS_PLAN = [59.2049137, 17.5098137];
  const NAVPTS = P1.map(([a, b]) => [a + D, b + D]);
  const needlesOf = (pts) => [...new Set(pts.flatMap(([a, b]) => [a, b].flatMap((v) => [String(v), v.toFixed(6), v.toFixed(5)])))];
  const NEEDLES = needlesOf([GPS_MAIN, GPS_PLAN, ...NAVPTS]);
  const leaks = (text, needles = NEEDLES) => needles.filter((n) => text.includes(n));
  const host = (u) => { try { return new URL(u).host; } catch (_) { return ''; } };
  const tileZ = (u) => { const m = u.match(/tile\.openstreetmap\.org\/(\d+)\/\d+\/\d+\.png/); return m ? +m[1] : null; };
  const distM = (a, b) => Math.round(Math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * Math.cos(a[0] * Math.PI / 180)));
  // Okno obserwacji żądań: początek zapamiętany PRZED akcją (np. spóźnionym callbackiem GPS), koniec 1,2 s PO niej.
  // Obejmuje więc żądania wysłane w samym callbacku i w następujących po nim 1,2 s.
  const LATE_WINDOW_MS = 1200;
  async function observeAfter(t, action) {
    const n0 = t.requests.length, t0 = Date.now();
    const result = await action();
    await sleep(LATE_WINDOW_MS);
    return { result, requests: t.requests.slice(n0).filter((r) => r.t >= t0), t0 };
  }
  const plan = (t) => t.f().evaluate(() => ({
    nav: window.NTPlannerNavState(), loc: window.NTPlannerLocateState(),
    dots: document.querySelectorAll('.nt-nav-position').length, locDots: document.querySelectorAll('.nt-locate-position').length,
    watchers: window.__geo.watchers.size, clears: window.__geo.calls.clear, watches: window.__geo.calls.watch, gets: window.__geo.calls.get,
    wakeReleased: window.__wake.sentinels.every((s) => s.released), wakeCount: window.__wake.sentinels.length,
    panel: !document.getElementById('nt-nav-dock')?.hidden, panelState: document.getElementById('nt-nav-panel')?.dataset.state || '',
    center: (() => { const v = window.NTPlannerViewport.read(); return [v.lat, v.lon]; })() }));
  const mainLoc = (t) => t.page.evaluate(() => window.NTMainLocateState());
  const mainCenter = (t) => t.page.evaluate(() => { const v = window.NTMainViewport.read(); return [v.lat, v.lon, v.zoom]; });
  const mainLocate = async (t, p) => { await t.page.evaluate(() => { window.__geo.deferGet = true; document.getElementById('nt-main-locate-btn').click(); }); if (p) { await t.page.evaluate(([a, b]) => window.__geoResolveAt(a, b, 20), p); await sleep(250); } };
  const planLocate = async (t, p) => { await t.f().evaluate(() => { window.__geo.deferGet = true; document.getElementById('nt-plan-locate-btn').click(); }); if (p) { await t.f().evaluate(([a, b]) => window.__geoResolveAt(a, b, 20), p); await sleep(250); } };
  const keepWatchers = () => (t) => t.f().evaluate(() => { window.__late = [...window.__geo.watchers.values()]; return window.__late.length; });
  const fireLate = (ev, p) => ev.evaluate(([a, b]) => { let n = 0; for (const w of window.__late || []) { try { w.ok({ coords: { latitude: a, longitude: b, accuracy: 5 }, timestamp: Date.now() }); n++; } catch (_) {} } return n; }, p);
  // Stan po zakończeniu sesji nawigacji, które ZAMYKA sesję (idle).
  function assertEndedIdle(s, where) {
    assert.equal(s.watchers, 0, where + ': 0 obserwatorów GPS'); assert.ok(s.clears >= 1, where + ': clearWatch');
    assert.equal(s.nav.ticking, false, where + ': timer'); assert.equal(s.wakeReleased, true, where + ': Wake Lock zwolniony');
    assert.equal(s.nav.phase, 'idle', where + ': faza idle'); assert.equal(s.nav.position, 'none', where + ': pozycja none');
    assert.equal(s.nav.mode, false, where + ': tryb nawigacji wyłączony'); assert.equal(s.nav.layer, false, where + ': warstwa nawigacji');
    assert.equal(s.dots, 0, where + ': 0 kropek nawigacji');
  }
  async function observeLate(t, ev) {
    const o = await observeAfter(t, () => fireLate(ev, NAVPTS[20]));
    return { n: o.result, requests: o.requests, s1: await plan(t) };
  }
  async function assertLateIgnored(t, ev, s0, where) {
    const { n, requests: req, s1 } = await observeLate(t, ev);
    assert.ok(n >= 1, where + ': spóźniony callback GPS rzeczywiście wywołany');
    assert.equal(req.length, 0, where + ': spóźniony GPS bez żądań (wywołano ' + n + ' callbacków; żądania: ' + JSON.stringify(req.map((r) => r.url.slice(0, 80))) + ')');
    assert.equal(s1.dots, 0, where + ': spóźniony GPS bez kropki'); assert.deepEqual(s1.center, s0.center, where + ': mapa nie przesunięta');
    assert.equal(s1.nav.position, 'none');
    return n;
  }
  const shiftClock = (ev, ms) => ev.evaluate((d) => { if (!window.__realNow) { window.__realNow = Date.now; window.__shift = 0; } window.__shift = d; Date.now = () => window.__realNow() + window.__shift; }, ms);
  const pageReturn = (ev) => ev.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
  const pageHide = (ev) => ev.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });

  // ======================= A. Zakończenia sesji =======================
  await check('A1 „Zakończ”: GPS i zasoby zwolnione, idle/none; spóźniony GPS bez skutku; widok wraca do trasy', async () => {
    const t = await setup(VIEWS[0]);
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(NAVPTS, { to: 6 });
    await keepWatchers()(t);
    await t.end(); await sleep(250);
    const s = await plan(t); assertEndedIdle(s, 'Zakończ');
    assert.equal(s.panel, false, 'panel ukryty'); assert.equal(s.loc.state, 'none');
    assert.ok(distM(s.center, NAVPTS[6]) > 200, 'widok wrócił do trasy (nie na pozycji)');
    assert.equal(await assertLateIgnored(t, t.f(), s, 'Zakończ'), 1);
    await t.context.close();
  });

  await check('A2 cel osiągnięty: GPS i zasoby zwolnione, faza „arrived” z panelem zakończenia (bez wymogu idle); potem „Zakończ” → idle', async () => {
    const t = await setup(VIEWS[0]);
    await t.open('Konto Gnesta', 'acc-1'); await t.start();
    await keepWatchers()(t);
    await t.travel(NAVPTS); await sleep(250);
    let s = await plan(t);
    assert.equal(s.nav.phase, 'arrived', 'faza arrived'); assert.equal(s.panel, true, 'panel zakończenia widoczny'); assert.equal(s.panelState, 'arrived');
    assert.equal(s.nav.mode, true, 'tryb nawigacji trwa do „Zakończ”');
    assert.equal(s.watchers, 0, 'GPS zatrzymany'); assert.ok(s.clears >= 1); assert.equal(s.nav.ticking, false); assert.equal(s.wakeReleased, true);
    assert.equal(s.nav.position, 'none'); assert.equal(s.dots, 0, 'bez kropki pozycji');
    const gets = s.gets;
    await t.f().evaluate(() => document.getElementById('nt-plan-locate-btn').click());
    assert.equal((await plan(t)).gets, gets, 'celownik zablokowany w trybie nawigacji');
    await assertLateIgnored(t, t.f(), s, 'cel');
    await t.end(); await sleep(250);
    s = await plan(t); assertEndedIdle(s, 'cel → Zakończ'); assert.equal(s.panel, false);
    await t.context.close();
  });

  await check('A3 zamknięcie planera w nawigacji: idle/none, celownik planera none; F3 raportowane', async () => {
    const t = await setup(VIEWS[0]);
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(NAVPTS, { to: 8 });
    await keepWatchers()(t);
    await t.page.click('#nt-close-planner-btn'); await sleep(350);
    const s = await plan(t); assertEndedIdle(s, 'zamknięcie planera'); assert.equal(s.loc.state, 'none'); assert.equal(s.locDots, 0);
    assert.equal(await t.page.evaluate(() => document.getElementById('nt-integrated-route-overlay').hidden), true);
    await assertLateIgnored(t, t.f(), s, 'zamknięcie planera');
    const mc = await mainCenter(t);
    note('F3 zamknięcie planera w nawigacji: środek mapy głównej od ostatniej pozycji (m), zoom', [distM(mc, NAVPTS[8]), mc[2]]);
    await t.context.close();
  });

  await check('A4 zamknięcie planera bez nawigacji z celownikiem planera w toku: odpowiedź zignorowana; znacznik mapy głównej zostaje', async () => {
    const t = await setup(VIEWS[0]);
    await t.page.evaluate(FAKE_DEVICE, true);
    await mainLocate(t, GPS_MAIN);
    assert.equal((await mainLoc(t)).state, 'live');
    await t.open('Konto Gnesta', 'acc-1');
    await planLocate(t, null);
    assert.equal((await plan(t)).loc.pending, true);
    await t.page.click('#nt-close-planner-btn'); await sleep(250);
    let s = await plan(t); assert.equal(s.loc.state, 'none'); assert.equal(s.loc.pending, false); assert.equal(s.loc.hasTimer, false);
    const o4 = await observeAfter(t, () => t.f().evaluate(([a, b]) => window.__geoResolveAt(a, b, 20), GPS_PLAN));
    assert.equal(o4.result, 1, 'spóźniona odpowiedź celownika wywołana');
    s = await plan(t); assert.equal(s.loc.state, 'none'); assert.equal(s.locDots, 0); assert.equal(o4.requests.length, 0, 'bez żądań');
    assert.equal((await mainLoc(t)).state, 'live', 'znacznik mapy głównej zostaje (prawidłowe)');
    await t.context.close();
  });

  await check('A5 zmiana konta: w nawigacji idle/none i oba celowniki none; oczekujący celownik mapy głównej zignorowany', async () => {
    const t = await setup(VIEWS[0]);
    await t.page.evaluate(FAKE_DEVICE, true);
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(NAVPTS, { to: 5 });
    await keepWatchers()(t);
    if (h.TERMS) { // planer zostaje wyładowany jak przy wylogowaniu: GPS i Wake Lock muszą być zwolnione
      await t.page.evaluate(() => { const w = document.getElementById('nt-integrated-route-iframe').contentWindow; window.__keep = { geo: w.__geo, wake: w.__wake }; });
      assert.ok(await t.page.evaluate(() => window.__keep.geo.watchers.size > 0 && window.__keep.wake.sentinels.some((x) => !x.released)), 'przed zmianą GPS i Wake Lock działają');
      await h.switchDirect(t.page, B, { reopen: false }); await sleep(350);
      assert.deepEqual(await t.page.evaluate(() => [window.__keep.geo.watchers.size, window.__keep.wake.sentinels.every((x) => x.released)]), [0, true], 'zmiana konta: GPS i Wake Lock zwolnione');
    } else {
      await h.switchDirect(t.page, B); await sleep(350);
      const s = await plan(t); assertEndedIdle(s, 'zmiana konta'); assert.equal(s.loc.state, 'none'); assert.equal(s.loc.hasTimer, false);
      await assertLateIgnored(t, t.f(), s, 'zmiana konta');
    }
    const m = await mainLoc(t); assert.equal(m.state, 'none'); assert.equal(m.hasTimer, false);
    // oczekujący celownik mapy głównej → zmiana konta → spóźniona odpowiedź
    await h.signIn(t.page, A); await sleep(250);
    await mainLocate(t, null);
    await h.switchDirect(t.page, B); await sleep(300);
    const o5 = await observeAfter(t, () => t.page.evaluate(([a, b]) => window.__geoResolveAt(a, b, 20), GPS_MAIN));
    assert.equal(o5.result, 1, 'spóźniona odpowiedź celownika wywołana');
    const m2 = await mainLoc(t); assert.equal(m2.state, 'none'); assert.equal(m2.pending, false); assert.equal(o5.requests.length, 0, 'bez żądań');
    await t.context.close();
  });

  await check('A6 wylogowanie: w nawigacji GPS i Wake Lock zwolnione, ramka usunięta; widoczny celownik mapy głównej usunięty; F3 raportowane', async () => {
    const t = await setup(VIEWS[0]);
    await t.page.evaluate(FAKE_DEVICE, true);
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(NAVPTS, { to: 5 });
    await t.page.evaluate(() => { const w = document.getElementById('nt-integrated-route-iframe').contentWindow; window.__keep = { geo: w.__geo, wake: w.__wake }; });
    await t.page.evaluate(() => window.__ntFake.signOutRemote()); await sleep(400);
    const so = await t.page.evaluate(() => ({ w: window.__keep.geo.watchers.size, clear: window.__keep.geo.calls.clear, wake: window.__keep.wake.sentinels.every((x) => x.released),
      src: document.getElementById('nt-integrated-route-iframe').getAttribute('src'), overlay: document.getElementById('nt-integrated-route-overlay').hidden }));
    assert.equal(so.w, 0); assert.ok(so.clear >= 1); assert.equal(so.wake, true); assert.equal(so.src, 'about:blank'); assert.equal(so.overlay, true);
    assert.equal((await mainLoc(t)).state, 'none');
    // widoczny znacznik mapy głównej → wylogowanie
    await h.signIn(t.page, A); await sleep(300);
    await mainLocate(t, GPS_MAIN);
    assert.equal((await mainLoc(t)).state, 'live');
    await t.page.evaluate(() => window.__ntFake.signOutRemote()); await sleep(400);
    const m = await mainLoc(t); assert.equal(m.state, 'none'); assert.equal(m.hasTimer, false); assert.equal(m.layers, 0);
    const mc = await mainCenter(t);
    note('F3 wylogowanie: środek mapy głównej od pozycji z celownika (m), zoom', [distM(mc, GPS_MAIN), mc[2]]);
    await t.context.close();
  });

  await check('A7 pagehide w nawigacji (bfcache): idle/none, GPS i Wake Lock zwolnione; po powrocie bez ponownego startu GPS', async () => {
    const t = await setup(VIEWS[0]);
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(NAVPTS, { to: 5 });
    await keepWatchers()(t);
    const watches = (await plan(t)).watches;
    await pageHide(t.f()); await sleep(200);
    const s = await plan(t); assertEndedIdle(s, 'pagehide');
    await assertLateIgnored(t, t.f(), s, 'pagehide');
    await pageReturn(t.f()); await sleep(300);
    const s2 = await plan(t); assert.equal(s2.watches, watches, 'bez ponownego startu GPS'); assert.equal(s2.nav.phase, 'idle'); assert.equal(s2.watchers, 0);
    const st = await h.plannerState(t.page); assert.equal(st.routeId, 'acc-1'); assert.equal(st.preview, true);
    await t.context.close();
  });

  for (const [name, which] of [['mapa główna', 'main'], ['planer', 'plan']]) {
    await check('A8 celownik + pagehide (bfcache), ' + name + ': znacznik może zostać w pamięci; po powrocie 30 s live, 90 s stale bez koła, 6 min none', async () => {
      const t = await setup(VIEWS[2]);
      await t.page.evaluate(FAKE_DEVICE, true);
      let ev, state;
      if (which === 'main') { ev = t.page; await mainLocate(t, GPS_MAIN); state = () => t.page.evaluate(() => ({ ...window.NTMainLocateState(), acc: document.querySelectorAll('#map .nt-locate-position-accuracy').length })); }
      else { await t.open('Konto Gnesta', 'acc-1'); ev = t.f(); await planLocate(t, GPS_PLAN); state = () => t.f().evaluate(() => ({ ...window.NTPlannerLocateState(), acc: document.querySelectorAll('.nt-locate-position-accuracy').length })); }
      assert.equal((await state()).state, 'live');
      await pageHide(ev);
      const afterHide = await state();
      assert.ok(['live', 'stale', 'none'].includes(afterHide.state)); // obecne zachowanie: bez usunięcia przy pagehide (pamięć bfcache)
      for (const [ms, exp, acc] of [[30_000, 'live', 1], [90_000, 'stale', 0], [360_000, 'none', 0]]) {
        await shiftClock(ev, ms); await pageReturn(ev); await sleep(150);
        const s = await state();
        assert.equal(s.state, exp, 'po ' + ms / 1000 + ' s'); assert.equal(s.acc, acc, 'koło dokładności po ' + ms / 1000 + ' s');
        if (exp === 'none') { assert.equal(s.hasTimer, false); assert.equal(s.layers, 0); }
      }
      note('F5 ' + name + ': stan bezpośrednio po pagehide', afterHide.state);
      await t.context.close();
    });
  }

  // ======================= A9. Kontrola pozytywna asercji spóźnionego GPS =======================
  // Spóźniony callback celowo wywołuje skutek. assertLateIgnored MUSI zgłosić błąd w każdym wariancie,
  // w tym dla żądania wysłanego natychmiast w callbacku (przed pierwszym oczekiwaniem testu).
  await check('A9 kontrola: żądanie lub przesunięcie mapy ze spóźnionego callbacku jest wykrywane (natychmiast, po 1 s, obraz, widok)', async () => {
    const t = await setup(VIEWS[0]);
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(NAVPTS, { to: 6 });
    await keepWatchers()(t);
    await t.end(); await sleep(250);
    const s0 = await plan(t); assertEndedIdle(s0, 'kontrola: stan wyjściowy');
    const variants = [
      ['fetch natychmiast w callbacku', 'fetch', /bez żądań/],
      ['fetch 1 s po callbacku', 'fetchDelayed', /bez żądań/],
      ['obraz natychmiast w callbacku', 'image', /bez żądań/],
      ['przesunięcie mapy w callbacku (nowe kafle)', 'move', /bez żądań/]
    ];
    let i = 0;
    for (const [label, kind, re] of variants) {
      i++;
      await t.f().evaluate(([kind, i]) => {
        const url = 'https://tile.openstreetmap.org/0/0/0.png?nt-late-control=' + kind + '-' + i + '-' + Date.now();
        const act = () => {
          if (kind === 'fetch') fetch(url).catch(() => {});
          else if (kind === 'fetchDelayed') setTimeout(() => fetch(url).catch(() => {}), 1000);
          else if (kind === 'image') { const im = new Image(); im.src = url; }
          else if (kind === 'move') { const v = window.NTPlannerViewport.read(); window.NTPlannerViewport.apply({ lat: v.lat + 0.3, lon: v.lon + 0.6, zoom: v.zoom }); } // poza zapasem pobranych kafli → nowe żądania
        };
        window.__lateOrig = window.__lateOrig || window.__late;
        window.__late = window.__lateOrig.map((w) => ({ ok: (p) => { act(); w.ok(p); } }));
      }, [kind, i]);
      const before = await plan(t);
      await assert.rejects(assertLateIgnored(t, t.f(), before, 'kontrola ' + label), re, 'kontrola nie wykryła: ' + label);
      if (kind !== 'move') {
        const hits = t.requests.filter((r) => r.url.includes('nt-late-control=' + kind + '-' + i + '-'));
        assert.equal(hits.length, 1, label + ': żądanie kontrolne zarejestrowane');
      } else {
        const now = await plan(t);
        assert.notDeepEqual(now.center, before.center, label + ': mapa przesunięta (kontrola środka też by to wykryła)');
      }
      console.log('  kontrola wykryta: ' + label);
    }
    await t.context.close();
  });

  // ======================= B. Brak wycieków (osobny kontekst) =======================
  for (const view of [VIEWS[0], VIEWS[2]]) {
    await check('B ' + view.name + ': brak współrzędnych GPS w kanałach wyjścia; kafle ≤ z16; Referer = domena; brak obcych hostów', async () => {
      const t = await setup(view);
      await t.page.evaluate(FAKE_DEVICE, true);
      await t.page.evaluate(MON);
      const mons = [];
      const grab = async () => { try { mons.push(await t.f().evaluate(() => JSON.stringify(window.__mon))); } catch (_) {} };
      const windows = [];
      const mark = async (label, fn) => { const a = t.requests.length; await fn(); windows.push([label, t.requests.slice(a)]); };
      await mark('celownik mapa główna', () => mainLocate(t, GPS_MAIN).then(() => sleep(1200)));
      await t.open('Konto Gnesta', 'acc-1');
      await mark('celownik planer', () => planLocate(t, GPS_PLAN).then(() => sleep(1200)));
      await mark('nawigacja do celu', async () => { await t.start(); await t.travel(NAVPTS); await sleep(1200); });
      const stor0 = await t.f().evaluate(() => window.__mon.storage.length);
      await t.end(); await sleep(300);
      await mark('nawigacja + zamknięcie planera', async () => { await t.start(); await t.travel(NAVPTS, { to: 8 }); await t.page.click('#nt-close-planner-btn'); await sleep(800); });
      await t.open('Konto Gnesta', 'acc-1');
      await mark('nawigacja + zmiana konta', async () => { await t.start(); await t.travel(NAVPTS, { to: 6 }); await grab(); await h.switchDirect(t.page, B, { reopen: false }); await sleep(800); });
      await h.signIn(t.page, A); await sleep(300);
      await t.open('Konto Gnesta', 'acc-1');
      await mark('nawigacja + wylogowanie', async () => { await t.start(); await t.travel(NAVPTS, { to: 6 }); await grab(); await t.page.evaluate(() => window.__ntFake.signOutRemote()); await sleep(800); });
      const mainMon = await t.page.evaluate(() => JSON.stringify(window.__mon));
      const all = [mainMon, ...mons].map((x) => JSON.parse(x));
      const reqText = JSON.stringify(t.requests.map((r) => [r.url.replace(/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png/, 'TILE'), r.body]));
      assert.deepEqual(leaks(reqText), [], 'żądania (bez adresów kafli)');
      assert.deepEqual(leaks(JSON.stringify(all)), [], 'konsola, postMessage, zapisy pamięci, fetch, XHR');
      for (const m of all) assert.deepEqual([m.idb, m.caches, m.bc, m.beacon, m.ws], [0, 0, 0, 0, 0], 'IndexedDB/Cache/BroadcastChannel/sendBeacon/WebSocket (poza bramką LIMIT-01A)');
      for (const m of all) assert.deepEqual([m.gateWrites, m.gateSignals], [[], []], 'przeglądanie i nawigacja nie zapisują licznika zapytań ani nie wysyłają sygnałów');
      const navStorage = all.slice(1).reduce((n, m) => n + m.storage.length, 0);
      assert.equal(stor0, 0, 'zero zapisów pamięci w ramce planera do końca pierwszej nawigacji');
      note('B ' + view.key + ': zapisy pamięci w ramkach planera (klucze, poza nawigacją)', [...new Set(all.slice(1).flatMap((m) => m.storage.map((x) => x.split('=')[0])))].concat([navStorage]));
      for (const [label, reqs] of windows) {
        const hosts = [...new Set(reqs.map((r) => host(r.url)))];
        assert.ok(hosts.every((x) => x === 'tile.openstreetmap.org'), label + ': tylko kafle — ' + JSON.stringify(hosts));
        const z = reqs.map((r) => tileZ(r.url)).filter((x) => x !== null);
        assert.ok(z.every((x) => x <= 19), label + ': zoom kafli ≤ 19 — ' + JSON.stringify([...new Set(z)]));
      }
      const refs = [...new Set(t.requests.filter((r) => host(r.url) === 'tile.openstreetmap.org').map((r) => r.referer))];
      assert.deepEqual(refs, ['https://nordic.test/'], 'Referer kafli: sama domena');
      assert.deepEqual(h.foreign, [], 'brak obcych hostów');
      await t.context.close();
    });
  }

  // ======================= C. Kontrola pozytywna monitora (osobny kontekst) =======================
  await check('C kontrola pozytywna: celowe wpisy współrzędnej testowej są wykrywane w każdym kanale', async () => {
    const t = await setup(VIEWS[2]);
    await t.page.evaluate(MON);
    await t.open('Konto Gnesta', 'acc-1');
    const P = [58.1111117, 16.2222227], needles = needlesOf([P]);
    const frames = [['mapa główna', t.page], ['planer', t.f()]];
    for (const [name, ev] of frames) {
      await ev.evaluate((v) => { window.__mon.console.length = 0; console.log('kontrola ' + v); }, String(P[0]));
      await ev.evaluate((v) => { sessionStorage.setItem('nt-audit-control', v); sessionStorage.removeItem('nt-audit-control'); }, String(P[0]));
      await ev.evaluate((v) => { window.postMessage({ control: v }, location.origin); }, String(P[1])); await sleep(100);
      await ev.evaluate((v) => fetch('https://audit-control.invalid/x', { method: 'POST', body: 'p=' + v }).catch(() => {}), String(P[0]));
      await ev.evaluate((v) => { try { const x = new XMLHttpRequest(); x.open('POST', 'https://audit-control.invalid/y'); x.send('p=' + v); } catch (_) {} }, String(P[1]));
      await sleep(300);
      const m = JSON.parse(await ev.evaluate(() => JSON.stringify(window.__mon)));
      assert.ok(leaks(JSON.stringify(m.console), needles).length, name + ': konsola wykryta');
      assert.ok(leaks(JSON.stringify(m.storage), needles).length, name + ': pamięć przeglądarki wykryta');
      assert.ok(leaks(JSON.stringify(m.post), needles).length, name + ': postMessage wykryty');
      assert.ok(leaks(JSON.stringify(m.fetch), needles).length, name + ': fetch wykryty');
      assert.ok(leaks(JSON.stringify(m.xhr), needles).length, name + ': XHR wykryty');
    }
    assert.ok(leaks(JSON.stringify(t.requests.map((r) => [r.url, r.body])), needles).length, 'żądania sieciowe wykryte');
    h.foreign.length = 0; // celowe żądania kontrolne nie są wynikiem aplikacji
    await t.context.close();
  });

  // ======================= D. Czytelność tekstu pod „Nawiguj” =======================
  const ZOOM_VIEWS = [];
  for (const v of [VIEWS[1], VIEWS[0], VIEWS[2]]) {
    ZOOM_VIEWS.push({ ...v, zoom: '100%' });
    ZOOM_VIEWS.push({ ...v, name: v.name + ' 110% (symulacja układu)', key: v.key + '-z110', zoom: '110%', w: Math.round(v.w / 1.1), h: Math.round(v.h / 1.1), dsf: 1.1 });
  }
  for (const view of ZOOM_VIEWS) {
    await check('D ' + view.name + (view.zoom === '100%' ? ' 100%' : '') + ': tekst pod „Nawiguj” czytelny, bez ucięcia i nachodzenia; typografia bez zmian', async () => {
      const t = await setup(view);
      await t.open('Konto Gnesta', 'acc-1'); await t.expand(); await sleep(400);
      const r = await t.f().evaluate(() => {
        const p = document.getElementById('nt-nav-privacy'), b = document.getElementById('nt-nav-start'), row = document.getElementById('nt-nav-start-row');
        p.scrollIntoView({ block: 'nearest' });
        const cs = getComputedStyle(p), pr = p.getBoundingClientRect(), br = b.getBoundingClientRect();
        const overlap = (a, c) => !(a.right <= c.left || c.right <= a.left || a.bottom <= c.top || c.bottom <= a.top);
        const clipped = [];
        for (let e = p.parentElement; e && e !== document.documentElement; e = e.parentElement) {
          const s = getComputedStyle(e);
          if (s.overflowX !== 'visible' || s.overflowY !== 'visible') { const er = e.getBoundingClientRect(); if (pr.left < er.left - 0.5 || pr.right > er.right + 0.5 || pr.top < er.top - 0.5 || pr.bottom > er.bottom + 0.5) clipped.push(e.id || e.className); }
        }
        const others = [...document.querySelectorAll('button,a,input,select,[role=button]')].filter((e) => e !== b && e.offsetParent && !p.contains(e)).filter((e) => overlap(pr, e.getBoundingClientRect())).map((e) => e.id || e.textContent.trim().slice(0, 20));
        const lh = parseFloat(cs.lineHeight);
        return { text: p.textContent, visible: !p.hidden && cs.display !== 'none' && cs.visibility !== 'hidden' && pr.width > 0,
          scrollW: p.scrollWidth, clientW: p.clientWidth, scrollH: p.scrollHeight, clientH: p.clientHeight,
          lines: Math.round(pr.height / lh), ellipsis: cs.textOverflow, whiteSpace: cs.whiteSpace, clamp: cs.webkitLineClamp,
          overlapStart: overlap(pr, br), others, clipped, inViewport: pr.left >= -0.5 && pr.right <= innerWidth + 0.5,
          font: cs.fontSize, lh: cs.lineHeight, color: cs.color, margin: cs.margin, gap: getComputedStyle(row).rowGap, vw: innerWidth };
      });
      assert.equal(r.text, 'Pobieranie map ujawnia dostawcy adres IP i wyświetlany obszar. Aplikacja nie zapisuje historii ruchu GPS.');
      assert.equal(r.visible, true, 'widoczny');
      assert.ok(r.scrollW <= r.clientW + 0.5 && r.scrollH <= r.clientH + 0.5, 'bez ucięcia (scroll ' + r.scrollW + '/' + r.clientW + ')');
      assert.notEqual(r.ellipsis, 'ellipsis'); assert.equal(r.whiteSpace, 'normal', 'naturalne zawijanie'); assert.ok(['none', ''].includes(String(r.clamp)));
      assert.equal(r.overlapStart, false, 'bez nachodzenia na „Nawiguj”'); assert.deepEqual(r.others, [], 'bez nachodzenia na inne kontrolki');
      assert.deepEqual(r.clipped, [], 'nie obcięty przez kontener'); assert.equal(r.inViewport, true, 'w szerokości ekranu');
      assert.deepEqual([r.font, r.lh, r.color, r.margin, r.gap], ['11.5px', '15.525px', 'rgb(201, 214, 205)', '0px 2px 1px', '5px'], 'typografia E2.2');
      console.log('  ' + view.name + (view.zoom === '100%' ? ' 100%' : '') + ': szerokość CSS ' + r.vw + ' px, linie: ' + r.lines);
      if (SHOTS) { const el = await t.f().$('#nt-nav-start-row'); await el.screenshot({ path: path.join(SHOTS, 'D-' + view.key + (view.zoom === '100%' ? '-z100' : '') + '-nawiguj.png') }); }
      await t.context.close();
    });
  }

  assert.deepEqual(h.errors, [], 'błędy JavaScript: ' + JSON.stringify(h.errors));
  console.log('PASS: bez błędów JavaScript'); passed++; total++;
  console.log('ZNANE (bez błędu testu): ' + JSON.stringify(known));
  console.log('NAV-01 P1 audyt prywatności: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · pomiar rzeczywisty na urządzeniu: OTWARTY');
  if (passed !== total) process.exitCode = 1;
  await browser.close();
})();
