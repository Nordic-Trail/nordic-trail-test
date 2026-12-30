// NAV-02A.2 (D-1): aktualność pozycji w kontrolerze nawigacji (nav-ui.js) i panelu (nav-texts.js) oraz kontrole statyczne
// I-1 / D-2 / D-3 w planerze i zgodność kopii docs/. Uruchomienie: node --test scripts/nav02a2.test.mjs
// Środowisko symulowane (GPS, zegar, timery, Wake Lock) — ten sam wzorzec co nav_ui.test.mjs. Współrzędne fikcyjne.
// Decyzje właściciela (21.12): limit jazdy 5 s, marszu 15 s, utrata > 30 s; nieznany tryb i brak prędkości → 5 s;
// „Pozycja sprzed X s” przed statusem trasy; nieaktualny pomiar nie potwierdza celu; odzyskanie sygnału nie włącza centrowania.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const M = require('../staging-trips/route-model.js');
const R = require('../staging-trips/routing-core.js');
const I = require('../staging-trips-integrated/integration-model.js');
const APP = '../staging-account-edit-preview-20261204/';
const N = require(APP + 'nav-core.js');
const T = require(APP + 'nav-texts.js');
const U = require(APP + 'nav-ui.js');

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
const straightTrip = (L) => makeTrip([0, 0], [{ to: [L, 0], mode: 'drive', route: [[0, 0], [L, 0]] }]);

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
  env.__ok = (pos) => { for (const w of [...watchers.values()]) w.ok(pos); };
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
const walkLine = (L) => makeTrip([0, 0], [{ to: [L, 0], mode: 'walk', route: [[0, 0], [L, 0]] }]);
const LINE = (L) => densify([[0, 0], [L, 0]], 5);
function startNav(trip, extra = {}) {
  const s = sim(), log = { views: [], positions: [], fresh: [], ended: [] };
  const c = U.createController({ core: N, texts: T, env: s.env, hooks: { render: (v) => log.views.push(v), position: (p) => log.positions.push(p), freshness: (a) => log.fresh.push(a), ended: (r) => log.ended.push(r) } });
  assert.equal(c.start({ segments: trip.segments, routes: trip.routes }).ok, true);
  return { s, c, log, view: () => log.views.at(-1), pos: () => log.positions.at(-1), ...extra };
}
// odczyt z prędkością urządzenia (coords.speed)
const emitV = (s, p, { age = 0, speed } = {}) => { const pos = { coords: { latitude: p.lat, longitude: p.lon, accuracy: 8, speed: speed ?? null }, timestamp: s.now - age }; s.env.__ok(pos); };

