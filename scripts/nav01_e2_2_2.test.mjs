// NAV-01 / E2.2.2: weryfikacja pozycji przed „Na trasie”, szara pozycja po utracie GPS, pozycja nad znacznikami.
// Uruchomienie: node --test scripts/nav01_e2_2_2.test.mjs
// Symulowane środowisko (GPS, zegar, timery) jak w nav_ui.test.mjs. Trasy budowane prawdziwym modelem planera.
// Współrzędne testowe są fikcyjne (siatka metryczna wokół 59,3° N 18,0° E) — żadnych rzeczywistych pozycji.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const M = require('../staging-trips/route-model.js');
const R = require('../staging-trips/routing-core.js');
const I = require('../staging-trips-integrated/integration-model.js');
const APP = '../staging-account-edit-preview-20261204/';
const N = require(APP + 'nav-core.js');
const T = require(APP + 'nav-texts.js');
const U = require(APP + 'nav-ui.js');
const read = (f, base = APP) => readFileSync(new URL(base + f, import.meta.url), 'utf8');

// ---------- geometria testowa ----------
const LAT0 = 59.3, LON0 = 18.0, MLAT = 111320, MLON = 111320 * Math.cos(LAT0 * Math.PI / 180);
const ll = (x, y) => ({ lat: Math.round((LAT0 + y / MLAT) * 1e6) / 1e6, lon: Math.round((LON0 + x / MLON) * 1e6) / 1e6 });
function densify(pts, step = 20) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}
const lengthOf = (pts) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
function along(pts, d, side = 0) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + len >= d || i === pts.length - 1) {
      const t = len ? Math.min(1, Math.max(0, (d - acc) / len)) : 0, nx = -(b[1] - a[1]) / (len || 1), ny = (b[0] - a[0]) / (len || 1);
      return ll(a[0] + (b[0] - a[0]) * t + nx * side, a[1] + (b[1] - a[1]) * t + ny * side);
    }
    acc += len;
  }
}
function makeTrip(start, legs) {
  let trip = M.emptyTrip();
  trip = M.add(trip, { ...ll(...start), name: 'Start', kind: 'start' });
  legs.forEach((l, i) => { trip = M.add(trip, { ...ll(...l.to), name: 'P' + (i + 1), kind: i === legs.length - 1 ? 'finish' : 'stop', mode: l.mode }); });
  const routes = Object.create(null);
  const before = R.displaySegments(trip, {});
  legs.forEach((l, i) => {
    if (!l.route) return;
    const key = before[i].key, points = densify(l.route).map((p) => ll(...p));
    routes[key] = { key, mode: l.mode, source: 'osm-routing', status: 'routed', legalAccess: 'unverified', points, km: lengthOf(densify(l.route)) / 1000, timeSeconds: l.timeSeconds ?? null };
  });
  const packed = I.pack(trip, routes);
  return { routes: packed.routes, segments: R.displaySegments(packed.trip, packed.routes) };
}
const straight = (L) => makeTrip([0, 0], [{ to: [L, 0], mode: 'drive', route: [[0, 0], [L, 0]] }]);

