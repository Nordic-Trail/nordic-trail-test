#!/usr/bin/env node
// NAV-01 E2.2 (+E2.2.1, E2.2.2): nawigacja w planerze — PRAWDZIWY index.html + planner.html (Chromium), Supabase zastąpiony makietą.
// GPS: symulowany (podmieniony navigator.geolocation w ramce planera) oraz jeden przebieg z geolokalizacją Chromium.
// Współrzędne testowe są fikcyjne (okolice Gnesty z makiety tras). Raport nie zawiera pozycji GPS.
// Uruchomienie z katalogu repozytorium:  node scripts/nav01_e2_2_chromium_check.cjs
// E2.2.2: weryfikacja pozycji przed „Na trasie”, szara pozycja po utracie GPS (rzeczywiste 31+ s), pozycja nad znacznikiem startu (piksel).
// E2.3: jednorazowa lokalizacja (celownik) — wygląd jak NAV-01 w obu widokach, nad startem bez przechwytywania dotyku,
//       wskaźnik oczekiwania bez zmiany wymiarów, wskazywanie punktów trasy, wygaszanie 60 s / 5 min, przekazanie do NAV-01.
// E2.3.1: ponowny celownik usuwa poprzedni znacznik od razu (odmowa, przekroczenie czasu, nieaktualny pomiar).
// Wymaga playwright i Leaflet (LEAFLET_DIR); E2.2.2 dodatkowo pngjs (odczyt piksela ze zrzutu). Opcjonalnie CHROME_PATH, SHOTS_DIR (zrzuty do audytu), ONLY (filtr nazw).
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
    const ctxOpts = { viewport: { width: view.w, height: view.h }, isMobile: !!view.mobile, hasTouch: !!view.mobile, deviceScaleFactor: 1 };
    if (grant) Object.assign(ctxOpts, { permissions: ['geolocation'], geolocation: { latitude: R1[0][0], longitude: R1[0][1], accuracy: 10 } });
    const { context, page } = await h.newApp(ctxOpts);
    if (fake) await context.addInitScript(FAKE_DEVICE);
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

  // ===================== A. Stany i zrzuty: telefon 390, telefon 360, Mac 1440 =====================
  for (const view of VIEWS) {
    await check(view.name + ': „Nawiguj” w podglądzie, stany A–G, oczekiwanie, odmowa — wygląd zgodny z wizualizacją', async () => {
      const t = await setup(view);
      await t.open('Konto Gnesta', 'acc-1');
      if (view.mobile) { await t.expand(); await sleep(450); }
      const pv = await t.f().evaluate(() => { const b = document.getElementById('nt-nav-start'), p = document.getElementById('nt-nav-privacy'), e = document.getElementById('toggle-trip-editor');
        const r = (x) => x.getBoundingClientRect(); return { shown: !b.hidden && r(b).height > 0, text: b.innerText.trim(), hint: p.hidden ? '' : p.textContent, above: r(b).bottom <= r(e).top + 0.5, h: r(b).height, full: Math.abs(r(b).width - r(document.getElementById('nt-context-files')).width) < 1 }; });
      assert.equal(pv.shown, true, '„Nawiguj” widoczny w podglądzie'); assert.equal(pv.text, 'Nawiguj');
      assert.equal(pv.hint, 'Pobieranie map ujawnia dostawcy adres IP i wyświetlany obszar. Aplikacja nie zapisuje historii ruchu GPS.'); // NAV-01 P1: tekst zatwierdzony 19.12
      assert.equal(pv.above, true, '„Nawiguj” przed „Edytuj”'); assert.ok(pv.h >= 44); assert.equal(pv.full, true, 'pełna szerokość rzędu');
      await t.shot('00-podglad-nawiguj');
      await t.start();
      let m = await t.measure(); assertPanel(m, view, 'oczekiwanie');
      assert.equal(m.state, 'waiting'); assert.equal(m.status, 'Czekam na pierwszą pozycję'); assert.equal(m.time, '');
      assert.equal(m.navState.watching, true); assert.equal(m.watchers, 1);
      await t.shot('01-oczekiwanie');
      // A. Na trasie
      await t.travel(P1, { to: 4 });
      m = await t.measure(); assertPanel(m, view, 'A');
      assert.equal(m.state, 'onRoute'); assert.equal(m.status, 'Na trasie'); assert.equal(m.dot, true); assert.match(m.time, /^~\d/); assert.match(m.distance, /^\d+,\d km$/);
      assert.equal(m.style.dotBg, 'rgb(143, 209, 138)'); assert.equal(m.style.dotW, '10px');
      assert.equal(m.positionLayers, 2, 'znacznik pozycji + okrąg dokładności');
      assert.equal(m.recenter, false, 'E2.2.1: automatyczne centrowanie i zoom startowy nie włączają stanu D');
      await t.shot('02-A-na-trasie');
      // D. Mapa przesunięta (ręczne przeciągnięcie mapy)
      const box = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
      const cx = box.x + box.width / 2, cy = box.y + box.height * 0.35;
      if (view.mobile) await t.page.touchscreen.tap(cx, cy).catch(() => {});
      await t.page.mouse.move(cx, cy); await t.page.mouse.down(); await t.page.mouse.move(cx + 60, cy + 40, { steps: 8 }); await t.page.mouse.move(cx + 120, cy + 80, { steps: 8 }); await t.page.mouse.up();
      m = await t.measure();
      assert.equal(m.recenter, true, 'D: „Wróć do pozycji”'); assert.equal(m.state, 'onRoute', 'D: nawigacja działa'); assertPanel(m, view, 'D');
      await t.shot('03-D-mapa-przesunieta');
      await t.f().evaluate(() => document.getElementById('nt-nav-recenter').click());
      m = await t.measure(); assert.equal(m.recenter, false);
      // B. Poza trasą (3 odczyty ok. 150 m od trasy)
      const off = walkLine(R1, 80, 150);
      await t.travel(off, { from: 7, to: 11 });
      m = await t.measure(); assertPanel(m, view, 'B');
      assert.equal(m.state, 'offRoute'); assert.match(m.status, /^Poza trasą · \d+ m$/); assert.equal(m.dot, false);
      await t.shot('04-B-poza-trasa');
      await t.travel(P1, { from: 12, to: 14 });
      m = await t.measure(); assert.equal(m.state, 'onRoute', 'powrót na trasę');
      // G. Cel
      await t.travel(P1, { from: 15 });
      m = await t.measure(); assertPanel(m, view, 'G');
      assert.equal(m.state, 'arrived'); assert.equal(m.distance, 'Dotarłeś do celu'); assert.equal(m.status, 'Nawigacja zakończona'); assert.equal(m.time, '');
      assert.equal(m.watchers, 0, 'G: GPS wyłączony automatycznie'); assert.equal(m.navState.ticking, false); assert.equal(m.positionLayers, 0);
      await t.shot('05-G-cel');
      await t.end();
      m = await t.measure(); assert.equal(m.visible, false);
      const after = await t.nav(); assert.equal(after.mode, false); assert.equal(after.routeUnchanged, true, 'trasa niezmieniona'); assert.equal(after.maxZoom, 19, 'zoom innych trybów przywrócony');
      const st = await h.plannerState(t.page); assert.equal(st.preview, true); assert.equal(st.routeId, 'acc-1', 'powrót do podglądu tej samej trasy');
      // C. Brak sygnału (pomiar sprzed 29 s, potem oczekiwanie)
      await t.start();
      await t.emit(P1[2], 8, 29000); await sleep(2600);
      m = await t.measure(); assertPanel(m, view, 'C');
      assert.equal(m.state, 'noSignal'); assert.match(m.status, /^Brak sygnału GPS · 3[0-3] s$/); assert.equal(m.time, '', 'C: bez prognozy czasu');
      await t.shot('06-C-brak-sygnalu');
      await t.end();
      // E, F, luka: trasa „Parking i szlak”
      await t.open('Parking i szlak', 'acc-gap');
      await t.start();
      await t.travel(P2drive, { to: 6 });
      m = await t.measure(); assertPanel(m, view, 'E');
      assert.equal(m.state, 'onRoute'); assert.equal(m.status, 'Na trasie · dystans niepełny'); assert.match(m.extra, /^\+ luka \d+ m$/); assert.equal(m.time, ''); assert.equal(m.dot, false);
      await t.shot('07-E-luka-na-trasie');
      await t.travel(P2drive, { from: 7 });
      await t.travel(P2sketch, { from: 2, to: 5 });
      m = await t.measure(); assertPanel(m, view, 'F');
      assert.equal(m.state, 'sketch'); assert.equal(m.status, 'Szkic ręczny · orientacyjnie'); assert.equal(m.time, '');
      await t.shot('08-F-szkic-reczny');
      await t.travel(P2sketch, { from: 6 }); await t.travel(P2walk);
      await t.travel(P2gap, { to: 5 });
      m = await t.measure(); assertPanel(m, view, 'luka');
      assert.equal(m.state, 'gap'); assert.equal(m.status, 'Luka na trasie · dystans niepełny');
      await t.shot('09-luka-w-luce');
      await t.travel(P2gap, { from: 6 });
      m = await t.measure(); assert.equal(m.state, 'arrived', 'cel po luce (pieszo)');
      await t.end();
      // Odmowa dostępu
      await t.f().evaluate(() => { window.__geo.mode = 'deny'; });
      await t.start(); await sleep(150);
      m = await t.measure(); assertPanel(m, view, 'odmowa');
      assert.equal(m.state, 'denied'); assert.equal(m.status, 'Brak dostępu do lokalizacji'); assert.equal(m.watchers, 0);
      assert.doesNotMatch(m.status + m.distance, /wyłącz/i);
      await t.shot('10-odmowa-dostepu');
      await t.end();
      await t.context.close();
    });
  }

  // ===================== B. Blokady podczas nawigacji =====================
  await check('blokady: edycja, usuwanie, kliknięcia w mapę, otwarcie innej trasy, lokalizacja jednorazowa', async () => {
    const t = await setup(VIEWS[0]);
    await t.open('Konto Gnesta', 'acc-1');
    const before = await h.plannerState(t.page);
    await t.start(); await t.travel(P1, { to: 3 });
    const res = await t.f().evaluate(() => {
      document.getElementById('toggle-trip-editor').click();
      document.getElementById('quick-remove-account').click();
      document.getElementById('quick-delete-route').click();
      document.getElementById('nt-plan-locate-btn').click();
      const opened = window.NTPlannerOpenRoute({ source: 'account', routeId: 'acc-gap', owner: null });
      return { opened, editing: !document.getElementById('trip-edit-section').hidden, dialogs: [...document.querySelectorAll('dialog[open]')].map((d) => d.id), get: window.__geo.calls.get };
    });
    assert.equal(res.opened, false); assert.equal(res.editing, false); assert.deepEqual(res.dialogs, []); assert.equal(res.get, 0, 'bez drugiego odczytu GPS');
    const box = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
    for (let i = 0; i < 3; i++) { await t.page.mouse.click(box.x + 80 + i * 40, box.y + 300 + i * 30); await sleep(500); }
    await t.page.mouse.dblclick(box.x + 200, box.y + 420); await sleep(500);
    const st = await h.plannerState(t.page);
    assert.equal(st.waypoints, before.waypoints, 'punkty trasy bez zmian'); assert.equal(st.preview, true); assert.equal(st.routeId, 'acc-1');
    assert.equal(await t.page.evaluate(() => window.__ntFake.deletes.length), 0, 'bez usuwania z konta');
    assert.equal((await t.nav()).routeUnchanged, true);
    await t.end();
    await t.expand(); await sleep(400);
    const bar = await t.f().evaluate(() => { const b = document.getElementById('nt-route-remove-bar'); for (let p = b; p; p = p.parentElement) if (getComputedStyle(p).display === 'none') return false; return !b.hidden && b.getBoundingClientRect().height > 0; });
    assert.equal(bar, true, 'UI24-6B.1: pasek usuwania po powrocie do podglądu');
    await t.context.close();
  });

  // ===================== C. Zakończenia =====================
  await check('zakończenia: zamknięcie planera, zmiana konta, wylogowanie, pagehide (+ powrót z pamięci przeglądarki), ponowne otwarcie', async () => {
    const t = await setup(VIEWS[0]);
    const step = (x) => console.log('  · ' + x);
    const released = () => t.f().evaluate(() => ({ w: window.__geo.watchers.size, wake: window.__wake.sentinels.every((s) => s.released), nav: window.NTPlannerNavState(), layers: document.querySelectorAll('.nt-nav-position').length }));
    step('zamknięcie planer'); // zamknięcie planera
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(P1, { to: 3 });
    await t.page.click('#nt-close-planner-btn'); await sleep(200);
    let r = await released();
    assert.equal(r.w, 0); assert.equal(r.wake, true); assert.equal(r.nav.mode, false); assert.equal(r.nav.ticking, false); assert.equal(r.layers, 0);
    assert.equal(await t.page.evaluate(() => document.getElementById('nt-integrated-route-overlay').hidden), true, 'planer zamknięty');
    step('ponowne otwarcie'); // ponowne otwarcie
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(P1, { to: 2 });
    let m = await t.measure(); assert.equal(m.state, 'onRoute', 'ponowne otwarcie: nowa sesja działa');
    step('zmiana konta'); // zmiana konta
    await h.switchDirect(t.page, B); await sleep(200);
    r = await released(); assert.equal(r.w, 0); assert.equal(r.nav.mode, false); assert.equal(r.layers, 0);
    let st = await h.plannerState(t.page); assert.notEqual(st.routeId, 'acc-1', 'trasa poprzedniego konta zamknięta');
    step('wylogowanie'); // wylogowanie (trasa z konta A po ponownym zalogowaniu)
    await h.signIn(t.page, A);
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(P1, { to: 2 });
    await t.page.evaluate(() => { const w = document.getElementById('nt-integrated-route-iframe').contentWindow; window.__keep = { geo: w.__geo, wake: w.__wake }; });
    await t.page.evaluate(() => window.__ntFake.signOutRemote()); await sleep(300);
    // wylogowanie zamyka planer i usuwa ramkę (about:blank); sesja nawigacji zakończona wcześniej przez NTAccountRouteSessionChanged
    const so = await t.page.evaluate(() => ({ w: window.__keep.geo.watchers.size, clear: window.__keep.geo.calls.clear, wake: window.__keep.wake.sentinels.every((x) => x.released),
      overlay: document.getElementById('nt-integrated-route-overlay').hidden }));
    assert.equal(so.w, 0, 'wylogowanie: obserwator GPS zatrzymany'); assert.ok(so.clear >= 1); assert.equal(so.wake, true); assert.equal(so.overlay, true);
    step('pagehide + pagesh'); // pagehide + pageshow (persisted): bez wznowienia GPS, podgląd po weryfikacji konta i trasy
    await h.signIn(t.page, A);
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(P1, { to: 2 });
    const watchCalls = await t.f().evaluate(() => window.__geo.calls.watch);
    await t.f().evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });
    r = await released(); assert.equal(r.w, 0); assert.equal(r.nav.mode, false);
    await t.f().evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    await sleep(200);
    st = await h.plannerState(t.page); assert.equal(st.preview, true); assert.equal(st.routeId, 'acc-1', 'podgląd tej samej trasy');
    assert.equal(await t.f().evaluate(() => window.__geo.calls.watch), watchCalls, 'bez automatycznego wznowienia GPS');
    step('pagehide → usunięcie'); // pagehide → trasa usunięta z tej przeglądarki w tle → pageshow: trasa nie wraca, GPS nie wraca
    assert.equal(await t.page.evaluate(() => window.NTPlannerLibraryEntry.openRoute({ source: 'device', routeId: 'dev-1' })), true);
    await t.until((s) => s.routeId === 'dev-1' && s.preview === true, 'podgląd trasy lokalnej');
    await t.start(); await t.travel(P1, { to: 2 });
    const calls2 = await t.f().evaluate(() => window.__geo.calls.watch);
    await t.f().evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    await t.page.evaluate(() => { const k = window.NTLibraryData.ARCHIVE_KEYS[0], a = JSON.parse(localStorage.getItem(k)); a.items = a.items.filter((x) => !x || x.id !== 'dev-1'); localStorage.setItem(k, JSON.stringify(a)); });
    await t.f().evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await sleep(200);
    st = await h.plannerState(t.page); assert.notEqual(st.routeId, 'dev-1', 'trasa usunięta: nie wraca po przywróceniu');
    assert.equal(await t.f().evaluate(() => window.__geo.calls.watch), calls2, 'bez wznowienia GPS');
    await t.context.close();
  });

  // ===================== D. Prywatność i ruch sieciowy =====================
  await check('prywatność: ruch sieciowy przed / w trakcie / po nawigacji, Referer kafli, brak zapisu pozycji', async () => {
    const t = await setup(VIEWS[0]);
    await t.open('Konto Gnesta', 'acc-1');
    const storage = () => t.f().evaluate(() => JSON.stringify([Object.entries(localStorage).sort(), Object.entries(sessionStorage).sort()]));
    await t.f().evaluate(() => { window.__writes = []; for (const k of ['setItem', 'removeItem', 'clear']) { const o = Storage.prototype[k]; Storage.prototype[k] = function () { window.__writes.push(k + ':' + arguments[0]); return o.apply(this, arguments); }; } });
    const s0 = await storage(), p0 = await t.page.evaluate(() => window.storageSnapshot());
    const T0 = Date.now(); await sleep(1500);
    const T1 = Date.now();
    await t.start(); await t.travel(P1, { to: 25 }); await sleep(1500);
    const T2 = Date.now();
    await t.end(); await sleep(1500);
    const T3 = Date.now();
    const phase = (a, b) => t.requests.filter((r) => r.t >= a && r.t < b);
    const host = (u) => new URL(u).host;
    const summary = { before: {}, during: {}, after: {} };
    for (const [k, a, b] of [['before', T0, T1], ['during', T1, T2], ['after', T2, T3]]) for (const r of phase(a, b)) summary[k][host(r.url)] = (summary[k][host(r.url)] || 0) + 1;
    console.log('  ruch sieciowy (liczba żądań wg hosta, bez współrzędnych): ' + JSON.stringify(summary));
    const during = phase(T1, T2);
    assert.ok(during.every((r) => host(r.url) === 'tile.openstreetmap.org'), 'w trakcie tylko kafle mapy: ' + JSON.stringify([...new Set(during.map((r) => host(r.url)))]));
    assert.ok(phase(T2, T3).every((r) => host(r.url) === 'tile.openstreetmap.org'), 'po zakończeniu tylko kafle');
    const coordRe = /5\d\.\d{3,}|17\.\d{3,}/;
    assert.ok(t.requests.every((r) => !coordRe.test(r.url + r.body)), 'brak współrzędnych w adresach i treści żądań');
    const tiles = during.map((r) => r.url.match(/tile\.openstreetmap\.org\/(\d+)\//)).filter(Boolean).map((x) => +x[1]);
    assert.ok(tiles.every((z) => z <= 16), 'kafle w nawigacji ≤ z16: ' + JSON.stringify([...new Set(tiles)]));
    const refs = [...new Set(t.requests.filter((r) => host(r.url) === 'tile.openstreetmap.org').map((r) => r.referer))];
    assert.deepEqual(refs, ['https://nordic.test/'], 'Referer kafli: tylko domena (zasady OSMF)');
    assert.equal(await storage(), s0, 'pamięć przeglądarki planera bez zmian'); assert.equal(await t.page.evaluate(() => window.storageSnapshot()), p0, 'pamięć aplikacji bez zmian');
    assert.deepEqual(await t.f().evaluate(() => window.__writes), [], 'zero zapisów do pamięci przeglądarki w trakcie nawigacji');
    assert.deepEqual(h.foreign, [], 'brak połączeń poza aplikacją i kaflami');
    await t.context.close();
  });

  // ===================== E. Prawdziwa geolokalizacja Chromium w ramce (allow="geolocation") =====================
  await check('geolokalizacja Chromium w ramce planera: zgoda → pozycja; brak zgody → „Brak dostępu do lokalizacji”', async () => {
    const t = await setup(VIEWS[0], { fake: false, grant: true });
    await t.open('Konto Gnesta', 'acc-1'); await t.start();
    const end = Date.now() + 8000; let m;
    while (Date.now() < end) { m = await t.measure(); if (m.state === 'onRoute') break; await sleep(200); }
    assert.equal(m.state, 'onRoute', 'pozycja z geolokalizacji Chromium: ' + m.state);
    assert.equal(await t.page.evaluate(() => document.getElementById('nt-integrated-route-iframe').getAttribute('allow')), 'geolocation');
    await t.end(); await t.context.close();
    const d = await setup(VIEWS[0], { fake: false });
    await d.open('Konto Gnesta', 'acc-1'); await d.start();
    const end2 = Date.now() + 8000; let n;
    while (Date.now() < end2) { n = await d.measure(); if (n.state === 'denied') break; await sleep(200); }
    assert.equal(n.state, 'denied', 'bez zgody: ' + n.state);
    await d.context.close();
  });

  // ===================== F. UI25-1.3 podczas nawigacji =====================
  await check('UI25-1.3: blokada przewijania strony pod planerem i brak przewijania dokumentu planera w trybie nawigacji', async () => {
    const t = await setup(VIEWS[0]);
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(P1, { to: 3 });
    const p = await t.page.evaluate(() => ({ cls: document.documentElement.classList.contains('nt-planner-open'), max: document.scrollingElement.scrollHeight - innerHeight }));
    assert.equal(p.cls, true); assert.ok(p.max <= 1, 'dokument główny bez zakresu przewijania: ' + p.max);
    const q = await t.f().evaluate(() => ({ max: document.scrollingElement.scrollHeight - innerHeight, rails: [...document.querySelectorAll('.nt-rail')].filter((r) => r.offsetParent).length }));
    assert.ok(q.max <= 1, 'dokument planera bez przewijania: ' + q.max); assert.equal(q.rails, 0, 'brak widocznych wskaźników C+ (panel planowania schowany)');
    await t.end();
    await t.context.close();
  });


  // ===================== E2.2.1 =====================
  const MK_DRAFT_ROUTE = () => {
    const M = window.NordicTripModel, I = window.NordicIntegratedTrip;
    let t = M.renameTrip(M.emptyTrip(), 'Tylko szkic');
    t = M.add(t, { lat: 59.3, lon: 17.5, name: 'Start', kind: 'start', mode: 'none' });
    t = M.add(t, { lat: 59.31, lon: 17.52, name: 'Cel', kind: 'parking', mode: 'drive' });
    return { id: 'acc-draft', name: 'Tylko szkic', versionBase: 'acc-draft', versionNumber: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', data: I.pack(t, {}), manualGaps: [] };
  };
  const center = (t) => t.f().evaluate(() => window.NTPlannerViewport.read());
  const far = (a, b) => Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * 0.51);

  await check('E2.2.1 planer: spóźniona jednorazowa lokalizacja nie przesuwa mapy i nie otwiera panelu (w trakcie, po końcu i po ponownym starcie)', async () => {
    const t = await setup(VIEWS[0]);
    await t.open('Konto Gnesta', 'acc-1');
    const req = () => t.f().evaluate(() => { window.__geo.deferGet = true; document.getElementById('nt-plan-locate-btn').click(); return window.__geo.pending.length; });
    const searchOpen = () => t.f().evaluate(() => !document.getElementById('nt-plan-search-box').hidden || !document.getElementById('nt-plan-search-status').hidden);
    // 1. żądanie przed startem → odpowiedź (sukces) w trakcie nawigacji
    assert.equal(await req(), 1);
    await t.start(); await t.travel(P1, { to: 4 });
    await sleep(1500); // NAV-02 A: płynny znacznik dojeżdża do ostatniego pomiaru (≤ 1,2 s) — pomiar mapy po zakończeniu animacji
    const c1 = await center(t);
    assert.equal(await t.f().evaluate(() => window.__geoResolve('ok', 59.6, 18.3)), 1);
    await sleep(300);
    const c2 = await center(t);
    assert.ok(far(c1, c2) < 1, 'mapa nie przesunięta przez stary odczyt (' + far(c1, c2).toFixed(1) + ' m)');
    assert.ok(far(c2, { lat: 59.6, lon: 18.3 }) > 10000);
    let m = await t.measure(); assert.equal(m.recenter, false, 'bez stanu D'); assert.equal(m.state, 'onRoute');
    assert.equal(await searchOpen(), false);
    await t.end();
    // 2. żądanie przed startem → start → koniec → ponowny start → odpowiedź (błąd) w drugiej sesji
    assert.equal(await req(), 1);
    await t.start(); await t.travel(P1, { to: 2 }); await t.end();
    await t.start(); await t.travel(P1, { to: 2 });
    assert.equal(await t.f().evaluate(() => window.__geoResolve('err')), 1); await sleep(200);
    assert.equal(await searchOpen(), false, 'błąd starego żądania nie otwiera panelu wyszukiwania');
    await t.end();
    // 3. żądanie przed startem → start → koniec → odpowiedź (sukces) po zakończeniu: także ignorowana
    assert.equal(await req(), 1);
    await t.start(); await t.travel(P1, { to: 2 }); await t.end(); await sleep(200);
    const c3 = await center(t);
    await t.f().evaluate(() => window.__geoResolve('ok', 59.6, 18.3)); await sleep(300);
    assert.ok(far(c3, await center(t)) < 1, 'po zakończeniu stary odczyt nadal ignorowany');
    // 4. kontrola: bez nawigacji jednorazowa lokalizacja działa jak dotąd
    assert.equal(await req(), 1);
    await t.f().evaluate(() => window.__geoResolve('ok', 59.6, 18.3)); await sleep(400);
    assert.ok(far(await center(t), { lat: 59.6, lon: 18.3 }) < 50, 'bez nawigacji mapa centruje się na lokalizacji');
    await t.context.close();
  });

  await check('E2.2.1 mapa główna: spóźniona jednorazowa lokalizacja nie przesuwa mapy, nie rysuje pozycji i nie odsłania mapy', async () => {
    const t = await setup(VIEWS[0]);
    await t.page.evaluate(FAKE_DEVICE, true);
    const main = () => t.page.evaluate(() => ({ c: window.NTMainViewport.read(), status: document.getElementById('map-action-status').textContent,
      circles: document.querySelectorAll('#map path.leaflet-interactive, #map .leaflet-overlay-pane path').length }));
    const req = () => t.page.evaluate(() => { window.__geo.deferGet = true; document.getElementById('nt-main-locate-btn').click(); return window.__geo.pending.length; });
    // w trakcie nawigacji
    assert.equal(await req(), 1);
    const before = await main();
    await t.open('Konto Gnesta', 'acc-1'); await t.start(); await t.travel(P1, { to: 3 });
    assert.equal(await t.page.evaluate(() => window.__geoResolve('ok', 59.6, 18.3)), 1); await sleep(300);
    let after = await main();
    assert.ok(far(before.c, after.c) < 1, 'mapa główna nie przesunięta'); assert.equal(after.circles, before.circles, 'bez warstwy pozycji');
    assert.doesNotMatch(after.status, /Twoja lokalizacja została pokazana/);
    // po zakończeniu i ponownym starcie (błąd)
    await t.end();
    await t.page.evaluate(() => { window.__geo.deferGet = true; document.getElementById('nt-main-locate-btn').click(); });
    await t.start(); await t.end(); await t.start(); await t.travel(P1, { to: 2 });
    await t.page.evaluate(() => window.__geoResolve('err')); await sleep(200);
    assert.doesNotMatch(await t.page.evaluate(() => document.getElementById('map-action-status').textContent), /Nie udało się odczytać/);
    await t.end();
    // kontrola: bez nawigacji działa jak dotąd
    await t.page.click('#nt-close-planner-btn'); await sleep(200);
    assert.equal(await req(), 1);
    await t.page.evaluate(() => window.__geoResolve('ok', 59.6, 18.3)); await sleep(300);
    after = await main();
    assert.match(after.status, /Twoja lokalizacja została pokazana/); assert.ok(far(after.c, { lat: 59.6, lon: 18.3 }) < 50);
    await t.context.close();
  });

  for (const view of [VIEWS[0], VIEWS[2]]) {
    await check('E2.2.1 ' + view.name + ': zoom kółkiem włącza stan D; przycisk „−”, centrowanie i programowy zoom nie', async () => {
      const t = await setup(view);
      await t.open('Konto Gnesta', 'acc-1');
      // start z zoomu powyżej limitu (18): programowe zejście do 16 bez stanu D
      await t.f().evaluate(() => { const v = window.NTPlannerViewport.read(); window.NTPlannerViewport.apply({ ...v, zoom: 18 }); });
      await t.start(); await t.travel(P1, { to: 6 });
      let m = await t.measure(); assert.equal(m.recenter, false, 'programowy limit zoomu i centrowanie bez stanu D');
      assert.equal(await t.f().evaluate(() => window.NTPlannerViewport.read().zoom), 16);
      // przycisk „−”
      await t.f().click('.leaflet-control-zoom-out'); await sleep(450);
      m = await t.measure(); assert.equal(m.recenter, false, 'NAV-02B.1.1: przycisk „−” zachowuje podążanie'); assert.equal(m.state, 'onRoute', 'nawigacja działa');
      await t.travel(P1, { from: 7, to: 9 });
      m = await t.measure(); assert.equal(m.recenter, false, 'kolejne odczyty: podążanie trwa');
      await t.travel(P1, { from: 10, to: 14 });
      m = await t.measure(); assert.equal(m.recenter, false, 'centrowanie po powrocie bez stanu D');
      // kółko myszy / gest
      const box = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
      await t.page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.4);
      await t.page.mouse.wheel(0, 400); await sleep(600);
      m = await t.measure(); assert.equal(m.recenter, true, 'ręczny zoom (kółko) → „Wróć do pozycji”');
      await t.travel(P1, { from: 15, to: 17 }); m = await t.measure(); assert.equal(m.recenter, true, 'kolejne odczyty nie kasują stanu D');
      await t.f().click('#nt-nav-recenter'); await sleep(200); m = await t.measure(); assert.equal(m.recenter, false);
      await t.end();
      assert.equal((await t.nav()).maxZoom, 19);
      await t.context.close();
    });
  }

  await check('E2.2.1: „Nawiguj” tylko z odcinkiem routed; trasa z samymi szkicami/lukami nie uruchamia GPS; częściowa działa', async () => {
    const t = await setup(VIEWS[0]);
    await t.page.evaluate(({ a, src }) => { const mk = new Function('return (' + src + ')()'); window.__ntFake.routes[a].push(mk()); }, { a: A.id, src: MK_DRAFT_ROUTE.toString() });
    await t.open('Tylko szkic', 'acc-draft'); await t.expand(); await sleep(400);
    const d = await t.f().evaluate(() => ({ row: document.getElementById('nt-nav-start-row').hidden, btn: document.getElementById('nt-nav-start').hidden }));
    assert.deepEqual(d, { row: true, btn: true }, '„Nawiguj” ukryty dla trasy bez wyznaczonego odcinka');
    await t.f().evaluate(() => document.getElementById('nt-nav-start').click()); await sleep(200); // wymuszone kliknięcie ukrytego przycisku
    const n = await t.f().evaluate(() => ({ watch: window.__geo.calls.watch, nav: window.NTPlannerNavState() }));
    assert.equal(n.watch, 0, 'brak obserwatora GPS'); assert.equal(n.nav.mode, false); assert.equal(n.nav.phase, 'idle');
    await t.open('Parking i szlak', 'acc-gap'); await t.expand(); await sleep(400);
    assert.equal(await t.f().evaluate(() => !document.getElementById('nt-nav-start').hidden), true, 'trasa częściowa (routed + szkic + luka): „Nawiguj” dostępny');
    await t.start();
    assert.equal(await t.f().evaluate(() => window.__geo.calls.watch), 1);
    await t.end();
    await t.context.close();
  });

  // ===================== E2.2.2 =====================
  let PNG = null; try { ({ PNG } = require('pngjs')); } catch (_) {}
  // Kolor piksela w środku znacznika punktu startowego (współrzędne strony głównej).
  const startMarkerPixel = async (t) => {
    const box = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
    const c = await t.f().evaluate(() => { const n = document.querySelector('.leaflet-marker-pane .number.start'); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    assert.ok(c, 'znacznik punktu startowego na mapie');
    const x = Math.round(box.x + c.x), y = Math.round(box.y + c.y);
    const png = PNG.sync.read(await t.page.screenshot({ clip: { x: x - 1, y: y - 1, width: 3, height: 3 } }));
    const i = (1 * png.width + 1) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2]];
  };
  const near = (rgb, ref, tol = 30) => rgb.every((v, k) => Math.abs(v - ref[k]) <= tol);
  const BLUE = [47, 128, 237], GREY = [138, 148, 143];
  const posInfo = (t) => t.f().evaluate(() => {
    const pane = document.querySelector('.leaflet-ntNavPosition-pane'), mp = document.querySelector('.leaflet-marker-pane');
    const paths = [...document.querySelectorAll('.nt-nav-position')];
    return { pane: !!pane, paneZ: pane ? getComputedStyle(pane).zIndex : null, paneEvents: pane ? getComputedStyle(pane).pointerEvents : null, markerZ: getComputedStyle(mp).zIndex,
      inPane: paths.length > 0 && paths.every((e) => pane && pane.contains(e)), live: document.querySelectorAll('.nt-nav-position-live').length,
      accuracy: document.querySelectorAll('.nt-nav-position-accuracy').length, stale: document.querySelectorAll('.nt-nav-position-stale').length,
      staleFill: document.querySelector('.nt-nav-position-stale')?.getAttribute('fill') || '', position: window.NTPlannerNavState().position };
  });
  for (const view of [VIEWS[0], VIEWS[2]]) {
    await check('E2.2.2 ' + view.name + ': pierwszy pomiar poza trasą, utrata i odzyskanie GPS, pozycja nad punktem startowym', async () => {
      assert.ok(PNG, 'brak pakietu pngjs (npm install --no-save pngjs)');
      const t = await setup(view);
      await t.open('Konto Gnesta', 'acc-1');
      await t.start();
      let m = await t.measure(); assert.equal(m.state, 'waiting'); assert.equal(m.dot, false);
      // 1. Pierwszy przyjęty pomiar 300 m od trasy: „Sprawdzam pozycję”, nie „Na trasie”.
      const far = walkLine(R1, 80, 300);
      await t.emit(far[2]);
      m = await t.measure(); assertPanel(m, view, 'sprawdzanie');
      assert.equal(m.state, 'checking'); assert.equal(m.status, 'Sprawdzam pozycję'); assert.equal(m.dot, false);
      await t.shot('E222-01-sprawdzam-pozycje');
      await t.emit(far[3]);
      m = await t.measure(); assert.equal(m.state, 'checking', '2. odczyt: nadal sprawdzanie');
      await t.emit(far[4]);
      m = await t.measure(); assert.equal(m.state, 'offRoute', '3. odczyt: potwierdzone zejście');
      // 2. Pozycja dokładnie w punkcie startowym (te same współrzędne): niebieska kropka NAD znacznikiem startu.
      await t.emit(R1[0]);
      m = await t.measure(); assert.equal(m.state, 'onRoute'); assert.equal(m.dot, true);
      let p = await posInfo(t);
      assert.deepEqual([p.pane, p.paneZ, p.paneEvents, p.markerZ, p.inPane, p.live, p.accuracy, p.stale, p.position], [true, '640', 'none', '600', true, 1, 1, 0, 'live']);
      await sleep(300);
      let px = await startMarkerPixel(t);
      assert.ok(near(px, BLUE), 'środek znacznika startu zakryty niebieską kropką: ' + px);
      await t.shot('E222-02-pozycja-nad-startem');
      // 3. Utrata GPS: > 30 s bez pomiaru (rzeczywisty czas) → „Brak sygnału GPS” i szara kropka bez koła dokładności.
      await sleep(29_000);
      // NAV-02A.2 D-1 (zmiana zamierzona): po 29 s bez pomiaru pozycja nieaktualna („Pozycja sprzed 29 s”), jeszcze bez utraty sygnału.
      m = await t.measure(); assert.equal(m.state, 'aged', '< 30 s: bez utraty, pozycja nieaktualna'); assert.match(m.status, /^Pozycja sprzed (29|30) s$/);
      await sleep(3_000);
      m = await t.measure(); assertPanel(m, view, 'utrata');
      assert.equal(m.state, 'noSignal'); assert.match(m.status, /^Brak sygnału GPS · 3\d s$/);
      p = await posInfo(t);
      assert.deepEqual([p.inPane, p.live, p.accuracy, p.stale, p.staleFill, p.position], [true, 0, 0, 1, '#8a948f', 'stale']);
      px = await startMarkerPixel(t);
      assert.ok(near(px, GREY), 'szara kropka nad znacznikiem startu: ' + px);
      await t.shot('E222-03-utrata-gps-szara');
      // 4. Odzyskanie poza trasą: stare potwierdzenie nie daje „Na trasie”.
      await t.emit(far[6]);
      m = await t.measure(); assert.equal(m.state, 'checking', 'po odzyskaniu: sprawdzanie'); assert.equal(m.dot, false);
      p = await posInfo(t); assert.deepEqual([p.live, p.accuracy, p.stale, p.position], [1, 1, 0, 'live']);
      await t.shot('E222-04-odzyskanie-poza-trasa');
      await t.emit(far[7]); await t.emit(far[8]);
      m = await t.measure(); assert.equal(m.state, 'offRoute');
      // 5. Powrót na trasę → „Na trasie”.
      await t.emit(R1[0]);
      m = await t.measure(); assert.equal(m.state, 'onRoute'); assert.equal(m.dot, true);
      await t.end();
      m = await t.measure(); assert.equal(m.visible, false);
      assert.equal(await t.f().evaluate(() => document.querySelectorAll('.nt-nav-position').length), 0, 'warstwa pozycji usunięta');
      assert.equal((await t.nav()).routeUnchanged, true);
      await t.context.close();
    });
  }

  // ===================== E2.3: jednorazowa lokalizacja (celownik) =====================
  const LOC_INFO = () => {
    const pane = document.querySelector('.leaflet-ntLocate-pane'), mp = document.querySelector('.leaflet-marker-pane');
    const paths = [...document.querySelectorAll('.nt-locate-position')], live = document.querySelector('.nt-locate-position-live');
    const st = document.querySelector('.nt-locate-position-stale');
    return { pane: !!pane, z: pane ? getComputedStyle(pane).zIndex : null, ev: pane ? getComputedStyle(pane).pointerEvents : null, markerZ: mp ? getComputedStyle(mp).zIndex : null,
      inPane: paths.length > 0 && paths.every((e) => pane && pane.contains(e)), total: paths.length,
      live: document.querySelectorAll('.nt-locate-position-live').length, acc: document.querySelectorAll('.nt-locate-position-accuracy').length,
      stale: document.querySelectorAll('.nt-locate-position-stale').length,
      liveStyle: live ? [live.getAttribute('fill'), live.getAttribute('stroke'), live.getAttribute('stroke-width')].join(' ') : '',
      staleFill: st ? st.getAttribute('fill') : '',
      center: (() => { const e = live || st; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })(),
      navDots: document.querySelectorAll('.nt-nav-position').length };
  };
  const BTN = (id) => { const b = document.getElementById(id), r = b.getBoundingClientRect(), cs = getComputedStyle(b);
    return { busy: b.classList.contains('nt-locating'), aria: b.getAttribute('aria-busy'), w: r.width, h: r.height, x: r.left, y: r.top, pad: cs.padding, border: cs.borderTopWidth, bg: cs.backgroundColor,
      anim: getComputedStyle(b.querySelector('svg')).animationName }; };
  const pagePixel = async (t, x, y, inFrame) => {
    let ox = 0, oy = 0;
    if (inFrame) { const box = await t.page.locator('#nt-integrated-route-iframe').boundingBox(); ox = box.x; oy = box.y; }
    const X = Math.round(ox + x), Y = Math.round(oy + y);
    const png = PNG.sync.read(await t.page.screenshot({ clip: { x: X - 1, y: Y - 1, width: 3, height: 3 } }));
    const i = (1 * png.width + 1) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2]];
  };
  const LIVE_STYLE = '#2f80ed #ffffff 3';

  for (const view of [VIEWS[0], VIEWS[2]]) {
    await check('E2.3 ' + view.name + ': planer — celownik: oczekiwanie bez zmiany wymiarów, kropka nad startem bez przechwytywania dotyku, przekazanie do NAV-01', async () => {
      assert.ok(PNG, 'brak pakietu pngjs');
      const t = await setup(view);
      await t.open('Konto Gnesta', 'acc-1');
      await sleep(300);
      const b0 = await t.f().evaluate(BTN, 'nt-plan-locate-btn');
      assert.equal(await t.f().evaluate(() => { window.__geo.deferGet = true; document.getElementById('nt-plan-locate-btn').click(); return window.__geo.pending.length; }), 1);
      const b1 = await t.f().evaluate(BTN, 'nt-plan-locate-btn');
      assert.equal(b1.busy, true, 'oczekiwanie widoczne'); assert.equal(b1.aria, 'true'); assert.equal(b1.anim, 'nt-locate-wait');
      assert.deepEqual([b1.w, b1.h, b1.x, b1.y, b1.pad, b1.border, b1.bg], [b0.w, b0.h, b0.x, b0.y, b0.pad, b0.border, b0.bg], 'wymiary i wygląd przycisku bez zmian');
      await t.shot('E23-01-planer-oczekiwanie');
      // Pozycja dokładnie w punkcie startowym (te same współrzędne co start trasy R1).
      assert.equal(await t.f().evaluate(([a, b]) => window.__geoResolveAt(a, b, 20), R1[0]), 1);
      await sleep(350);
      const b2 = await t.f().evaluate(BTN, 'nt-plan-locate-btn'); assert.equal(b2.busy, false); assert.equal(b2.aria, null); assert.equal(b2.anim, 'none');
      let L = await t.f().evaluate(LOC_INFO);
      assert.deepEqual([L.pane, L.z, L.ev, L.markerZ, L.inPane, L.live, L.acc, L.stale, L.liveStyle], [true, '640', 'none', '600', true, 1, 1, 0, LIVE_STYLE]);
      assert.equal(await t.f().evaluate(() => window.NTPlannerViewport.read().zoom), 16);
      assert.ok(near(await startMarkerPixel(t), BLUE), 'niebieska kropka nad znacznikiem startu');
      // Dotyk w środku kropki trafia w znacznik startu (warstwa pozycji go nie przechwytuje).
      const hit = await t.f().evaluate(() => { const n = document.querySelector('.leaflet-marker-pane .number.start'); const r = n.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const e = document.elementFromPoint(x, y); window.__startHit = 0; n.closest('.leaflet-marker-icon').addEventListener('click', () => { window.__startHit++; }, { once: true });
        return { x, y, inMarker: !!(e && e.closest('.leaflet-marker-pane')), inLocate: !!(e && e.closest('.leaflet-ntLocate-pane')) }; });
      assert.equal(hit.inMarker, true, 'elementFromPoint = znacznik startu'); assert.equal(hit.inLocate, false);
      const box = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
      await t.page.mouse.click(box.x + hit.x, box.y + hit.y); await sleep(250);
      assert.equal(await t.f().evaluate(() => window.__startHit), 1, 'kliknięcie dotarło do znacznika startu');
      await t.f().evaluate(() => document.querySelector('.leaflet-popup-close-button')?.click());
      await t.shot('E23-02-planer-kropka-nad-startem');
      // Start nawigacji: znacznik jednorazowy znika, pozycję pokazuje tylko NAV-01 (bez duplikatu).
      await t.start();
      L = await t.f().evaluate(LOC_INFO); assert.equal(L.total, 0, 'jednorazowy znacznik usunięty przy starcie nawigacji');
      await t.emit(R1[0]); await sleep(150); // znacznik rysowany w następnej klatce animacji
      L = await t.f().evaluate(LOC_INFO); assert.equal(L.total, 0); assert.equal(L.navDots, 2, 'NAV-01: kropka + koło');
      assert.equal(await t.f().evaluate(() => document.querySelectorAll('.leaflet-ntLocate-pane path, .leaflet-ntNavPosition-pane path').length), 2, 'jedna pozycja na mapie');
      // Celownik w trakcie nawigacji: bez odczytu GPS.
      const gets = await t.f().evaluate(() => window.__geo.calls.get);
      await t.f().evaluate(() => document.getElementById('nt-plan-locate-btn').click());
      assert.equal(await t.f().evaluate(() => window.__geo.calls.get), gets);
      await t.shot('E23-03-nawigacja-jedna-kropka');
      await t.end(); await sleep(200);
      L = await t.f().evaluate(LOC_INFO); assert.equal(L.total, 0, 'po „Zakończ” znacznik jednorazowy nie wraca'); assert.equal(L.navDots, 0);
      // Kontrola: po zakończeniu celownik działa jak przed nawigacją.
      await t.f().evaluate(() => { window.__geo.deferGet = true; document.getElementById('nt-plan-locate-btn').click(); });
      await t.f().evaluate(([a, b]) => window.__geoResolveAt(a, b, 20), R1[1]); await sleep(300);
      L = await t.f().evaluate(LOC_INFO); assert.deepEqual([L.live, L.acc], [1, 1]);
      await t.context.close();
    });

    await check('E2.3 ' + view.name + ': mapa główna — ten sam wygląd co planer, oczekiwanie, usunięcie przy starcie nawigacji w planerze', async () => {
      assert.ok(PNG, 'brak pakietu pngjs');
      const t = await setup(view);
      await t.page.evaluate(FAKE_DEVICE, true);
      const b0 = await t.page.evaluate(BTN, 'nt-main-locate-btn');
      await t.page.evaluate(() => { window.__geo.deferGet = true; document.getElementById('nt-main-locate-btn').click(); });
      const b1 = await t.page.evaluate(BTN, 'nt-main-locate-btn');
      assert.equal(b1.busy, true); assert.equal(b1.anim, 'nt-locate-wait');
      assert.deepEqual([b1.w, b1.h, b1.x, b1.y, b1.pad, b1.border, b1.bg], [b0.w, b0.h, b0.x, b0.y, b0.pad, b0.border, b0.bg], 'wymiary przycisku bez zmian');
      await t.page.evaluate(() => window.__geoResolveAt(59.3, 18.06, 20)); await sleep(350);
      let L = await t.page.evaluate(LOC_INFO);
      assert.deepEqual([L.pane, L.z, L.ev, L.markerZ, L.inPane, L.live, L.acc, L.stale, L.liveStyle], [true, '640', 'none', '600', true, 1, 1, 0, LIVE_STYLE]);
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('#map path').length - document.querySelectorAll('#map .nt-locate-position').length >= 0), true);
      assert.ok(near(await pagePixel(t, L.center.x, L.center.y, false), BLUE), 'wyraźna niebieska kropka');
      assert.match(await t.page.evaluate(() => document.getElementById('map-action-status').textContent), /^Twoja lokalizacja została pokazana na mapie \(dokładność ok\. 20 m\)\.$/);
      assert.equal((await t.page.evaluate(BTN, 'nt-main-locate-btn')).busy, false);
      await t.shot('E23-04-mapa-glowna-kropka');
      // Start nawigacji w planerze usuwa znacznik jednorazowy mapy głównej; celownik mapy głównej zablokowany w nawigacji.
      await t.open('Konto Gnesta', 'acc-1'); await t.start();
      L = await t.page.evaluate(LOC_INFO); assert.equal(L.total, 0, 'mapa główna: znacznik jednorazowy usunięty przy starcie nawigacji');
      const gets = await t.page.evaluate(() => window.__geo.calls.get);
      await t.page.evaluate(() => document.getElementById('nt-main-locate-btn').click());
      assert.equal(await t.page.evaluate(() => window.__geo.calls.get), gets, 'celownik mapy głównej nie pyta GPS w trakcie nawigacji');
      await t.end(); await t.page.click('#nt-close-planner-btn'); await sleep(200);
      L = await t.page.evaluate(LOC_INFO); assert.equal(L.total, 0, 'po zakończeniu nie wraca');
      await t.context.close();
    });
  }

  for (const view of [VIEWS[0], VIEWS[2]]) {
    await check('E2.3.1 ' + view.name + ': ponowny celownik usuwa poprzedni znacznik od razu — odmowa, przekroczenie czasu, nieaktualny pomiar (mapa główna i planer)', async () => {
      const t = await setup(view);
      await t.page.evaluate(FAKE_DEVICE, true);
      const click = (ev, id) => ev.evaluate((b) => { window.__geo.deferGet = true; document.getElementById(b).click(); return window.__geo.pending.length; }, id);
      const state = async (ev, id) => { const L = await ev.evaluate(LOC_INFO), b = await ev.evaluate(BTN, id); return { total: L.total, busy: b.busy, anim: b.anim, w: b.w, h: b.h }; };
      const run = async (ev, id, statusText) => {
        const b0 = await ev.evaluate(BTN, id);
        for (const [label, finish, re] of [
          ['odmowa uprawnień', () => ev.evaluate(() => window.__geoReject(1)), /Sprawdź uprawnienia/],
          ['przekroczenie czasu', () => ev.evaluate(() => window.__geoReject(3)), /Sprawdź uprawnienia/],
          ['nieaktualny pomiar', () => ev.evaluate(() => window.__geoResolveAt(59.31, 18.07, 20, 61_000)), /nieaktualny/]]) {
          // znacznik z poprzedniego odczytu
          assert.equal(await click(ev, id), 1);
          await ev.evaluate(() => window.__geoResolveAt(59.3, 18.06, 20)); await sleep(250);
          let s = await state(ev, id); assert.equal(s.total, 2, label + ': znacznik przed ponownym żądaniem');
          // ponowne żądanie: znacznik znika od razu, celownik pulsuje, wymiary bez zmian
          assert.equal(await click(ev, id), 1); await sleep(120);
          s = await state(ev, id);
          assert.deepEqual([s.total, s.busy, s.anim, s.w, s.h], [0, true, 'nt-locate-wait', b0.w, b0.h], label + ': oczekiwanie bez starego znacznika');
          assert.equal(await finish(), 1); await sleep(250);
          s = await state(ev, id);
          assert.deepEqual([s.total, s.busy, s.anim], [0, false, 'none'], label + ': po zakończeniu bez znacznika');
          assert.match(await statusText(), re, label + ': komunikat');
          await sleep(300); assert.equal((await ev.evaluate(LOC_INFO)).total, 0, label + ': stary znacznik nie wraca');
        }
      };
      await run(t.page, 'nt-main-locate-btn', () => t.page.evaluate(() => document.getElementById('map-action-status').textContent));
      await t.shot('E231-01-mapa-glowna-po-bledzie');
      await t.open('Konto Gnesta', 'acc-1');
      await run(t.f(), 'nt-plan-locate-btn', () => t.f().evaluate(() => document.getElementById('nt-plan-search-status').textContent));
      await t.shot('E231-02-planer-po-bledzie');
      await t.context.close();
    });
  }

  await check('E2.3 telefon 390: znacznik zostaje podczas wskazywania startu, punktów pośrednich i celu; dotyk w kropkę wskazuje punkt', async () => {
    const t = await setup(VIEWS[0]);
    await t.page.evaluate(() => document.getElementById('nt-open-planner-btn').click());
    await h.plannerReady(t.page); await sleep(600);
    await t.f().evaluate(() => { window.__geo.deferGet = true; document.getElementById('nt-plan-locate-btn').click(); });
    await t.f().evaluate(() => window.__geoResolveAt(59.3, 18.06, 20)); await sleep(350);
    let L = await t.f().evaluate(LOC_INFO); assert.deepEqual([L.live, L.acc], [1, 1]);
    const box = await t.page.locator('#nt-integrated-route-iframe').boundingBox();
    const wps = async () => JSON.parse((await h.plannerState(t.page)).waypoints);
    const tapAt = async (x, y) => { await t.page.touchscreen.tap(box.x + x, box.y + y); await sleep(700); };
    // Bez wyznaczania trasy przez sieć (cel uruchamia automatyczne obliczenie): fetch w ramce planera odrzucany lokalnie.
    await t.f().evaluate(() => { window.fetch = () => Promise.reject(new Error('test: bez sieci')); });
    const pickKind = (id) => t.f().evaluate((b) => document.getElementById(b).click(), id);
    // Start: tryb „Samochód”, „Start” i dotyk dokładnie w środek kropki.
    await pickKind('add-drive-stage'); await pickKind('quick-start'); await sleep(300);
    assert.equal(await t.f().evaluate(() => getComputedStyle(document.getElementById('map')).cursor), 'crosshair', 'wskazywanie startu');
    L = await t.f().evaluate(LOC_INFO); assert.deepEqual([L.live, L.acc], [1, 1], 'znacznik podczas wskazywania startu');
    await tapAt(L.center.x, L.center.y);
    let w = await wps();
    assert.equal(w.length, 1, 'start wskazany dotykiem w kropkę: ' + JSON.stringify(w));
    assert.ok(Math.hypot((w[0].lat - 59.3) * 111320, (w[0].lon - 18.06) * 111320 * 0.51) < 15, 'start w miejscu kropki');
    L = await t.f().evaluate(LOC_INFO); assert.deepEqual([L.live, L.acc], [1, 1], 'znacznik po wskazaniu startu');
    assert.ok(near(await pagePixel(t, L.center.x, L.center.y, true), BLUE), 'kropka nad nowym znacznikiem startu');
    await t.shot('E23-05-start-na-pozycji');
    // Punkt pośredni i cel: dotyk mapy obok pozycji.
    for (const [btn, dx, k] of [['quick-point', 80, 'pośredni'], ['quick-goal', -80, 'cel']]) {
      const before = (await wps()).length;
      await pickKind(btn); await sleep(300);
      L = await t.f().evaluate(LOC_INFO); assert.deepEqual([L.live, L.acc], [1, 1], 'znacznik podczas wskazywania: ' + k);
      await tapAt(L.center.x + dx, L.center.y - 70);
      w = await wps();
      assert.equal(w.length, before + 1, k + ' wskazany: ' + JSON.stringify(w));
      L = await t.f().evaluate(LOC_INFO); assert.deepEqual([L.live, L.acc], [1, 1], 'znacznik po wskazaniu: ' + k);
    }
    assert.equal((await wps()).length, 3);
    assert.equal(L.z, '640');
    await t.shot('E23-06-punkty-i-pozycja');
    await t.context.close();
  });

  await check('E2.3 Mac 1440: wygaszanie w czasie rzeczywistym — 60 s → szara bez koła, 5 min → brak znacznika (mapa główna i planer)', async () => {
    const t = await setup(VIEWS[2]);
    await t.page.evaluate(FAKE_DEVICE, true);
    const run = async (ev, id) => {
      await ev.evaluate((b) => { window.__geo.deferGet = true; document.getElementById(b).click(); }, id);
      await ev.evaluate(() => window.__geoResolveAt(59.3, 18.06, 20, 58_800)); await sleep(200);
      let L = await ev.evaluate(LOC_INFO); assert.deepEqual([L.live, L.acc, L.stale], [1, 1, 0], id + ': 58,8 s aktualna');
      await sleep(1600);
      L = await ev.evaluate(LOC_INFO); assert.deepEqual([L.live, L.acc, L.stale, L.staleFill], [0, 0, 1, '#8a948f'], id + ': po 60 s szara bez koła');
      await ev.evaluate((b) => { window.__geo.deferGet = true; document.getElementById(b).click(); }, id);
      await ev.evaluate(() => window.__geoResolveAt(59.3, 18.06, 20, 59_000)); await sleep(200);
      L = await ev.evaluate(LOC_INFO); assert.deepEqual([L.live, L.acc], [1, 1], id + ': 59 s przy odbiorze = aktualna');
      // Odczyt starszy niż 60 s w chwili odbioru: odrzucony.
      await ev.evaluate((b) => { window.__geo.deferGet = true; document.getElementById(b).click(); }, id);
      await ev.evaluate(() => window.__geoResolveAt(59.31, 18.07, 20, 61_000)); await sleep(200);
      return ev;
    };
    await run(t.page, 'nt-main-locate-btn');
    assert.match(await t.page.evaluate(() => document.getElementById('map-action-status').textContent), /nieaktualny/);
    // 5 min: wymuszony przez zegar strony (przeliczenie przy powrocie do aplikacji)
    await t.page.evaluate(() => { const real = Date.now; const shift = 300_000; Date.now = () => real() + shift; document.dispatchEvent(new Event('visibilitychange')); });
    let L = await t.page.evaluate(LOC_INFO); assert.equal(L.total, 0, 'mapa główna: po 5 min brak znacznika');
    assert.equal((await t.page.evaluate(() => window.NTMainLocateState())).hasTimer, false);
    await t.open('Konto Gnesta', 'acc-1');
    await run(t.f(), 'nt-plan-locate-btn');
    await t.f().evaluate(() => { const real = Date.now; Date.now = () => real() + 300_000; document.dispatchEvent(new Event('visibilitychange')); });
    L = await t.f().evaluate(LOC_INFO); assert.equal(L.total, 0, 'planer: po 5 min brak znacznika');
    await t.context.close();
  });

  assert.deepEqual(h.errors, [], 'błędy JavaScript: ' + JSON.stringify(h.errors));
  console.log('PASS: bez błędów JavaScript i bez połączeń z prawdziwym Supabase'); passed++; total++;
  console.log('NAV-01 E2.2 + E2.2.1 + E2.2.2 + E2.3 + E2.3.1: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL'));
  if (passed !== total) process.exitCode = 1;
  await browser.close();
})();