test('konfiguracja: limity aktualności 5 s / 15 s, próg prędkości 3 m/s; utrata sygnału w nav-core bez zmian (30 s)', () => {
  assert.equal(U.UI_CONFIG.freshDriveSeconds, 5); assert.equal(U.UI_CONFIG.freshWalkSeconds, 15); assert.equal(U.UI_CONFIG.freshDriveSpeed, 3);
  assert.equal(N.NAV_CONFIG.signalLostSeconds, 30); assert.equal(N.NAV_CONFIG.maxAgeSeconds, 30); assert.equal(T.PANEL.aged, 'Pozycja sprzed');
});
test('jazda: cisza 5 s = aktualna; > 5 s = „Pozycja sprzed X s” (bez czasu, bez kropki); > 30 s = „Brak sygnału GPS”', () => {
  const { s, c, log, view } = startNav(straightTrip(3000)), pts = LINE(3000);
  travel(s, pts, { to: 200 });
  s.advance(5000); assert.equal(view().state, 'onRoute', 'dokładnie 5 s: jeszcze aktualna'); assert.equal(c.info().position, 'live');
  s.advance(1000); assert.equal(view().state, 'aged'); assert.equal(view().status, 'Pozycja sprzed 6 s'); assert.equal(view().time, ''); assert.equal(view().dot, false);
  assert.equal(c.info().position, 'aged'); assert.deepEqual(log.fresh, [true]);
  s.advance(24_000); assert.equal(view().status, 'Pozycja sprzed 30 s', '30 s: jeszcze nie utrata');
  s.advance(1000); assert.equal(view().state, 'noSignal'); assert.equal(view().status, 'Brak sygnału GPS · 31 s'); assert.equal(c.info().position, 'stale');
  assert.deepEqual(log.fresh, [true, false]);
  travel(s, pts, { from: 600, to: 640 }); assert.equal(c.info().position, 'live'); assert.notEqual(view().state, 'aged');
});
test('marsz: cisza 15 s = aktualna; 16 s = „Pozycja sprzed 16 s”', () => {
  const { s, c, view } = startNav(walkLine(1000)), pts = LINE(1000);
  travel(s, pts, { to: 30, v: 1.4 });
  s.advance(15_000); assert.equal(view().state, 'onRoute'); assert.equal(c.info().position, 'live');
  s.advance(1000); assert.equal(view().state, 'aged'); assert.equal(view().status, 'Pozycja sprzed 16 s');
});
test('nieznany tryb (poza trasą): bez prędkości 5 s; prędkość < 3 m/s → 15 s; ≥ 3 m/s → 5 s', () => {
  for (const [speed, limit] of [[null, 5], [1.2, 15], [8, 5]]) {
    const { s, c, view } = startNav(straightTrip(3000));
    for (let k = 0; k < 4; k++) { s.advance(1000); emitV(s, ll(500 + k * 2, 400), { speed }); }
    assert.equal(view().state, 'offRoute', 'potwierdzone zejście');
    s.advance(limit * 1000); assert.equal(view().state, 'offRoute', 'limit ' + limit + ' s (prędkość ' + speed + ')');
    s.advance(1000); assert.equal(view().state, 'aged', 'po limicie ' + limit + ' s'); assert.match(view().status, /^Pozycja sprzed \d+ s$/, 'komunikat ma pierwszeństwo przed „Poza trasą”');
    assert.equal(c.info().position, 'aged');
  }
});
test('pomiar opóźniony (jazda): wiek ≤ 5 s zwykły; > 5 s przyjęty przez silnik, oznaczony aged, panel „Pozycja sprzed X s”', () => {
  const { s, c, view, pos } = startNav(straightTrip(3000)), pts = LINE(3000);
  travel(s, pts, { to: 200 });
  s.advance(3000); s.emit(along(pts, 240), { age: 2000 }); assert.equal(pos().aged, false); assert.equal(view().state, 'onRoute');
  s.advance(10_000); s.emit(along(pts, 330), { age: 8000 });
  assert.equal(pos().aged, true); assert.equal(pos().stale, false); assert.equal(view().state, 'aged'); assert.equal(view().status, 'Pozycja sprzed 8 s');
  assert.equal(c.stats().delayed, 1); assert.equal(c.stats().heldNearDestination, 0);
  s.advance(1000); s.emit(along(pts, 450)); assert.equal(pos().aged, false); assert.equal(view().state, 'onRoute');
});
test('granica limitu: znacznik i panel z jednego stanu (wiek = limit → aktualna; limit + 1 ms → nieaktualna), także po wcześniejszej nieaktualności', () => {
  for (const [age, aged] of [[5000, false], [5001, true]]) {
    const { s, c, view, pos } = startNav(straightTrip(3000)), pts = LINE(3000);
    travel(s, pts, { to: 200 });
    s.advance(8000); assert.equal(c.info().position, 'aged', 'wcześniej nieaktualna');
    s.emit(along(pts, 290), { age });
    assert.equal(pos().aged, aged, 'znacznik'); assert.equal(view().state === 'aged', aged, 'panel'); assert.equal(c.info().position, aged ? 'aged' : 'live');
  }
});
test('cel: pomiar nieaktualny w promieniu celu pomijany — brak dotarcia i GPS działa; świeży pomiar w celu → dotarcie', () => {
  for (const [trip, L, v, age] of [[straightTrip(1000), 1000, 10, 8000], [straightTrip(1000), 1000, 10, 29_000], [walkLine(400), 400, 1.4, 20_000]]) {
    const { s, c, view, log } = startNav(trip), pts = LINE(L);
    travel(s, pts, { to: L - 80, v, from: L - 120 });
    s.advance(age + 2000); const n = log.positions.length;
    s.emit(along(pts, L), { age });
    assert.notEqual(view().state, 'arrived', 'nieaktualny pomiar nie potwierdza celu (wiek ' + age + ')');
    assert.equal(c.info().phase, 'active'); assert.equal(c.info().watching, true); assert.equal(log.ended.length, 0);
    assert.equal(c.stats().heldNearDestination, 1); assert.equal(log.positions.length, n, 'pozycja nie przesunięta do celu');
    s.advance(1000); s.emit(along(pts, L));
    assert.equal(view().state, 'arrived'); assert.equal(c.info().watching, false);
  }
});
test('cel (marsz): pomiar sprzed 10 s (≤ 15 s) jest aktualny i może potwierdzić cel', () => {
  const { s, c, view } = startNav(walkLine(400)), pts = LINE(400);
  travel(s, pts, { from: 300, to: 330, v: 1.4 });
  s.advance(12_000); s.emit(along(pts, 400), { age: 10_000 });
  assert.equal(view().state, 'arrived'); assert.equal(c.stats().heldNearDestination, 0);
});
test('ręcznie wyłączone centrowanie przetrwa pozycję nieaktualną, utratę sygnału i odzyskanie', () => {
  const { s, c, pos } = startNav(straightTrip(3000)), pts = LINE(3000);
  travel(s, pts, { to: 200 });
  c.userMovedMap(); assert.equal(c.following(), false);
  s.advance(8000); assert.equal(c.info().position, 'aged'); assert.equal(c.following(), false);
  s.advance(30_000); assert.equal(c.info().position, 'stale');
  s.emit(along(pts, 700)); assert.equal(c.info().position, 'live'); assert.equal(c.following(), false); assert.equal(pos().follow, false);
  s.advance(10_000); s.emit(along(pts, 800), { age: 7000 }); assert.equal(pos().aged, true); assert.equal(pos().follow, false);
  c.recenter(); assert.equal(c.following(), true);
});
test('zakończenie przy pozycji nieaktualnej: freshness(false), zasoby zwolnione, spóźniony pomiar bez skutku', () => {
  const { s, c, log } = startNav(straightTrip(3000)), pts = LINE(3000);
  travel(s, pts, { to: 100 }); s.advance(7000); assert.equal(log.fresh.at(-1), true);
  c.stop('user');
  assert.equal(log.fresh.at(-1), false); assert.equal(s.watchers(), 0); assert.equal(s.timers(), 0); assert.equal(c.info().position, 'none');
  const n = log.positions.length; s.emitLate(along(pts, 150)); assert.equal(log.positions.length, n);
});
test('panel(): ctx.aged — „Pozycja sprzed X s” ma pierwszeństwo przed statusem trasy; nie dotyczy utraty, celu i odmowy', () => {
  const base = { signal: 'ok', remainingMeters: 12400, remainingRouteMeters: 12400, remainingGapMeters: 0, directMeters: 9000, distanceComplete: true, remainingSeconds: 1080, distanceFromRoute: 84, lastFixTimestamp: 1e6 };
  for (const status of ['onRoute', 'offRoute', 'gap', 'sketch']) {
    const v = T.panel({ ...base, status }, { aged: true, now: 1e6 + 12_400 });
    assert.deepEqual([v.state, v.status, v.time, v.dot, v.distance], ['aged', 'Pozycja sprzed 12 s', '', false, '12,4 km'], status);
  }
  assert.equal(T.panel({ ...base, status: 'noSignal', signal: 'lost' }, { aged: true, now: 1e6 + 40_000 }).state, 'noSignal');
  assert.equal(T.panel({ ...base, status: 'arrived' }, { aged: true, now: 1e6 + 9000 }).state, 'arrived');
  assert.equal(T.panel({ ...base, status: 'onRoute' }, { phase: 'denied', aged: true }).state, 'denied');
  assert.equal(T.panel({ ...base, status: 'onRoute' }, { aged: false, now: 1e6 + 9000 }).state, 'onRoute');
  assert.equal(T.panel({ ...base, status: 'onRoute' }, { aged: true, now: 1e6 + 9000, recenter: true }).showRecenter, true);
});
test('słownictwo: bez „śledzenie” w nowych tekstach', () => {
  assert.doesNotMatch((T.PANEL.aged + readFileSync(new URL(APP + 'nav-ui.js', import.meta.url), 'utf8')).toLowerCase(), /śledz|tracking/);
});