// ---------- symulowane środowisko przeglądarki ----------
function sim({ secure = true, geo = true, wake = 'grant' } = {}) {
  let now = 1_700_000_000_000, nextId = 1;
  const intervals = new Map(), watchers = new Map(), cleared = [];
  const visCbs = new Set(), hideCbs = new Set();
  let visible = true;
  const wakeLog = { requests: 0, releases: 0, sentinels: [], pending: [] };
  const env = {
    secure,
    geo: geo ? {
      watch(ok, err, opt) { const id = nextId++; watchers.set(id, { ok, err, opt }); return id; },
      clear(id) { const w = watchers.get(id); if (w) { cleared.push(w); watchers.delete(id); } }
    } : null,
    wakeLock: wake === 'none' ? null : {
      request() {
        wakeLog.requests++;
        if (wake === 'deny') return Promise.reject(Object.assign(Error('NotAllowedError'), { name: 'NotAllowedError' }));
        if (wake === 'manual') return new Promise((res, rej) => wakeLog.pending.push({ res, rej }));
        return Promise.resolve(makeSentinel());
      }
    },
    now: () => now,
    setInterval(fn, ms) { const id = nextId++; intervals.set(id, { fn, ms, next: now + ms }); return id; },
    clearInterval(id) { intervals.delete(id); },
    isVisible: () => visible,
    onVisibility(cb) { visCbs.add(cb); return () => visCbs.delete(cb); },
    onPageHide(cb) { hideCbs.add(cb); return () => hideCbs.delete(cb); }
  };
  function makeSentinel() {
    const listeners = [];
    const s = { released: false, addEventListener(t, f) { if (t === 'release') listeners.push(f); },
      release() { if (!s.released) { s.released = true; wakeLog.releases++; listeners.forEach((f) => f()); } return Promise.resolve(); },
      systemRelease() { if (!s.released) { s.released = true; listeners.forEach((f) => f()); } } };
    wakeLog.sentinels.push(s);
    return s;
  }
  const api = {
    env, wakeLog, makeSentinel,
    get now() { return now; },
    watchers: () => watchers.size,
    timers: () => intervals.size,
    listeners: () => visCbs.size + hideCbs.size,
    options: () => [...watchers.values()][0]?.opt,
    // upływ czasu: timery wykonywane w kolejności, co ms
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let best = null;
        for (const [id, t] of intervals) if (t.next <= end && (!best || t.next < best[1].next)) best = [id, t];
        if (!best) break;
        now = best[1].next; best[1].next += best[1].ms; best[1].fn();
      }
      now = end;
    },
    // odczyt GPS (timestamp = chwila pomiaru; domyślnie teraz)
    emit(p, { accuracy = 8, age = 0, timestamp } = {}) {
      const pos = { coords: { latitude: p.lat, longitude: p.lon, accuracy }, timestamp: timestamp ?? now - age };
      for (const w of [...watchers.values()]) w.ok(pos);
    },
    emitLate(p) { const pos = { coords: { latitude: p.lat, longitude: p.lon, accuracy: 8 }, timestamp: now }; for (const w of cleared) w.ok(pos); },
    errorLate(code) { for (const w of cleared) w.err({ code }); },
    error(code) { for (const w of [...watchers.values()]) w.err({ code }); },
    setVisible(v) { visible = v; for (const cb of [...visCbs]) cb(v); },
    pagehide() { for (const cb of [...hideCbs]) cb(); }
  };
  return api;
}
function controller(s, extraHooks = {}) {
  const log = { views: [], positions: [], ended: [] };
  const c = U.createController({ core: N, texts: T, env: s.env, hooks: {
    render: (v) => log.views.push(v), position: (p) => log.positions.push(p), ended: (r, ref) => log.ended.push({ r, ref }), ...extraHooks } });
  return { c, log, view: () => log.views.at(-1) };
}
const flush = () => new Promise((r) => setImmediate(r));
// Jazda przez kontroler: co dt ms upływ czasu (ticki) i odczyt GPS w punkcie d.
function travel(s, pts, { v = 10, from = 0, to = lengthOf(pts), side = 0, dt = 1000, acc = 8, onStep } = {}) {
  for (let d = from; d <= to + 1e-9; d += v * dt / 1000) { s.advance(dt); s.emit(along(pts, d, side), { accuracy: acc }); onStep?.(d); }
}
const statuses = (views) => [...new Set(views.map((v) => v.state))];
function assertReleased(s, c) {
  assert.equal(s.watchers(), 0, 'obserwator GPS zatrzymany'); assert.equal(s.timers(), 0, 'timer zatrzymany');
  assert.equal(s.wakeLog.sentinels.filter((x) => !x.released).length, 0, 'Wake Lock zwolniony');
  const i = c.info(); assert.equal(i.watching, false); assert.equal(i.ticking, false);
}

const ROUTE = [[0, 0], [1000, 0]];
const ON = (x) => ll(x, 0), OFF = (x, y = 300) => ll(x, y);
const startNav = () => { const s = sim(), t = straight(1000), h = controller(s); assert.equal(h.c.start({ segments: t.segments }, { id: 'r' }).ok, true); return { s, ...h }; };
// NAV-02 A: position() niesie też heading, speed, timestamp (tylko do znacznika) — porównania E2.2.2 na polach E2.2.2.
const lastPos = (log) => { const p = log.positions.at(-1); if (!p) return p; const { heading, speed, timestamp, ...rest } = p; return rest; };
const noOnRoute = (views, where) => assert.ok(!views.some((v) => v.state === 'onRoute' || v.status.startsWith('Na trasie') || v.dot), where + ': przedwczesne „Na trasie”');

// =====================================================================
// 1. Początkowa weryfikacja pozycji (D1 wariant a)
// =====================================================================
test('E2.2.2 start przed pierwszą pozycją: tylko „Czekam na pierwszą pozycję”, bez kropki i bez znacznika', () => {
  const { s, c, log, view } = startNav();
  assert.equal(view().state, 'waiting'); assert.equal(view().status, 'Czekam na pierwszą pozycję'); assert.equal(view().dot, false);
  s.advance(45_000); // 45 s bez pomiaru — nadal oczekiwanie, nigdy „Brak sygnału” ani „Na trasie”
  s.emit(ON(0), { accuracy: 200 }); // odczyt odrzucony (dokładność) — nie potwierdza pozycji
  s.emit(ON(0), { age: 60_000 });   // odczyt odrzucony (za stary)
  s.advance(3000);
  noOnRoute(log.views, 'przed pierwszym przyjętym pomiarem');
  assert.deepEqual(statuses(log.views), ['waiting']);
  assert.equal(log.positions.length, 0, 'brak znacznika przed przyjętym pomiarem');
  assert.equal(c.info().position, 'none');
});
test('E2.2.2 pierwszy pomiar NA trasie: od razu „Na trasie” z kropką i zwykły znacznik', () => {
  const { s, c, log, view } = startNav();
  s.advance(1000); s.emit(ON(100));
  assert.equal(view().state, 'onRoute'); assert.equal(view().status, 'Na trasie'); assert.equal(view().dot, true);
  assert.deepEqual(lastPos(log), { lat: ON(100).lat, lon: ON(100).lon, accuracy: 8, follow: true, stale: false, aged: false, mode: 'drive' });
  assert.equal(c.info().position, 'live');
});
for (const [label, y] of [['300 m', 300], ['tuż za progiem (65 m)', 65]]) {
  test('E2.2.2 pierwszy przyjęty pomiar POZA trasą (' + label + '): „Sprawdzam pozycję”, nigdy „Na trasie”; 3. odczyt → „Poza trasą”', () => {
    const { s, log, view } = startNav();
    s.advance(1000); s.emit(OFF(200, y));
    assert.equal(view().state, 'checking'); assert.equal(view().status, 'Sprawdzam pozycję'); assert.equal(view().dot, false);
    s.advance(1000); s.emit(OFF(205, y));
    assert.equal(view().state, 'checking');
    noOnRoute(log.views, 'pierwsze odczyty poza trasą');
    s.advance(1000); s.emit(OFF(210, y));
    assert.equal(view().state, 'offRoute'); assert.match(view().status, /^Poza trasą · /);
    assert.equal(lastPos(log).stale, false, 'znacznik pozycji pokazuje aktualny pomiar (niebieski)');
  });
}
test('E2.2.2 pierwszy pomiar poza trasą, potem dojazd do trasy: „Sprawdzam pozycję” → „Na trasie” dopiero po dopasowaniu', () => {
  const { s, log, view } = startNav();
  s.advance(1000); s.emit(OFF(100, 200));
  assert.equal(view().state, 'checking');
  s.advance(1000); s.emit(ON(100));
  assert.equal(view().state, 'onRoute'); assert.equal(view().dot, true);
  assert.deepEqual(statuses(log.views), ['waiting', 'checking', 'onRoute']);
});
test('E2.2.2 bez zmiany zasad: po potwierdzeniu „Na trasie” pojedynczy odczyt ponad progiem nie zmienia statusu (3 odczyty)', () => {
  const { s, view } = startNav();
  travel(s, ROUTE, { to: 100 });
  s.advance(1000); s.emit(OFF(110, 120));
  assert.equal(view().state, 'onRoute', 'histereza zejścia jak w E1');
  s.advance(1000); s.emit(OFF(120, 120)); s.advance(1000); s.emit(OFF(130, 120));
  assert.equal(view().state, 'offRoute');
});
test('E2.2.2 nav-core: positionConfirmed — przed pomiarem false; trasa/luka/zejście true; utrata sygnału false; describe() E1 bez zmian', () => {
  const t = straight(1000), path = N.buildPath({ segments: t.segments }), tr = N.createTracker(path), t0 = 1e9;
  assert.equal(tr.snapshot().positionConfirmed, false);
  let sn = tr.update({ ...OFF(100), accuracy: 8, timestamp: t0 }, t0);
  assert.equal(sn.status, 'onRoute', 'status silnika bez zmian (histereza)'); assert.equal(sn.positionConfirmed, false);
  sn = tr.update({ ...OFF(100), accuracy: 8, timestamp: t0 + 1000 }, t0 + 1000);
  sn = tr.update({ ...OFF(100), accuracy: 8, timestamp: t0 + 2000 }, t0 + 2000);
  assert.equal(sn.status, 'offRoute'); assert.equal(sn.positionConfirmed, true);
  sn = tr.tick(t0 + 2000 + 31_000);
  assert.equal(sn.status, 'noSignal'); assert.equal(sn.positionConfirmed, false);
  // Przerwa między pomiarami > 30 s bez ticku (np. wstrzymane timery): stare potwierdzenie też wygasa.
  const tr2 = N.createTracker(path);
  tr2.update({ ...ON(100), accuracy: 8, timestamp: t0 }, t0);
  assert.equal(tr2.snapshot().positionConfirmed, true);
  sn = tr2.update({ ...OFF(110), accuracy: 8, timestamp: t0 + 40_000 }, t0 + 40_000);
  assert.equal(sn.status, 'onRoute'); assert.equal(sn.positionConfirmed, false, 'pomiar po przerwie wymaga ponownej weryfikacji');
  assert.equal(T.describe(sn).title, 'Na trasie', 'describe() (kontrakt E1.3) bez zmian');
});