// ---------- NAV-02A.2.1: regresja błędów z audytu (A, B), zmiana trybu, spójność kwalifikacji ----------
const raw = (s, p, { age = 0, speed = null, accuracy = 8 } = {}) => s.env.__ok({ coords: { latitude: p.lat, longitude: p.lon, accuracy, speed }, timestamp: s.now - age });
const offRouteSession = (speed) => { // potwierdzone zejście z trasy = nieznany tryb
  const n = startNav(straightTrip(3000));
  for (let k = 0; k < 4; k++) { n.s.advance(1000); raw(n.s, ll(500 + k * 2, 400), { speed }); }
  assert.equal(n.view().state, 'offRoute'); return n;
};
test('REGRESJA A: odczyt odrzucony (dokładność 120 m) z prędkością 1 m/s nie zmienia limitu ani stanu — pozycja zostaje nieaktualna', () => {
  const { s, c, view, log, pos } = offRouteSession(8);
  s.advance(6000); assert.equal(c.info().position, 'aged');
  const n = log.positions.length, f = log.fresh.length;
  s.advance(100); raw(s, ll(510, 400), { speed: 1, accuracy: 120 });
  assert.equal(c.info().position, 'aged', 'bez powrotu do „live”'); assert.equal(view().state, 'aged');
  assert.equal(log.positions.length, n, 'bez nowej pozycji'); assert.equal(log.fresh.length, f, 'bez zmiany aktualności');
  s.advance(3000); assert.equal(view().state, 'aged');
});
test('REGRESJA A: odczyt odrzucony (za stary, zła kolejność) w stanie aktualnym nie przedłuża aktualności', () => {
  const { s, c, view } = offRouteSession(null);
  s.advance(3000); raw(s, ll(512, 400), { speed: 1, age: 45_000 }); raw(s, ll(512, 400), { speed: 1, age: 10_000 });
  assert.equal(c.info().position, 'live');
  s.advance(3000); assert.equal(c.info().position, 'aged', 'limit 5 s liczony od ostatniego przyjętego pomiaru'); assert.equal(view().state, 'aged');
});
test('REGRESJA A: opóźniony pomiar pominięty w promieniu celu nie zmienia prędkości ani stanu', () => {
  const { s, c, view } = startNav(straightTrip(1000)), pts = LINE(1000);
  travel(s, pts, { from: 880, to: 920 });
  s.advance(12_000); assert.equal(view().state, 'aged');
  raw(s, along(pts, 1000), { age: 9000, speed: 1 });
  assert.equal(c.stats().heldNearDestination, 1); assert.equal(view().state, 'aged'); assert.equal(c.info().phase, 'active');
});
test('REGRESJA B: przyjęty pomiar bez prędkości kasuje poprzednią prędkość — nieznany tryb, limit 5 s', () => {
  const { s, c, view } = startNav(straightTrip(3000));
  s.advance(1000); raw(s, ll(500, 400), { speed: 1 });
  for (let k = 1; k < 5; k++) { s.advance(1000); raw(s, ll(500 + k * 2, 400)); }
  assert.equal(view().state, 'offRoute');
  s.advance(5000); assert.equal(c.info().position, 'live'); s.advance(1000);
  assert.equal(c.info().position, 'aged', 'po 6 s nieaktualna (5 s), nie 15 s'); assert.match(view().status, /^Pozycja sprzed 6 s$/);
});
test('REGRESJA B: pomiar z prędkością marszu (1,2 m/s) daje 15 s tylko do następnego przyjętego pomiaru', () => {
  const { s, c } = offRouteSession(1.2);
  s.advance(10_000); assert.equal(c.info().position, 'live', 'marsz: 10 s < 15 s');
  raw(s, ll(530, 400)); s.advance(6000); assert.equal(c.info().position, 'aged', 'pomiar bez prędkości → 5 s');
});
// trasa jazda → marsz i marsz → jazda (prawdziwy model planera)
const driveWalk = () => makeTrip([0, 0], [{ to: [1000, 0], mode: 'drive', route: [[0, 0], [1000, 0]] }, { to: [1100, 0], mode: 'walk', route: [[1000, 0], [1100, 0]] }]);
const walkDrive = () => makeTrip([0, 0], [{ to: [300, 0], mode: 'walk', route: [[0, 0], [300, 0]] }, { to: [400, 0], mode: 'drive', route: [[300, 0], [400, 0]] }]);
test('zmiana trybu jazda → marsz: limit zmienia się z odcinkiem (jazda 5 s, marsz 15 s)', () => {
  const { s, c, view } = startNav(driveWalk()), pts = LINE(1100);
  travel(s, pts, { from: 0, to: 900 });
  s.advance(6000); assert.equal(c.info().position, 'aged', 'odcinek jazdy: 6 s > 5 s');
  travel(s, pts, { from: 1030, to: 1050, v: 1.4 });
  s.advance(10_000); assert.equal(c.info().position, 'live', 'odcinek marszu: 10 s < 15 s'); assert.notEqual(view().state, 'aged');
  s.advance(6000); assert.equal(c.info().position, 'aged');
});
test('zmiana trybu marsz → jazda: limit zmienia się z odcinkiem (marsz 15 s, jazda 5 s)', () => {
  const { s, c } = startNav(walkDrive()), pts = LINE(400);
  travel(s, pts, { from: 0, to: 60, v: 1.4 });
  s.advance(10_000); assert.equal(c.info().position, 'live', 'marsz: 10 s');
  travel(s, pts, { from: 310, to: 330, v: 1.4 });
  s.advance(6000); assert.equal(c.info().position, 'aged', 'jazda: 6 s > 5 s');
});
test('cel przy zmianie trybu marsz → jazda: pomiar sprzed 10 s w celu (odcinek jazdy) pominięty — brak przedwczesnego zakończenia', () => {
  const { s, c, view, log } = startNav(walkDrive()), pts = LINE(400);
  travel(s, pts, { from: 240, to: 290, v: 1.4 }); // ostatni przyjęty pomiar na odcinku marszu (limit 15 s)
  s.advance(12_000);
  raw(s, along(pts, 400), { age: 10_000 });
  assert.notEqual(view().state, 'arrived', '10 s > limit jazdy (odcinek celu)'); assert.equal(c.info().phase, 'active'); assert.equal(log.ended.length, 0);
  assert.equal(c.stats().heldNearDestination, 1);
  s.advance(1000); raw(s, along(pts, 400)); assert.equal(view().state, 'arrived');
});
test('cel przy zmianie trybu jazda → marsz: pomiar sprzed 10 s w celu (odcinek marszu, ≤ 15 s) jest aktualny; sprzed 20 s pominięty', () => {
  { const { s, view, c } = startNav(driveWalk()), pts = LINE(1100);
    travel(s, pts, { from: 900, to: 1000 }); travel(s, pts, { from: 1010, to: 1050, v: 1.4 });
    s.advance(12_000); raw(s, along(pts, 1100), { age: 10_000 });
    assert.equal(view().state, 'arrived', 'marsz: 10 s ≤ 15 s — dotarcie zgodne z limitem'); assert.equal(c.stats().heldNearDestination, 0); }
  { const { s, view, c } = startNav(driveWalk()), pts = LINE(1100);
    travel(s, pts, { from: 900, to: 1000 }); travel(s, pts, { from: 1010, to: 1050, v: 1.4 });
    s.advance(22_000); raw(s, along(pts, 1100), { age: 20_000 });
    assert.notEqual(view().state, 'arrived'); assert.equal(c.info().phase, 'active'); assert.equal(c.stats().heldNearDestination, 1); }
});
test('spójność: po każdym zdarzeniu znacznik (aged w position), panel i info() opisują ten sam stan (przebieg losowy, obie zmiany trybu)', () => {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (const [trip, L] of [[driveWalk(), 1100], [walkDrive(), 400]]) {
    const { s, c, view, log } = startNav(trip), pts = LINE(L); let d = 0, checks = 0;
    while (d < L - 40 && c.info().phase === 'active') {
      const gap = 500 + Math.floor(rnd() * 9000), age = Math.floor(rnd() * 3) === 0 ? Math.floor(rnd() * 25_000) : 300;
      s.advance(gap); d += (L > 500 ? 8 : 1.4) * gap / 1000;
      const n = log.positions.length; raw(s, along(pts, Math.min(d, L - 35)), { age, speed: rnd() < 0.5 ? null : rnd() * 10, accuracy: rnd() < 0.1 ? 90 : 8 });
      const st = c.info().position, v = view();
      if (log.positions.length > n && log.positions.at(-1)) { const p = log.positions.at(-1); if (!p.stale) assert.equal(p.aged, st === 'aged', 'znacznik = info'); }
      if (st === 'aged') assert.equal(v.state, 'aged'); if (v.state === 'aged') assert.equal(st, 'aged');
      if (st === 'stale') assert.equal(v.state, 'noSignal');
      assert.notEqual(v.state, 'arrived'); checks++;
    }
    assert.ok(checks > 20);
  }
});
// ---------- kontrole statyczne planera i strony głównej ----------
const planner = readFileSync(new URL(APP + 'planner.html', import.meta.url), 'utf8');
const index = readFileSync(new URL(APP + 'index.html', import.meta.url), 'utf8');
test('I-1: widok z nawigacji nie trafia do mapy głównej (fromNavigation); widok trasy i widok z mapy głównej kasują znacznik', () => {
  assert.ok(planner.includes('var navViewFromGps=false;'));
  assert.ok(planner.includes('osmLayers:readOsmVisibility(),fromNavigation:navActive()||navViewFromGps};},'));
  assert.ok(planner.includes(' navViewFromGps=true; // I-1\n enterNavMode();'));
  assert.ok(planner.includes(" if(!navActive())navViewFromGps=false; // NAV-02A.2 I-1: widok trasy zastępuje widok z nawigacji"));
  assert.ok(index.includes('const read=pendingView?null:bridge?.read(),view=read&&!read.fromNavigation?read:null;') && index.includes('if(view)window.NTMainViewport?.apply(view);'), 'strona główna: widok z nawigacji pomijany');
  const i = index.indexOf('function hidePlanner(){'), body = index.slice(i, index.indexOf('\n }', i));
  assert.ok(body.indexOf('bridge?.read()') < body.indexOf('bridge.prepareClose()'), 'odczyt przed zakończeniem nawigacji, oznaczony fromNavigation');
});
test('D-2: decyzja przy zoomend; kamera wstrzymana do decyzji; próg 8 px; bez odbicia przy limicie tylko w nawigacji', () => {
  assert.ok(planner.includes('const NAV_ZOOM_SHIFT_PX=8;'));
  assert.ok(planner.includes('NAV.bounce=map.options.bounceAtZoomLimits;map.options.bounceAtZoomLimits=false;'));
  assert.ok(planner.includes('if(NAV.bounce!==undefined&&NAV.bounce!==null){map.options.bounceAtZoomLimits=NAV.bounce;NAV.bounce=null;}'));
  assert.ok(planner.includes('function navFollowing(){return NAV.ctrl.following()&&NAV.firstFix&&!NAV.touch.size&&!NAV.zoomCheck&&!NAV.aged;}'), 'NAV-02A.2.1 D: kamera nie podąża za pozycją nieaktualną');
});
test('NAV-02A.2.1 C/D planer: pozycja nieaktualna = zatwierdzona szara kropka #8a948f (bez strzałki i koła); bez przygaszonej warstwy; kamera stoi', () => {
  assert.ok(planner.includes("NAV.grey=L.circleMarker(at,{pane,radius:8,color:'#ffffff',weight:3,fillColor:'#8a948f',fillOpacity:1,interactive:false,className:'nt-nav-position nt-nav-position-stale'});"));
  assert.ok(planner.includes('navShow(NAV.grey,stale||aged);navShow(NAV.acc,!stale&&!aged);navShow(NAV.dot,!stale&&!aged&&!arrow);navShow(NAV.arrow,!stale&&!aged&&arrow);'));
  assert.equal(planner.includes('NAV.dim'), false); assert.equal(planner.includes('nt-nav-position-aged'), false); assert.equal(planner.includes("fillOpacity:.45"), false);
  assert.ok(planner.includes('if(p.aged){if(!NAV.aged){NAV.aged=true;NAV.shownAt=null;}NAV.motion.discontinuity();}'));
  assert.ok(planner.includes(' if(p.follow&&!NAV.firstFix&&!p.aged){NAV.firstFix=true;'), 'opóźniony pierwszy pomiar nie ustawia widoku');
  assert.ok(planner.includes('freshness:navFreshness,'));
});
test('wersje zasobów NAV-02A.2.1 (Samsung: pamięć podręczna)', () => {
  assert.ok(index.includes('planner.html?theme=graphite&amp;v=20261230-roadcheck01"'));
  assert.ok(planner.includes('<script src="./nav-texts.js?v=20261221-nav02a2"></script>') && planner.includes('<script src="./nav-ui.js?v=20261225-nav02c"></script>'));
});
test('kopie docs/: cały katalog aplikacji identyczny', () => {
  const dir = new URL(APP, import.meta.url), docs = new URL('../docs/staging-account-edit-preview-20261204/', import.meta.url);
  const a = readdirSync(dir).sort(), b = readdirSync(docs).sort();
  assert.deepEqual(b, a);
  for (const f of a) assert.equal(readFileSync(new URL(f, docs), 'utf8'), readFileSync(new URL(f, dir), 'utf8'), f);
});