// =====================================================================
// 2. Szara kropka po utracie GPS i ponowna weryfikacja po odzyskaniu (D2, D3)
// =====================================================================
test('E2.2.2 utrata GPS: po > 30 s od ostatniego przyjętego pomiaru panel „Brak sygnału GPS” i jednocześnie szara kropka (raz)', () => {
  const { s, c, log, view } = startNav();
  travel(s, ROUTE, { to: 100 });
  const last = lastPos(log), count = log.positions.length;
  s.advance(30_000);
  // NAV-02A.2 D-1: po 30 s pozycja nieaktualna („Pozycja sprzed 30 s”), ale jeszcze bez utraty sygnału (reguła „ponad 30 s”).
  assert.equal(view().state, 'aged', 'dokładnie 30 s — jeszcze bez utraty (reguła „ponad 30 s”)'); assert.equal(view().status, 'Pozycja sprzed 30 s');
  assert.equal(log.positions.length, count);
  s.advance(1000);
  assert.equal(view().state, 'noSignal'); assert.match(view().status, /^Brak sygnału GPS · 31 s$/);
  assert.deepEqual(lastPos(log), { lat: last.lat, lon: last.lon, accuracy: null, follow: false, stale: true }, 'ostatnia znana pozycja, bez dokładności i centrowania');
  assert.equal(c.info().position, 'stale');
  s.advance(60_000);
  assert.equal(log.positions.length, count + 1, 'szary znacznik ustawiany jednorazowo');
  assert.equal(c.stats().staleMarks, 1);
});
test('E2.2.2 odrzucone odczyty (dokładność, wiek) nie odświeżają sygnału: po 30 s szara kropka, znacznik nie wraca', () => {
  const { s, log, view } = startNav();
  travel(s, ROUTE, { to: 50 });
  for (let i = 0; i < 35; i++) { s.advance(1000); s.emit(ON(60), { accuracy: 120 }); }
  assert.equal(view().state, 'noSignal'); assert.equal(lastPos(log).stale, true);
  s.advance(1000); s.emit(ON(60), { age: 45_000 });
  assert.equal(view().state, 'noSignal'); assert.equal(lastPos(log).stale, true);
});
test('E2.2.2 odzyskanie GPS NA trasie: pierwszy przyjęty pomiar przywraca niebieski znacznik i „Na trasie” (po ponownej weryfikacji)', () => {
  const { s, c, log, view } = startNav();
  travel(s, ROUTE, { to: 100 });
  s.advance(40_000);
  assert.equal(lastPos(log).stale, true);
  s.emit(ON(150));
  assert.deepEqual(lastPos(log), { lat: ON(150).lat, lon: ON(150).lon, accuracy: 8, follow: true, stale: false, aged: false, mode: 'drive' });
  assert.equal(view().state, 'onRoute'); assert.equal(view().dot, true);
  assert.equal(c.info().position, 'live');
});
test('E2.2.2 odzyskanie GPS POZA trasą: stare potwierdzenie nie daje „Na trasie” — „Sprawdzam pozycję”, potem „Poza trasą”', () => {
  const { s, log, view } = startNav();
  travel(s, ROUTE, { to: 100 });
  assert.equal(view().state, 'onRoute');
  s.advance(40_000);
  assert.equal(view().state, 'noSignal');
  const from = log.views.length;
  s.emit(OFF(120, 150));
  assert.equal(view().state, 'checking'); assert.equal(lastPos(log).stale, false, 'niebieski znacznik: aktualny pomiar');
  s.advance(1000); s.emit(OFF(125, 150));
  assert.equal(view().state, 'checking');
  s.advance(1000); s.emit(OFF(130, 150));
  assert.equal(view().state, 'offRoute');
  noOnRoute(log.views.slice(from), 'po odzyskaniu sygnału');
});
test('E2.2.2 odzyskanie GPS po wcześniejszym zejściu: bieżący pomiar sprawdzony regułą powrotu (< 25 m), bez „Na trasie”', () => {
  const { s, log, view } = startNav();
  travel(s, ROUTE, { to: 100 });
  for (let i = 0; i < 3; i++) { s.advance(1000); s.emit(OFF(110 + i, 200)); }
  assert.equal(view().state, 'offRoute');
  s.advance(40_000); assert.equal(view().state, 'noSignal');
  const from = log.views.length;
  s.emit(OFF(130, 200));
  assert.equal(view().state, 'offRoute');
  s.advance(1000); s.emit(ON(140));
  assert.equal(view().state, 'onRoute', 'powrót na trasę po dopasowaniu');
  assert.ok(!log.views.slice(from, -1).some((v) => v.state === 'onRoute'));
});
test('E2.2.2 utrata GPS przy ręcznie przesuniętej mapie: szary znacznik bez centrowania; zakończenie usuwa ostatnią pozycję', async () => {
  const { s, c, log } = startNav();
  await flush(); // Wake Lock przyznawany asynchronicznie
  travel(s, ROUTE, { to: 60 });
  c.userMovedMap();
  s.advance(31_000);
  assert.equal(lastPos(log).stale, true); assert.equal(lastPos(log).follow, false);
  c.stop('user'); await flush();
  assert.equal(lastPos(log), null, 'warstwa pozycji usunięta');
  assert.equal(c.info().position, 'none');
  assertReleased(s, c);
});
test('E2.2.2 powrót do aplikacji po ukryciu: natychmiastowa kontrola → szara kropka bez czekania na tick', () => {
  const { s, log, view } = startNav();
  travel(s, ROUTE, { to: 60 });
  // ukrycie: timery wstrzymane (symulacja: czas płynie bez wykonywania ticków)
  s.setVisible(false);
  const before = log.positions.length;
  // ręczne przesunięcie zegara bez ticków
  const t = s.timers(); assert.equal(t, 1);
  s.advance(0);
  s.env.now = (() => { const base = s.now + 50_000; return () => base; })();
  s.setVisible(true);
  assert.equal(view().state, 'noSignal'); assert.equal(lastPos(log).stale, true); assert.equal(log.positions.length, before + 1);
});
test('E2.2.2 cel i odmowa dostępu: bez szarej kropki, warstwa pozycji usunięta (zachowanie E2.2)', () => {
  const a = startNav();
  travel(a.s, ROUTE, { to: 1000 });
  assert.equal(a.view().state, 'arrived'); assert.equal(lastPos(a.log), null); assert.equal(a.c.stats().staleMarks, 0);
  const b = startNav();
  b.s.advance(1000); b.s.emit(ON(10)); b.s.error(1);
  assert.equal(b.view().state, 'denied'); assert.equal(lastPos(b.log), null);
  b.s.advance(60_000); assert.equal(b.c.stats().staleMarks, 0);
});
test('E2.2.2 spóźnione odczyty po zakończeniu nie przywracają znacznika (regresja E2.1/E2.2.1)', () => {
  const { s, c, log } = startNav();
  travel(s, ROUTE, { to: 60 });
  c.stop('user');
  const n = log.positions.length;
  s.emitLate(ON(80)); s.errorLate(2); s.advance(40_000);
  assert.equal(log.positions.length, n); assert.ok(c.stats().ignoredLate >= 1);
});

// =====================================================================
// 3. Pozycja użytkownika nad znacznikami (kontrola statyczna; Chromium: nav01_e2_2_chromium_check.cjs)
// =====================================================================
const planner = read('planner.html'), index = read('index.html');
const navBlock = planner.slice(planner.indexOf('// ---------- NAV-01 E2.2: nawigacja po zapisanej trasie'), planner.indexOf('refresh();fit();updateQuick();offerWorkingRecovery();'));
test('E2.2.2 planer: osobna warstwa pozycji (z-index 640, bez dotyku) dla kropki i koła dokładności', () => {
  assert.ok(navBlock.includes("const NAV_POSITION_PANE='ntNavPositionPane';"));
  assert.ok(navBlock.includes("pane=map.createPane(NAV_POSITION_PANE);pane.style.zIndex='640';pane.style.pointerEvents='none';"));
  const draws = navBlock.match(/L\.(circle|circleMarker)\(at,\{[^}]*\}\)/g);
  assert.equal(draws.length, 3); // NAV-02A.2.1: pozycja nieaktualna używa tej samej szarej kropki co utrata sygnału
  for (const d of draws) assert.ok(d.includes('{pane,'), 'warstwa pozycji: ' + d);
});
test('E2.2.2 planer: szara pozycja po utracie GPS bez koła dokładności; aktywna pozycja jak w E2.2', () => {
  // NAV-02 A: warstwy trwałe (navEnsureLayers); utrata → szara kropka bez koła (navRender: navShow(NAV.acc,!stale)).
  const i = navBlock.indexOf('if(p.stale){'), stale = navBlock.slice(i, navBlock.indexOf('return;', i) + 7);
  assert.ok(i > 0 && stale.includes('NAV.motion.stale(now,p)') && stale.endsWith('return;'));
  assert.ok(navBlock.includes("NAV.grey=L.circleMarker(at,{pane,radius:8,color:'#ffffff',weight:3,fillColor:'#8a948f',fillOpacity:1,interactive:false,className:'nt-nav-position nt-nav-position-stale'});"));
  assert.ok(navBlock.includes("navShow(NAV.grey,stale||aged);navShow(NAV.acc,!stale&&!aged);"), 'bez koła dokładności (NAV-02A.2.1: szara kropka także dla pozycji nieaktualnej)');
  assert.ok(navBlock.includes("L.circle(at,{pane,radius:Math.max(5,p.accuracy||0),color:'#2f80ed',weight:1.5,fillColor:'#2f80ed',fillOpacity:.12"));
  assert.ok(navBlock.includes("L.circleMarker(at,{pane,radius:8,color:'#ffffff',weight:3,fillColor:'#2f80ed',fillOpacity:1"));
});
test('E2.2.2 wersja zasobów i kopie docs/ identyczne', () => {
  for (const f of ['nav-core.js', 'nav-texts.js', 'nav-ui.js']) assert.ok(planner.includes('<script src="./' + f + '?v=' + (f === 'nav-texts.js' ? '20261221-nav02a2' : f === 'nav-ui.js' ? '20261225-nav02c' : '20261218-nav01-e2-2-2') + '"></script>'), f); // NAV-01 P1: nowe teksty
  assert.ok(index.includes('planner.html?theme=graphite&amp;v=20261230-roadcheck01"'));
  for (const f of ['planner.html', 'index.html', 'nav-core.js', 'nav-texts.js', 'nav-ui.js', 'nav-ui.css'])
    assert.equal(read(f, '../docs/staging-account-edit-preview-20261204/'), read(f), f);
});
test('E2.2.2 prywatność i słownictwo: bez pamięci przeglądarki, sieci i logów w plikach nawigacji; bez „śledzenie”', () => {
  for (const f of ['nav-core.js', 'nav-texts.js', 'nav-ui.js']) {
    const code = read(f).replace(/\/\*[^]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    for (const banned of ['localStorage', 'sessionStorage', 'indexedDB', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'console.', 'postMessage']) assert.ok(!code.includes(banned), f + ': ' + banned);
    assert.doesNotMatch(read(f).toLowerCase(), /śledz|tracking/, f);
  }
});
