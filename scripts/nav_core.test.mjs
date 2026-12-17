// NAV-01 / E1: silnik nawigacji — testy jednostkowe (bez przeglądarki, bez GPS, bez sieci).
// Uruchomienie: node --test scripts/nav_core.test.mjs
// Trasy budowane PRAWDZIWYM modelem planera: route-model → integration-model.pack → routing-core.displaySegments.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const M = require('../staging-trips/route-model.js');
const R = require('../staging-trips/routing-core.js');
const I = require('../staging-trips-integrated/integration-model.js');
const NAV_PATH = new URL('../staging-account-edit-preview-20261204/nav-core.js', import.meta.url);
const TEXTS_PATH = new URL('../staging-account-edit-preview-20261204/nav-texts.js', import.meta.url);
const N = require('../staging-account-edit-preview-20261204/nav-core.js');
const T = require('../staging-account-edit-preview-20261204/nav-texts.js');

// ---------- geometria testowa w metrach (x = wschód, y = północ) ----------
const LAT0 = 59.3, LON0 = 18.0, MLAT = 111320, MLON = 111320 * Math.cos(LAT0 * Math.PI / 180);
const ll = (x, y) => ({ lat: Math.round((LAT0 + y / MLAT) * 1e6) / 1e6, lon: Math.round((LON0 + x / MLON) * 1e6) / 1e6 });
const xy = (p) => ({ x: (p.lon - LON0) * MLON, y: (p.lat - LAT0) * MLAT });
// Zagęszczenie polilinii co ~step m (jak geometria OSM).
function densify(pts, step = 20) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}
const lengthOf = (pts) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
// Punkt w odległości d wzdłuż polilinii [[x,y]] z przesunięciem bocznym (w lewo dodatnie).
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

/* Trasa z modelu planera.
 * legs: [{to:[x,y], mode, route:[[x,y],...] | null (szkic po prostej), routeStart?, routeEnd?, timeSeconds?}]
 * start: [x,y]. Zwraca {trip, routes (surowe, jak w pamięci planera), segments, pathPts (cały przebieg w m)}.
 */
function makeTrip(start, legs, name = 'Test') {
  let trip = M.emptyTrip();
  trip = M.add(trip, { ...ll(...start), name: 'Start', kind: 'start' });
  legs.forEach((l, i) => { trip = M.add(trip, { ...ll(...l.to), name: 'P' + (i + 1), kind: i === legs.length - 1 ? 'finish' : 'stop', mode: l.mode }); });
  trip = M.renameTrip(trip, name);
  const routes = Object.create(null);
  const segsBefore = R.displaySegments(trip, {});
  legs.forEach((l, i) => {
    if (!l.route) return;
    const key = segsBefore[i].key, points = densify(l.route).map((p) => ll(...p));
    routes[key] = { key, mode: l.mode, source: 'osm-routing', status: 'routed', legalAccess: 'unverified', points, km: lengthOf(densify(l.route)) / 1000, timeSeconds: l.timeSeconds ?? null };
  });
  const packed = I.pack(trip, routes); // zapis/odczyt jak w planerze
  const segments = R.displaySegments(packed.trip, packed.routes);
  return { trip: packed.trip, routes, packedRoutes: packed.routes, segments };
}

// Odczyty co 1 s (domyślnie) wzdłuż polilinii z prędkością v.
function drive(tracker, pts, { v = 10, from = 0, to = lengthOf(pts), side = 0, acc = 8, t0 = 1_000_000, dt = 1000 } = {}) {
  const out = []; let t = t0;
  for (let d = from; d <= to + 1e-9; d += v * dt / 1000) {
    out.push(tracker.update({ ...along(pts, d, side), accuracy: acc, timestamp: t }, t)); t += dt;
  }
  return { snaps: out, t };
}
const fix = (tracker, p, t, acc = 8) => tracker.update({ ...p, accuracy: acc, timestamp: t }, t);
const statuses = (snaps) => [...new Set(snaps.map((s) => s.status))];
// Postęp nie cofa się (tolerancja = szum GPS na ostrych narożnikach; cofnięcie ≠ przeskok).
const monotone = (snaps, tol = 1e-6) => snaps.every((s, i) => i === 0 || s.travelledMeters >= snaps[i - 1].travelledMeters - tol);

// ---------- konfiguracja ----------
test('NAV_CONFIG: parametry startowe zgodne z ustaleniami, zamrożone i konfigurowalne', () => {
  const c = N.NAV_CONFIG;
  assert.equal(c.maxAccuracyMeters, 50); assert.equal(c.maxAgeSeconds, 30);
  assert.equal(c.offRouteDriveMeters, 50); assert.equal(c.offRouteWalkMeters, 30); assert.equal(c.offRouteAccuracyFactor, 1.5);
  assert.equal(c.offRouteConfirmReadings, 3); assert.equal(c.rejoinMeters, 25);
  assert.equal(c.arrivalMeters, 30); assert.equal(c.arrivalMinProgress, 0.95);
  assert.ok(Object.isFrozen(c));
  const t = makeTrip([0, 0], [{ to: [1000, 0], mode: 'drive', route: [[0, 0], [1000, 0]] }]);
  const path = N.buildPath({ segments: t.segments });
  assert.equal(N.createTracker(path, { rejoinMeters: 15 }).config.rejoinMeters, 15);
  assert.throws(() => N.createTracker(path, { nieznany: 1 }), /nieznany parametr/);
  assert.throws(() => N.createTracker(path, { rejoinMeters: -1 }), /nieprawidłowa wartość/);
  assert.throws(() => N.createTracker(path, { rejoinMeters: '25' }), /nieprawidłowa wartość/);
});

// ---------- buildPath ----------
test('buildPath: geometria routed z modelu planera, łączniki ≤50 m, czas z Valhalla tylko gdy dostępny', () => {
  // trasa OSM zaczyna się 20 m od startu i kończy 30 m przed metą → łączniki
  const t = makeTrip([0, 0], [{ to: [2000, 0], mode: 'drive', route: [[20, 0], [1970, 0]], timeSeconds: 150 }]);
  let path = N.buildPath({ segments: t.segments, routes: t.routes });
  assert.deepEqual(path.pieces.map((p) => p.kind), ['join', 'route', 'join']);
  assert.ok(Math.abs(path.totalMeters - N.metersBetween(ll(0, 0), ll(2000, 0))) < 0.5, String(path.totalMeters));
  assert.equal(path.complete, true); assert.equal(path.valhallaTime, true);
  const tr = N.createTracker(path);
  const s = fix(tr, ll(0, 0), 1e6);
  assert.equal(s.status, 'onRoute');
  assert.equal(s.timeEstimated, true, 'łączniki bez czasu Valhalla');
  assert.ok(s.remainingSeconds > 150 && s.remainingSeconds < 160, String(s.remainingSeconds));
  // Zapisane trasy: integration-model.pack() nie przenosi timeSeconds → czas orientacyjny z NAV_CONFIG.
  assert.equal(t.packedRoutes[t.segments[0].key].timeSeconds, undefined);
  path = N.buildPath({ segments: t.segments, routes: t.packedRoutes });
  assert.equal(path.valhallaTime, false);
  const est = fix(N.createTracker(path), ll(0, 0), 1e6);
  assert.ok(Math.abs(est.remainingSeconds - 2000 / (50 / 3.6)) < 5, String(est.remainingSeconds));
  const slow = fix(N.createTracker(path, { driveSpeedKmh: 25 }), ll(0, 0), 1e6);
  assert.ok(Math.abs(slow.remainingSeconds - 2 * est.remainingSeconds) < 1, 'nadpisanie prędkości w trackerze');
});

test('buildPath: walidacja wejścia i brak zmian w danych wejściowych', () => {
  const t = makeTrip([0, 0], [{ to: [500, 0], mode: 'walk', route: [[0, 0], [500, 0]] }]);
  const before = JSON.stringify(t.segments), routesBefore = JSON.stringify(t.routes);
  N.buildPath({ segments: t.segments, routes: t.routes, manualGaps: [] });
  assert.equal(JSON.stringify(t.segments), before); assert.equal(JSON.stringify(t.routes), routesBefore);
  assert.throws(() => N.buildPath({ segments: [] }), /co najmniej dwóch punktów/);
  assert.throws(() => N.buildPath(null), /brak odcinków/);
  assert.throws(() => N.buildPath({ segments: [{ ...t.segments[0], mode: 'bike' }] }), /nieprawidłowy odcinek/);
  assert.throws(() => N.buildPath({ segments: t.segments, manualGaps: [{ segmentKey: 'x', side: 'middle', via: [] }] }), /szkic/);
});

// ---------- trasa prosta ----------
test('trasa prosta (samochód): na trasie, postęp rośnie, dystans maleje, cel na końcu', () => {
  const line = [[0, 0], [3000, 0]];
  const t = makeTrip([0, 0], [{ to: [3000, 0], mode: 'drive', route: line }]);
  const tr = N.createTracker(N.buildPath({ segments: t.segments }));
  assert.equal(tr.snapshot().status, 'noSignal'); assert.equal(tr.snapshot().signal, 'waiting');
  const { snaps } = drive(tr, densify(line), { v: 15, side: 5 });
  assert.ok(monotone(snaps));
  assert.ok(snaps.every((s, i) => i === 0 || s.remainingMeters <= snaps[i - 1].remainingMeters + 1e-6));
  assert.deepEqual(statuses(snaps.slice(0, -2)), ['onRoute']);
  const end = snaps.at(-1);
  assert.equal(end.status, 'arrived'); assert.equal(end.progress, 1); assert.equal(end.remainingMeters, 0);
  const firstArrival = snaps.findIndex((s) => s.status === 'arrived');
  assert.ok(snaps[firstArrival].travelledMeters >= 0.95 * 3000 - 1, 'cel dopiero po ≥95%');
  // po celu stan zamrożony
  assert.equal(fix(tr, ll(0, 0), 2e7).status, 'arrived');
});

test('trasa piesza: próg zejścia 30 m (samochód 50 m) i 1,5 × dokładność', () => {
  const line = [[0, 0], [2000, 0]];
  const walk = N.createTracker(N.buildPath({ segments: makeTrip([0, 0], [{ to: [2000, 0], mode: 'walk', route: line }]).segments }));
  const car = N.createTracker(N.buildPath({ segments: makeTrip([0, 0], [{ to: [2000, 0], mode: 'drive', route: line }]).segments }));
  fix(walk, ll(0, 0), 1e6); fix(car, ll(0, 0), 1e6);
  let w, c;
  for (let i = 1; i <= 3; i++) { w = fix(walk, ll(i * 2, 40), 1e6 + i * 1000); c = fix(car, ll(i * 10, 40), 1e6 + i * 1000); }
  assert.equal(w.status, 'offRoute', 'pieszo 40 m > 30 m'); assert.equal(c.status, 'onRoute', 'samochód 40 m < 50 m');
  // dokładność 30 m → próg pieszy 45 m
  const walk2 = N.createTracker(N.buildPath({ segments: makeTrip([0, 0], [{ to: [2000, 0], mode: 'walk', route: line }]).segments }));
  fix(walk2, ll(0, 0), 1e6, 30);
  for (let i = 1; i <= 4; i++) w = fix(walk2, ll(i * 2, 40), 1e6 + i * 1000, 30);
  assert.equal(w.status, 'onRoute');
});

// ---------- zejście i powrót ----------
test('zejście potwierdzone dopiero po 3 kolejnych odczytach; powrót dopiero poniżej 25 m', () => {
  const line = [[0, 0], [2000, 0]];
  const tr = N.createTracker(N.buildPath({ segments: makeTrip([0, 0], [{ to: [2000, 0], mode: 'walk', route: line }]).segments }));
  let t = 1e6; fix(tr, ll(0, 0), t);
  let s = fix(tr, ll(10, 60), t += 1000); assert.equal(s.status, 'onRoute'); assert.equal(s.offRouteCount, 1);
  s = fix(tr, ll(12, 70), t += 1000); assert.equal(s.status, 'onRoute'); assert.equal(s.offRouteCount, 2);
  s = fix(tr, ll(10, 5), t += 1000); assert.equal(s.offRouteCount, 0, 'odczyt na trasie zeruje licznik');
  for (let i = 0; i < 2; i++) s = fix(tr, ll(14 + i, 80), t += 1000);
  assert.equal(s.status, 'onRoute');
  s = fix(tr, ll(16, 90), t += 1000); assert.equal(s.status, 'offRoute'); assert.ok(s.distanceFromRoute > 80);
  const progressOff = s.travelledMeters;
  s = fix(tr, ll(20, 28), t += 1000); assert.equal(s.status, 'offRoute', '28 m: jeszcze poza trasą (histereza)');
  assert.equal(s.travelledMeters, progressOff, 'postęp zamrożony poza trasą');
  s = fix(tr, ll(22, 20), t += 1000); assert.equal(s.status, 'onRoute', '20 m < 25 m: powrót');
  assert.equal(s.offRouteCount, 0);
  assert.equal(T.describe(fix(tr, ll(30, 0), t += 1000)).title, 'Na trasie');
});

// ---------- pętla ----------
test('pętla (start = meta): pierwszy odczyt na starcie nie kończy nawigacji, cel po pełnym okrążeniu', () => {
  const sq = [[0, 0], [600, 0], [600, 600], [0, 600], [0, 0]];
  const t = makeTrip([0, 0], [{ to: [0, 0], mode: 'walk', route: sq }]);
  const tr = N.createTracker(N.buildPath({ segments: t.segments }));
  const first = fix(tr, ll(0, 0), 1e6);
  assert.equal(first.status, 'onRoute'); assert.ok(first.travelledMeters < 5, String(first.travelledMeters));
  const { snaps } = drive(tr, densify(sq), { v: 1.4, from: 1.4, t0: 1e6 + 1000 });
  assert.ok(monotone(snaps));
  const arrived = snaps.findIndex((s) => s.status === 'arrived');
  assert.ok(arrived > 0 && snaps[arrived].travelledMeters >= 0.95 * 2400 - 1, 'cel tylko po ≥95%');
  assert.ok(snaps.slice(0, arrived).every((s) => s.status === 'onRoute'));
});

test('pętla z metą 10 m od startu: brak przedwczesnego celu na starcie', () => {
  const route = [[0, 0], [500, 0], [500, 500], [0, 500], [0, 10]];
  const t = makeTrip([0, 0], [{ to: [0, 10], mode: 'walk', route }]);
  const tr = N.createTracker(N.buildPath({ segments: t.segments }));
  let s = fix(tr, ll(0, 8), 1e6); // bliżej mety niż startu
  assert.notEqual(s.status, 'arrived'); assert.ok(s.progress < 0.05, String(s.progress));
  s = fix(tr, ll(5, 4), 1e6 + 1000);
  assert.notEqual(s.status, 'arrived');
});

// ---------- ósemka ----------
test('ósemka: na skrzyżowaniu postęp nie przeskakuje na drugi fragment', () => {
  const eight = [[-300, -300], [300, 300], [300, -300], [-300, 300], [-300, -300]];
  const pts = densify(eight, 10), L = lengthOf(pts);
  const t = makeTrip([-300, -300], [{ to: [-300, -300], mode: 'walk', route: eight }]);
  const tr = N.createTracker(N.buildPath({ segments: t.segments }));
  const { snaps } = drive(tr, pts, { v: 1.5, side: 3, acc: 12 });
  assert.ok(monotone(snaps, 15), 'postęp bez cofnięć ponad szum na narożnikach 135°');
  // każdy odczyt dopasowany blisko swojej rzeczywistej pozycji wzdłuż trasy
  const maxErr = Math.max(...snaps.filter((s) => s.status !== 'arrived').map((s, i) => Math.abs(s.travelledMeters - i * 1.5)));
  assert.ok(maxErr < 25, 'maks. błąd ' + maxErr.toFixed(1) + ' m');
  const arrived = snaps.findIndex((s) => s.status === 'arrived');
  assert.ok(arrived > 0 && snaps.slice(0, arrived).every((s) => s.status === 'onRoute'));
  assert.ok(snaps[arrived].travelledMeters >= 0.95 * L - 1 && snaps[arrived].travelledMeters < L + 1);
  assert.equal(snaps.at(-1).status, 'arrived');
});

// ---------- powrót tą samą drogą ----------
test('powrót tą samą drogą (tam i z powrotem): bez przeskoku na odcinek powrotny, cel dopiero po powrocie', () => {
  const out = [[0, 0], [800, 0]], back = [[800, 0], [0, 0]];
  const t = makeTrip([0, 0], [{ to: [800, 0], mode: 'walk', route: out }, { to: [0, 0], mode: 'walk', route: back }]);
  const tr = N.createTracker(N.buildPath({ segments: t.segments }));
  const all = [...densify(out), ...densify(back).slice(1)];
  const { snaps } = drive(tr, all, { v: 1.3, side: 4 });
  assert.ok(monotone(snaps), 'postęp monotoniczny');
  const before = snaps.slice(0, Math.floor(800 / 1.3) - 15);
  assert.ok(before.every((s) => s.travelledMeters < 820), 'na odcinku „tam” postęp nie skacze na „z powrotem”');
  const arrived = snaps.findIndex((s) => s.status === 'arrived');
  assert.ok(arrived > 0 && snaps[arrived].travelledMeters >= 0.95 * 1600 - 1);
  assert.ok(snaps.slice(0, arrived).every((s) => s.status === 'onRoute'));
});

test('serpentyna: równoległy fragment 40 m obok nie przejmuje dopasowania (szum GPS w jego stronę)', () => {
  const hairpin = [[0, 0], [1500, 0], [1500, 40], [0, 40]];
  const t = makeTrip([0, 0], [{ to: [0, 40], mode: 'drive', route: hairpin }]);
  const tr = N.createTracker(N.buildPath({ segments: t.segments }));
  const { snaps } = drive(tr, densify(hairpin), { v: 12, to: 1400, side: 25, acc: 20 }); // przesunięcie 25 m w stronę równoległej jezdni
  assert.ok(snaps.every((s) => s.travelledMeters < 1450), 'brak przeskoku na drugą nitkę');
  assert.ok(monotone(snaps)); assert.deepEqual(statuses(snaps), ['onRoute']);
});

// ---------- luka ----------
test('luka (odcinek nieobliczony): bez fikcyjnej drogi, bez alarmu zejścia, dystans niepełny, wyjście na trasę', () => {
  const t = makeTrip([0, 0], [
    { to: [1000, 0], mode: 'drive', route: [[0, 0], [1000, 0]] },
    { to: [1000, 1000], mode: 'drive', route: null }, // szkic po prostej → luka
    { to: [2000, 1000], mode: 'drive', route: [[1000, 1000], [2000, 1000]] }
  ]);
  const path = N.buildPath({ segments: t.segments });
  assert.deepEqual(path.pieces.map((p) => p.kind), ['route', 'gap', 'route']);
  assert.equal(path.complete, false); assert.equal(path.gapCount, 1);
  assert.equal(path.edges.some((e) => path.pieces[e.piece].kind === 'gap'), false, 'luka nie jest dopasowywana jak droga');
  const tr = N.createTracker(path);
  let s = fix(tr, ll(0, 0), 1e6);
  assert.equal(s.distanceComplete, false); assert.ok(s.remainingGapMeters > 990); assert.equal(s.timeEstimated, true);
  assert.match(T.describe(s).remaining, /^min\. .*dystans niepełny$/);
  let t1 = 1e6;
  for (let d = 0; d <= 1000; d += 20) s = fix(tr, ll(d, 0), t1 += 1000);
  // rzeczywista droga przez lukę biegnie łukiem, 300 m od linii prostej
  const states = [];
  for (let k = 1; k < 50; k++) { const a = k / 50 * Math.PI / 2; states.push(fix(tr, ll(1000 + 300 * Math.sin(a) * Math.sin(a * 2), 1000 * (1 - Math.cos(a))), t1 += 1000)); }
  // przy końcu trasy (w promieniu progu) jeszcze „Na trasie”, dalej „Luka”; nigdy „Poza trasą”
  assert.deepEqual(statuses(states), ['onRoute', 'gap']);
  assert.ok(states.filter((x) => x.status === 'onRoute').every((x) => x.distanceFromRoute <= 50));
  const firstGap = states.findIndex((x) => x.status === 'gap'), lastGap = states.findLastIndex((x) => x.status === 'gap');
  assert.ok(firstGap > 0 && lastGap - firstGap > 35 && states.slice(firstGap, lastGap + 1).every((x) => x.status === 'gap'), 'ciągła luka między trasami');
  assert.ok(states.every((x) => x.offRouteCount === 0));
  assert.equal(T.describe(states[10]).title, 'Luka na trasie');
  s = fix(tr, ll(1010, 1000), t1 += 1000); s = fix(tr, ll(1040, 1000), t1 += 1000);
  assert.equal(s.status, 'onRoute'); assert.equal(s.distanceComplete, true);
  for (let d = 1060; d <= 2000; d += 20) s = fix(tr, ll(d, 1000), t1 += 1000);
  assert.equal(s.status, 'arrived');
});

test('luka na końcu trasy pieszej (bez szkicu): cel osiągalny, bez alarmu zejścia', () => {
  const t = makeTrip([0, 0], [{ to: [1000, 300], mode: 'walk', route: [[0, 0], [1000, 0]] }]); // ostatnie 300 m bez ścieżki
  const path = N.buildPath({ segments: t.segments });
  assert.deepEqual(path.pieces.map((p) => p.kind), ['route', 'gap']);
  const tr = N.createTracker(path);
  let t1 = 1e6, s;
  for (let d = 0; d <= 1000; d += 10) s = fix(tr, ll(d, 0), t1 += 1000);
  const inGap = [];
  for (let y = 10; y <= 300; y += 10) inGap.push(s = fix(tr, ll(1000 + 40 * Math.sin(y / 50), y), t1 += 1000));
  assert.ok(inGap.every((x) => ['onRoute', 'gap', 'arrived'].includes(x.status)), statuses(inGap).join());
  assert.ok(inGap.filter((x) => x.status === 'onRoute').every((x) => x.distanceFromRoute <= 30), 'na trasie tylko w promieniu progu');
  assert.ok(inGap.slice(5, -3).every((x) => x.status === 'gap'), statuses(inGap.slice(5, -3)).join());
  assert.equal(s.status, 'arrived');
});

// ---------- szkic ręczny ----------
test('szkic ręczny (manualGaps): prowadzony jako orientacyjny, kierunek strony „start” odwrócony', () => {
  // pieszo: trasa OSM od (200,0) do (800,0); start (0,0) i meta (1000,200) poza trasą
  const t = makeTrip([0, 0], [{ to: [1000, 200], mode: 'walk', route: [[200, 0], [800, 0]] }]);
  const key = t.segments[0].key;
  const manualGaps = [
    { segmentKey: key, side: 'start', via: [ll(100, 60)] },            // zapis: [koniec OSM, via, punkt]
    { segmentKey: key, side: 'end', via: [ll(900, 40), ll(950, 150)] }
  ];
  const path = N.buildPath({ segments: t.segments, manualGaps });
  assert.deepEqual(path.pieces.map((p) => p.kind), ['sketch', 'route', 'sketch']);
  assert.equal(path.complete, true); assert.equal(path.sketchCount, 2);
  const [a, , c] = path.pieces;
  assert.deepEqual([a.points[0], a.points.at(-1)], [ll(0, 0), ll(200, 0)], 'szkic startowy: punkt → trasa OSM');
  assert.deepEqual([c.points[0], c.points.at(-1)], [ll(800, 0), ll(1000, 200)], 'szkic końcowy: trasa OSM → punkt');
  const tr = N.createTracker(path);
  const walkPts = [[0, 0], [100, 60], [200, 0], [800, 0], [900, 40], [950, 150], [1000, 200]];
  const { snaps } = drive(tr, densify(walkPts, 5), { v: 1.4 });
  assert.equal(snaps[5].status, 'sketch'); assert.equal(T.describe(snaps[5]).title, 'Szkic ręczny');
  assert.ok(snaps.some((s) => s.status === 'onRoute'));
  assert.ok(monotone(snaps)); assert.equal(snaps.at(-1).status, 'arrived');
  assert.ok(!snaps.some((s) => s.status === 'offRoute' || s.status === 'gap'));
  // ten sam odcinek bez szkiców → dwie luki
  assert.deepEqual(N.buildPath({ segments: t.segments }).pieces.map((p) => p.kind), ['gap', 'route', 'gap']);
});

// ---------- GPS: utrata, odzyskanie, odczyty niedokładne i stare ----------
test('utrata i odzyskanie sygnału GPS (tunel): stan, ponowne dopasowanie po przejechanym odcinku', () => {
  const line = [[0, 0], [5000, 0]];
  const tr = N.createTracker(N.buildPath({ segments: makeTrip([0, 0], [{ to: [5000, 0], mode: 'drive', route: line }]).segments }));
  let { t } = drive(tr, densify(line), { v: 20, to: 1000 });
  assert.equal(tr.tick(t + 25_000).status, 'onRoute', '25 s: jeszcze z sygnałem');
  let s = tr.tick(t + 31_000);
  assert.equal(s.status, 'noSignal'); assert.equal(s.signal, 'lost');
  assert.equal(T.describe(s).title, 'Brak sygnału GPS');
  assert.ok(Math.abs(s.travelledMeters - 1000) < 30, 'ostatni postęp zachowany');
  // po 60 s ok. 1200 m dalej
  s = fix(tr, ll(2220, 6), t + 60_000);
  assert.equal(s.status, 'onRoute'); assert.equal(s.signal, 'ok');
  assert.ok(Math.abs(s.travelledMeters - 2220) < 5, String(s.travelledMeters));
});

test('odczyty niedokładne, stare, z przyszłości, nieprawidłowe i spóźnione są odrzucane bez zmiany stanu', () => {
  const tr = N.createTracker(N.buildPath({ segments: makeTrip([0, 0], [{ to: [1000, 0], mode: 'walk', route: [[0, 0], [1000, 0]] }]).segments }));
  let t = 1e6;
  const base = fix(tr, ll(100, 0), t);
  const same = (s) => { assert.equal(s.travelledMeters, base.travelledMeters); assert.equal(s.status, base.status); };
  let s = tr.update({ ...ll(300, 0), accuracy: 51, timestamp: t + 1000 }, t + 1000); same(s); assert.equal(s.lastRejected, 'accuracy');
  s = tr.update({ ...ll(300, 0), accuracy: 50, timestamp: t + 2000 - 31_000 }, t + 2000); same(s); assert.equal(s.lastRejected, 'stale');
  s = tr.update({ ...ll(300, 0), accuracy: 5, timestamp: t + 10_000 }, t + 2000); same(s); assert.equal(s.lastRejected, 'future');
  s = tr.update({ ...ll(300, 0), accuracy: 5, timestamp: t - 1 }, t + 2000); same(s); assert.equal(s.lastRejected, 'outOfOrder');
  for (const bad of [null, {}, { lat: NaN, lon: 18, accuracy: 5, timestamp: t }, { ...ll(1, 1), accuracy: -1, timestamp: t + 3000 }, { ...ll(1, 1), accuracy: 5 }, { lat: 91, lon: 0, accuracy: 5, timestamp: t + 3000 }]) {
    s = tr.update(bad, t + 3000); same(s); assert.equal(s.lastRejected, 'invalid');
  }
  // dokładność dokładnie 50 m i wiek dokładnie 30 s są przyjmowane
  s = tr.update({ ...ll(110, 0), accuracy: 50, timestamp: t + 4000 - 30_000 + 30_000 }, t + 4000); assert.equal(s.lastRejected, null);
  // same niedokładne odczyty przez >30 s = brak sygnału GPS
  for (let k = 1; k <= 32; k++) s = tr.update({ ...ll(120, 0), accuracy: 80, timestamp: t + 4000 + k * 1000 }, t + 4000 + k * 1000);
  assert.equal(tr.tick(t + 4000 + 32_000).status, 'noSignal');
});

// ---------- przedwczesny cel ----------
test('przedwczesny cel: trasa przechodzi obok mety w połowie, skok wprost do mety na początku', () => {
  // „lizak”: w połowie trasy przejście 15 m od mety, potem pętla i powrót do mety
  const route = [[0, 0], [1000, 0], [1000, 15], [1500, 15], [1500, 500], [1000, 500], [1000, 30]];
  const t = makeTrip([0, 0], [{ to: [1000, 30], mode: 'walk', route }]);
  const path = N.buildPath({ segments: t.segments });
  let tr = N.createTracker(path);
  const { snaps } = drive(tr, densify(route), { v: 1.4 });
  const passing = snaps.filter((s) => s.travelledMeters > 990 && s.travelledMeters < 1100);
  assert.ok(passing.length > 0 && passing.every((s) => s.status !== 'arrived'), 'mijanie mety w połowie nie kończy nawigacji');
  assert.equal(snaps.at(-1).status, 'arrived');
  // skok z pozycji startowej prosto na metę: brak celu (postęp < 95%)
  tr = N.createTracker(path);
  fix(tr, ll(0, 0), 1e6);
  const jump = fix(tr, ll(1000, 30), 1e6 + 1000);
  assert.notEqual(jump.status, 'arrived'); assert.ok(jump.progress < 0.95);
});

// ---------- teksty ----------
test('nav-texts: 7 stanów, „Nawigacja zakończona”, bez słownictwa o obserwowaniu, formatowanie', () => {
  const titles = ['onRoute', 'offRoute', 'noSignal', 'recenter', 'gap', 'sketch', 'arrived'].map((k) => T.STATES[k].title);
  assert.deepEqual(titles, ['Na trasie', 'Poza trasą', 'Brak sygnału GPS', 'Mapa przesunięta', 'Luka na trasie', 'Szkic ręczny', 'Dotarłeś do celu']);
  assert.equal(T.STATES.recenter.action, 'Wróć do pozycji');
  assert.match(T.STATES.arrived.detail, /Nawigacja zakończona/);
  assert.match(T.STATES.gap.detail, /Dystans niepełny/); assert.match(T.STATES.sketch.detail, /orientacyjny/);
  const src = readFileSync(TEXTS_PATH, 'utf8') + readFileSync(NAV_PATH, 'utf8');
  assert.doesNotMatch(src.toLowerCase(), /śledz|śledzi|tracking|monitoruj|namierz/);
  assert.equal(T.formatDistance(42), '40 m'); assert.equal(T.formatDistance(950), '950 m'); assert.equal(T.formatDistance(998), '1,0 km');
  assert.equal(T.formatDistance(1240), '1,2 km'); assert.equal(T.formatDistance(12_600), '13 km'); assert.equal(T.formatDistance(NaN), '—');
  assert.equal(T.formatDuration(20), '< 1 min'); assert.equal(T.formatDuration(25 * 60), '25 min'); assert.equal(T.formatDuration(65 * 60), '1 h 05 min');
  assert.equal(T.formatProgress(0.426), '43%');
  const d = T.describe({ status: 'offRoute', signal: 'ok', remainingMeters: 1500, remainingGapMeters: 0, distanceComplete: true, remainingSeconds: 1800, progress: 0.5, distanceFromRoute: 64 });
  assert.deepEqual([d.title, d.remaining, d.time, d.fromRoute], ['Poza trasą', '1,5 km', 'ok. 30 min', '65 m']);
  const a = T.describe({ status: 'arrived', signal: 'ok', remainingMeters: 0, distanceComplete: true, remainingSeconds: 0, progress: 1 });
  assert.equal(a.remaining, 'Nawigacja zakończona'); assert.equal(a.time, '');
  assert.equal(T.describe({ status: 'noSignal', signal: 'waiting', remainingMeters: 10, distanceComplete: true, remainingSeconds: 1, progress: 0 }).detail, 'Czekam na pierwszą pozycję.');
});

// ---------- prywatność ----------
test('prywatność (kod): brak pamięci przeglądarki, sieci, GPS, logów i Supabase w modułach nawigacji', () => {
  for (const url of [NAV_PATH, TEXTS_PATH]) {
    const code = readFileSync(url, 'utf8').replace(/\/\*[^]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    for (const banned of ['localStorage', 'sessionStorage', 'indexedDB', 'WORKING_KEY', 'document.cookie', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'EventSource', 'navigator', 'geolocation', 'console.', 'supabase', 'postMessage', 'importScripts', 'import(', 'eval(', 'Function('])
      assert.ok(!code.includes(banned), url.pathname.split('/').pop() + ' zawiera ' + banned);
  }
});

test('prywatność (wykonanie): moduł działa w piaskownicy bez dostępu do pamięci przeglądarki, sieci i GPS', () => {
  const touched = [];
  const trap = (name) => new Proxy({}, { get(_, k) { touched.push(name + '.' + String(k)); return () => {}; } });
  const sandbox = { localStorage: trap('localStorage'), sessionStorage: trap('sessionStorage'), navigator: trap('navigator'),
    fetch: () => touched.push('fetch'), XMLHttpRequest: function () { touched.push('XHR'); }, console: trap('console'), Date, Math, Object, Array, Number, String, Set, Error, JSON, Infinity, NaN };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(NAV_PATH, 'utf8'), sandbox);
  vm.runInContext(readFileSync(TEXTS_PATH, 'utf8'), sandbox);
  const NC = sandbox.NordicNavCore, NT = sandbox.NordicNavTexts;
  const line = [[0, 0], [1000, 0]];
  const tr = NC.createTracker(NC.buildPath({ segments: makeTrip([0, 0], [{ to: [1000, 0], mode: 'walk', route: line }]).segments }));
  for (let d = 0; d <= 1000; d += 10) NT.describe(tr.update({ ...ll(d, 3), accuracy: 9, timestamp: 1e6 + d * 100 }, 1e6 + d * 100));
  tr.tick(1e9);
  assert.deepEqual(touched, []);
});

test('prywatność (pamięć): reset() i dispose() usuwają pozycję; brak pozycji w konfiguracji i przebiegu', () => {
  const line = [[0, 0], [1000, 0]];
  const path = N.buildPath({ segments: makeTrip([0, 0], [{ to: [1000, 0], mode: 'walk', route: line }]).segments });
  const tr = N.createTracker(path);
  const s = fix(tr, ll(300, 4), 1e6);
  assert.ok(s.matched && s.accuracy === 8);
  assert.ok(Object.isFrozen(s));
  const r = tr.reset();
  assert.equal(r.matched, null); assert.equal(r.accuracy, null); assert.equal(r.travelledMeters, 0); assert.equal(r.signal, 'waiting');
  fix(tr, ll(300, 4), 2e6);
  tr.dispose();
  assert.throws(() => tr.update({ ...ll(1, 1), accuracy: 5, timestamp: 3e6 }, 3e6), /zamknięty/);
  assert.doesNotMatch(JSON.stringify(path.pieces), /accuracy|timestamp/);
});

// ---------- E1.1: regresja audytu (100% i 0 m tylko po celu, luka bez zawyżania, linia prosta) ----------
// Niezmiennik prezentacji sprawdzany w każdym odczycie: przed potwierdzonym celem nigdy 100% ani „0 m”,
// a pozostały dystans nigdy mniejszy niż rzeczywista odległość do celu w linii prostej.
function assertHonest(snaps, label) {
  for (const s of snaps) {
    if (s.status === 'arrived') { assert.equal(s.progress, 1); assert.equal(s.remainingMeters, 0); continue; }
    assert.ok(s.progress < 1 && s.routeProgress < 1, label + ': postęp ' + s.progress);
    assert.ok(s.remainingMeters > 0, label + ': pozostało 0 przed celem');
    if (s.directMeters !== null) assert.ok(s.remainingMeters >= s.directMeters - 1e-6, label + ': pozostało < linia prosta');
    const d = T.describe(s);
    assert.notEqual(d.progress, '100%', label); assert.doesNotMatch(d.remaining, /(^|\D)0 m/, label + ': ' + d.remaining);
  }
}

test('E1.1 przypadek A (audyt): luka na końcu, ruch ukośny — bez 100%, pozostało ≈ 300 m, dystans niepełny', () => {
  const t = makeTrip([0, 0], [{ to: [1000, 300], mode: 'walk', route: [[0, 0], [1000, 0]] }]);
  const tr = N.createTracker(N.buildPath({ segments: t.segments }));
  const snaps = []; let time = 1e6;
  for (let x = 0; x <= 1000; x += 2) snaps.push(fix(tr, ll(x, 0), time += 1000));
  for (let y = 0; y <= 300; y += 2) snaps.push(fix(tr, ll(1000 + y, y), time += 1000));
  const s = snaps.at(-1);
  const real = N.metersBetween(ll(1300, 300), ll(1000, 300));
  assert.equal(s.status, 'gap');
  assert.equal(s.distanceComplete, false);
  assert.ok(Math.abs(s.directMeters - real) < 1, String(s.directMeters));
  assert.ok(Math.abs(s.remainingGapMeters - real) < 1 && s.remainingMeters >= real - 1, String(s.remainingMeters));
  assert.ok(s.progress < 0.8, String(s.progress));
  const d = T.describe(s);
  assert.equal(d.remaining, 'min. 300 m · dystans niepełny'); assert.equal(d.direct, '300 m w linii prostej');
  assertHonest(snaps, 'A');
});

test('E1.1 przypadek B (audyt): jazda 40 m obok trasy do końca — na trasie, 40 m do celu, bez 100%', () => {
  const t = makeTrip([0, 0], [{ to: [1000, 0], mode: 'drive', route: [[0, 0], [1000, 0]] }]);
  const tr = N.createTracker(N.buildPath({ segments: t.segments }));
  const snaps = []; let time = 1e6;
  for (let x = 0; x <= 1000; x += 10) snaps.push(fix(tr, ll(x, 40), time += 1000));
  const s = snaps.at(-1);
  assert.equal(s.status, 'onRoute');
  assert.equal(s.remainingRouteMeters, 0, 'wzdłuż trasy: koniec geometrii');
  assert.ok(Math.abs(s.directMeters - N.metersBetween(ll(1000, 40), ll(1000, 0))) < 1);
  assert.equal(s.remainingMeters, s.directMeters, 'prezentowany dystans = linia prosta');
  assert.ok(s.progress < 0.97, String(s.progress));
  const d = T.describe(s);
  assert.deepEqual([d.remaining, d.direct, d.progress], ['40 m', '40 m w linii prostej', '96%']);
  assertHonest(snaps, 'B');
  // dojazd na metę: cel i dopiero wtedy 100% / „Nawigacja zakończona”
  const fin = fix(tr, ll(1000, 10), time += 1000);
  assert.equal(fin.status, 'arrived');
  assert.deepEqual([T.describe(fin).progress, T.describe(fin).remaining], ['100%', 'Nawigacja zakończona']);
});

test('E1.1 luka: zły kierunek, potem powrót — dystans rośnie i maleje, bez alarmu, cel po dojściu', () => {
  const t = makeTrip([0, 0], [{ to: [1000, 300], mode: 'walk', route: [[0, 0], [1000, 0]] }]);
  const tr = N.createTracker(N.buildPath({ segments: t.segments }));
  const snaps = []; let time = 1e6;
  for (let x = 0; x <= 1000; x += 2) snaps.push(fix(tr, ll(x, 0), time += 1000));
  // 200 m w złą stronę (na południe, od celu)
  const wrong = []; for (let y = 2; y <= 200; y += 2) wrong.push(fix(tr, ll(1000 + y / 4, -y), time += 1000));
  assert.ok(wrong.every((x) => x.status === 'onRoute' || x.status === 'gap'), statuses(wrong).join());
  const far = wrong.at(-1);
  assert.equal(far.status, 'gap'); assert.equal(far.offRouteCount, 0);
  assert.ok(far.remainingMeters > 450, 'dystans rośnie: ' + far.remainingMeters);
  assert.ok(far.remainingMeters >= far.directMeters - 1e-6);
  // powrót i dojście do celu
  const back = []; for (let k = 1; k <= 260; k++) back.push(fix(tr, ll(1050 - 50 * k / 260, -200 + 500 * k / 260), time += 1000));
  const before = back.findIndex((x) => x.status === 'arrived');
  assert.ok(before > 0, 'cel osiągnięty po powrocie');
  const approach = back.slice(0, before).filter((x) => x.status === 'gap');
  assert.ok(approach.length > 100 && approach.every((x, i) => i === 0 || x.remainingMeters <= approach[i - 1].remainingMeters + 3), 'dystans maleje przy powrocie');
  assertHonest([...snaps, ...wrong, ...back], 'zły kierunek');
});

test('E1.1 luka w środku: zły kierunek i powrót na poprzedni odcinek, potem wyjście na kolejną trasę', () => {
  const t = makeTrip([0, 0], [
    { to: [1000, 0], mode: 'drive', route: [[0, 0], [1000, 0]] },
    { to: [1000, 1000], mode: 'drive', route: null },
    { to: [2000, 1000], mode: 'drive', route: [[1000, 1000], [2000, 1000]] }
  ]);
  const tr = N.createTracker(N.buildPath({ segments: t.segments }));
  const snaps = []; let time = 1e6;
  for (let x = 0; x <= 1000; x += 20) snaps.push(fix(tr, ll(x, 0), time += 1000));
  for (let y = 20; y <= 300; y += 20) snaps.push(fix(tr, ll(1000 + y, -y), time += 1000)); // zły kierunek
  assert.equal(snaps.at(-1).status, 'gap');
  const wrongRemaining = snaps.at(-1).remainingMeters;
  // dolna granica: od pozycji do końca luki (1334 m, więcej niż długość luki) + kolejna trasa
  assert.ok(wrongRemaining >= N.metersBetween(ll(1300, -300), ll(1000, 1000)) + 990, String(wrongRemaining));
  for (let y = 300; y >= 0; y -= 20) snaps.push(fix(tr, ll(1000 + y, -y), time += 1000));   // powrót do końca 1. trasy
  assert.equal(snaps.at(-1).status, 'onRoute', 'powrót na poprzedni odcinek');
  assert.ok(snaps.at(-1).remainingMeters < wrongRemaining);
  for (let y = 20; y <= 1000; y += 20) snaps.push(fix(tr, ll(1000, y), time += 1000));
  for (let x = 1020; x <= 2000; x += 20) snaps.push(fix(tr, ll(x, 1000), time += 1000));
  assert.ok(snaps.every((x) => x.status !== 'offRoute'));
  assert.equal(snaps.at(-1).status, 'arrived');
  assertHonest(snaps, 'luka w środku');
});

test('E1.1 niezmiennik prezentacji w scenariuszach E1 (pętla, ósemka, powrót tą samą drogą, szkic)', () => {
  const runs = [
    { legs: [{ to: [0, 0], mode: 'walk', route: [[0, 0], [600, 0], [600, 600], [0, 600], [0, 0]] }], walk: [[0, 0], [600, 0], [600, 600], [0, 600], [0, 0]], v: 1.4 },
    { legs: [{ to: [-300, -300], mode: 'walk', route: [[-300, -300], [300, 300], [300, -300], [-300, 300], [-300, -300]] }], start: [-300, -300], walk: [[-300, -300], [300, 300], [300, -300], [-300, 300], [-300, -300]], v: 1.5 },
    { legs: [{ to: [800, 0], mode: 'walk', route: [[0, 0], [800, 0]] }, { to: [0, 0], mode: 'walk', route: [[800, 0], [0, 0]] }], walk: [[0, 0], [800, 0], [0, 0]], v: 1.3 }
  ];
  for (const r of runs) {
    const t = makeTrip(r.start || [0, 0], r.legs);
    const tr = N.createTracker(N.buildPath({ segments: t.segments }));
    const { snaps } = drive(tr, densify(r.walk), { v: r.v, side: 3 });
    assertHonest(snaps, JSON.stringify(r.walk[1]));
    assert.equal(snaps.at(-1).status, 'arrived');
  }
});

test('E1.1 nav-texts: zaokrąglanie przed celem — 99% zamiast 100%, „< 5 m” zamiast „0 m”', () => {
  assert.equal(T.formatProgress(0.996), '99%'); assert.equal(T.formatProgress(0.996, true), '100%');
  assert.equal(T.formatProgress(0.994), '99%'); assert.equal(T.formatProgress(1, true), '100%');
  assert.equal(T.formatRemaining(2), '< 5 m'); assert.equal(T.formatRemaining(0), '< 5 m'); assert.equal(T.formatRemaining(0, true), '0 m');
  assert.equal(T.formatRemaining(7), '5 m'); assert.equal(T.formatRemaining(998), '1,0 km');
  const d = T.describe({ status: 'onRoute', signal: 'ok', remainingMeters: 3, directMeters: 3, distanceComplete: true, remainingSeconds: 2, progress: 0.997 });
  assert.deepEqual([d.remaining, d.direct, d.progress], ['< 5 m', '< 5 m w linii prostej', '99%']);
  assert.equal(T.describe({ status: 'arrived', signal: 'ok', remainingMeters: 0, directMeters: 12, distanceComplete: true, remainingSeconds: 0, progress: 1 }).direct, '');
});

// ---------- E1.2: regresja audytu (krótka pętla, aktualność pomiaru GPS) ----------
test('E1.2 krótka pętla ~90 m: pierwszy odczyt (0,6) lub (0,8) przy starcie i mecie nie kończy nawigacji', () => {
  const route = [[0, 0], [25, 0], [25, 25], [0, 25], [0, 10]];
  const t = makeTrip([0, 0], [{ to: [0, 10], mode: 'walk', route }]);
  const path = N.buildPath({ segments: t.segments });
  assert.ok(Math.abs(path.totalMeters - 90) < 1, String(path.totalMeters));
  for (const y of [6, 8]) {
    const tr = N.createTracker(path);
    let time = 1e6;
    const first = fix(tr, ll(0, y), time);
    assert.equal(first.status, 'onRoute', '(0,' + y + ')');
    assert.ok(first.travelledMeters < 1 && first.progress < 0.05, '(0,' + y + '): ' + first.travelledMeters);
    assert.notEqual(T.describe(first).progress, '100%');
    // kolejne odczyty w miejscu (szum przy starcie/mecie) — nadal bez celu
    const still = [];
    for (const yy of [y, 7, 8, 6, 9, 5, 8]) still.push(fix(tr, ll(0.5, yy), time += 1000));
    assert.ok(still.every((x) => x.status === 'onRoute' && x.travelledMeters < 15), still.map((x) => x.travelledMeters.toFixed(0)).join());
    // przejście całej pętli → cel dopiero po ≥ 95%
    const { snaps } = drive(tr, densify([[0, y], [0, 0], [25, 0], [25, 25], [0, 25], [0, 10]], 2), { v: 1.2, t0: time + 1000 });
    const arrived = snaps.findIndex((x) => x.status === 'arrived');
    assert.ok(arrived > 0, '(0,' + y + '): brak celu po pętli');
    assert.ok(snaps[arrived].travelledMeters >= 0.95 * path.totalMeters - 1e-6, String(snaps[arrived].travelledMeters));
    assert.ok(snaps.slice(0, arrived).every((x) => x.progress < 1 && x.status === 'onRoute'));
  }
});

test('E1.2 cel nigdy na pierwszym odczycie; jednoznaczny start w środku trasy nadal działa', () => {
  // trasa liniowa, użytkownik już przy mecie: pierwszy odczyt dopasowany do końca, cel dopiero przy drugim
  const line = [[0, 0], [2000, 0]];
  const path = N.buildPath({ segments: makeTrip([0, 0], [{ to: [2000, 0], mode: 'drive', route: line }]).segments });
  let tr = N.createTracker(path);
  let s = fix(tr, ll(1995, 3), 1e6);
  assert.notEqual(s.status, 'arrived'); assert.ok(s.travelledMeters > 1980 && s.progress < 1);
  s = fix(tr, ll(1996, 3), 1e6 + 1000);
  assert.equal(s.status, 'arrived');
  // start w środku trasy liniowej
  tr = N.createTracker(path);
  s = fix(tr, ll(1200, 6), 1e6);
  assert.equal(s.status, 'onRoute'); assert.ok(Math.abs(s.travelledMeters - 1200) < 2, String(s.travelledMeters));
  // start w środku dużej pętli (600 m, start = meta): jednoznaczne dopasowanie po drugiej stronie
  const sq = [[0, 0], [600, 0], [600, 600], [0, 600], [0, 0]];
  tr = N.createTracker(N.buildPath({ segments: makeTrip([0, 0], [{ to: [0, 0], mode: 'walk', route: sq }]).segments }));
  s = fix(tr, ll(600, 300), 1e6);
  assert.ok(Math.abs(s.travelledMeters - 900) < 2, String(s.travelledMeters));
  const { snaps } = drive(tr, densify([[600, 300], [600, 600], [0, 600], [0, 0]]), { v: 1.4, t0: 1e6 + 1000 });
  assert.ok(monotone(snaps)); assert.equal(snaps.at(-1).status, 'arrived');
});

test('E1.2 aktualność GPS liczona od chwili pomiaru: odczyt 29 s, tick po 15 s → brak sygnału', () => {
  const path = N.buildPath({ segments: makeTrip([0, 0], [{ to: [1000, 0], mode: 'drive', route: [[0, 0], [1000, 0]] }]).segments });
  const now = 1e6;
  let tr = N.createTracker(path);
  let s = tr.update({ ...ll(100, 0), accuracy: 8, timestamp: now - 29_000 }, now);
  assert.equal(s.status, 'onRoute'); assert.equal(s.lastRejected, null);
  s = tr.tick(now + 15_000); // pomiar ma 44 s
  assert.equal(s.status, 'noSignal'); assert.equal(s.signal, 'lost');
  assert.equal(T.describe(s).title, 'Brak sygnału GPS');
  // świeży pomiar przywraca sygnał
  s = tr.update({ ...ll(140, 0), accuracy: 8, timestamp: now + 15_000 }, now + 15_000);
  assert.equal(s.status, 'onRoute'); assert.equal(s.signal, 'ok');
  // granica: pomiar 10 s + 15 s = 25 s → sygnał nadal jest; 10 s + 21 s = 31 s → brak
  tr = N.createTracker(path);
  tr.update({ ...ll(100, 0), accuracy: 8, timestamp: now - 10_000 }, now);
  assert.equal(tr.tick(now + 15_000).status, 'onRoute');
  assert.equal(tr.tick(now + 20_000).status, 'onRoute');
  assert.equal(tr.tick(now + 21_000).status, 'noSignal');
  // odczyt odebrany teraz, ale zmierzony 32 s temu, nie odświeża sygnału (odrzucony jako stary)
  s = tr.update({ ...ll(110, 0), accuracy: 8, timestamp: now - 10_000 }, now + 22_000);
  assert.equal(s.lastRejected, 'stale'); assert.equal(tr.tick(now + 22_000).status, 'noSignal');
});

// ---------- E1.3: przerwy w GPS przy niejednoznacznym dopasowaniu (pętle) ----------
// Szum deterministyczny (powtarzalne wyniki): przesunięcie do ±amp m w obu osiach.
function noiseGen(seed) { let x = seed >>> 0; return (amp) => { x = (x * 1664525 + 1013904223) >>> 0; const a = (x / 2 ** 32) * 2 - 1; x = (x * 1664525 + 1013904223) >>> 0; const b = (x / 2 ** 32) * 2 - 1; return [a * amp, b * amp]; }; }
// Pętla kwadratowa o obwodzie ~L; meta na starcie (zamknięta) lub 40% boku nad startem (jak przypadek C).
function squareLoop(L, closed) {
  const a = L / 4, end = closed ? [0, 0] : [0, a * 0.4];
  const route = [[0, 0], [a, 0], [a, a], [0, a], end];
  return { route, end, path: N.buildPath({ segments: makeTrip([0, 0], [{ to: end, mode: 'walk', route }]).segments }) };
}

test('E1.3 przypadki C i D z audytu: postój po przerwie 15 s i 45 s (z tick) nie daje postępu ani celu', () => {
  for (const closed of [false, true]) {
    const { path } = squareLoop(100, closed); // trasa z audytu: bok 25 m
    for (const gap of [15, 45]) {
      const tr = N.createTracker(path), t0 = 1e6;
      const a = fix(tr, ll(0, 8), t0);
      if (gap === 45) assert.equal(tr.tick(t0 + gap * 1000).status, 'noSignal');
      const b = fix(tr, ll(0, 8), t0 + gap * 1000);
      const c = fix(tr, ll(0, 3), t0 + gap * 1000 + 1000);
      for (const x of [a, b, c]) {
        assert.equal(x.status, 'onRoute', (closed ? 'D ' : 'C ') + gap + 's');
        assert.ok(x.travelledMeters < 1 && T.describe(x).progress === '0%', (closed ? 'D ' : 'C ') + gap + 's: ' + x.travelledMeters);
      }
    }
  }
});

test('E1.3 seria: postój przy starcie i mecie — odstępy 1/5/15/45 s, szum 0/3/8 m, pętle 40/90/200/600 m', () => {
  let cases = 0;
  for (const L of [40, 90, 200, 600]) for (const closed of [true, false]) {
    const { path } = squareLoop(L, closed);
    for (const interval of [1, 5, 15, 45]) for (const amp of [0, 3, 8]) {
      const tr = N.createTracker(path), noise = noiseGen(L * 1000 + interval * 10 + amp);
      let time = 1e6;
      const near = closed ? [0, Math.min(8, L / 8)] : [0, Math.min(8, L / 4 * 0.3)];
      for (let k = 0; k < 12; k++) {
        if (interval >= 45) tr.tick(time - 1);
        const [dx, dy] = noise(amp);
        const s = fix(tr, ll(near[0] + dx, near[1] + dy), time, 8);
        const label = `L=${L} ${closed ? 'zamknięta' : 'meta obok'} co ${interval}s szum ${amp}m #${k}`;
        assert.notEqual(s.status, 'arrived', label); // cel nigdy — także gdy pętla jest mniejsza niż szum
        assert.notEqual(T.describe(s).progress, '100%', label);
        // postęp sprawdzalny tylko, gdy bok pętli jest większy niż szum GPS (rozróżnialna geometria)
        if (L / 4 >= 2 * amp + 8) assert.ok(s.routeProgress < 0.5, label + ': ' + s.travelledMeters.toFixed(1));
        time += interval * 1000;
      }
      cases++;
    }
  }
  assert.equal(cases, 96);
});

test('E1.3 seria: przejście całej pętli — odstępy 1/5/15 s, szum 0/3/8 m, pętle 90/200/600 m → cel dopiero po ≥ 95%', () => {
  let cases = 0;
  for (const L of [90, 200, 600]) for (const closed of [true, false]) {
    const { route, path } = squareLoop(L, closed);
    const pts = densify(route, 1), total = lengthOf(pts);
    for (const interval of [1, 5, 15]) {
      if (1.4 * interval > L / 4) continue; // odczyty rzadsze niż bok pętli — przypadek poniżej
      for (const amp of [0, 3, 8]) {
        const tr = N.createTracker(path), noise = noiseGen(L + interval * 7 + amp * 13);
        const label = `L=${L} ${closed ? 'zamknięta' : 'meta obok'} co ${interval}s szum ${amp}m`;
        let time = 1e6, arrived = null, walked = 0;
        const snaps = [];
        for (let d = 0; d <= total + 1e-9; d += 1.4 * interval) {
          const [dx, dy] = noise(amp), q = along(pts, d);
          const p = xy(q), s = fix(tr, ll(p.x + dx, p.y + dy), time, 8);
          snaps.push(s); time += interval * 1000; walked = d;
          if (s.status === 'arrived') { arrived = s; break; }
        }
        if (!arrived) { // ostatni odczyt dokładnie na mecie
          const e = fix(tr, ll(...squareLoop(L, closed).end), time, 8); snaps.push(e); walked = total; arrived = e.status === 'arrived' ? e : null;
        }
        assert.ok(arrived, label + ': brak celu');
        assert.ok(snaps.slice(0, -1).every((x) => x.status !== 'arrived' && x.progress < 1), label);
        // cel dopiero, gdy symulowany użytkownik rzeczywiście przeszedł pętlę (z marginesem szumu)
        assert.ok(walked >= 0.95 * total - 2 * amp - 5, label + ': cel po ' + walked.toFixed(0) + ' z ' + total.toFixed(0) + ' m');
        cases++;
      }
    }
  }
  assert.ok(cases >= 36, String(cases));
});

test('E1.3 odczyty rzadsze niż pętla: bez potwierdzenia postępu nie ma celu (wymagane potwierdzenie)', () => {
  const { path } = squareLoop(40, false); // bok 10 m
  const tr = N.createTracker(path);
  let time = 1e6;
  fix(tr, ll(0, 3), time);
  // cała pętla pokonana w czasie przerwy; kolejny odczyt znowu przy starcie/mecie
  tr.tick(time += 45_000);
  const s = fix(tr, ll(0, 4), time);
  assert.notEqual(s.status, 'arrived'); assert.ok(s.routeProgress < 0.5);
});

test('E1.3 zachowane: tunel na zakręcie (przeskok, gdy bieżący fragment przestał pasować), powrót tą samą drogą z rzadkimi odczytami', () => {
  // tunel: odczyt przed zakrętem, 40 s przerwy, odczyt 300 m za zakrętem (linia prosta 316 m, wzdłuż trasy 400 m)
  const road = [[0, 0], [1000, 0], [1000, 1000]];
  const tr = N.createTracker(N.buildPath({ segments: makeTrip([0, 0], [{ to: [1000, 1000], mode: 'drive', route: road }]).segments }));
  let { t } = drive(tr, densify(road), { v: 20, to: 900 });
  assert.equal(tr.tick(t + 40_000).status, 'noSignal');
  let s = fix(tr, ll(1003, 300), t + 40_000);
  assert.equal(s.status, 'onRoute'); assert.ok(Math.abs(s.travelledMeters - 1300) < 5, String(s.travelledMeters));
  // powrót tą samą drogą, odczyty co 5 s z szumem 3 m
  const out = [[0, 0], [600, 0]], back = [[600, 0], [0, 0]];
  const tr2 = N.createTracker(N.buildPath({ segments: makeTrip([0, 0], [{ to: [600, 0], mode: 'walk', route: out }, { to: [0, 0], mode: 'walk', route: back }]).segments }));
  const noise = noiseGen(7), all = [...densify(out, 1), ...densify(back, 1).slice(1)];
  const snaps = []; let time = 1e6;
  for (let i = 0; i < all.length; i += 7) { const [dx, dy] = noise(3); snaps.push(fix(tr2, ll(all[i][0] + dx, all[i][1] + dy), time += 5000)); }
  snaps.push(fix(tr2, ll(0, 0), time += 5000));
  const arrived = snaps.findIndex((x) => x.status === 'arrived');
  assert.ok(arrived > 0 && snaps[arrived].travelledMeters >= 0.95 * 1200 - 1, String(arrived));
  assert.ok(snaps.slice(0, Math.floor(snaps.length / 2) - 3).every((x) => x.travelledMeters < 620), 'brak przeskoku na odcinek powrotny');
});

test('E1.3 powrót na trasę po zejściu przy starcie krótkiej pętli nie przeskakuje na metę', () => {
  const { path } = squareLoop(100, false);
  const tr = N.createTracker(path);
  let time = 1e6, s = fix(tr, ll(0, 8), time);
  for (const x of [-40, -60, -80]) s = fix(tr, ll(x, 8), time += 1000);
  assert.equal(s.status, 'offRoute');
  s = fix(tr, ll(-10, 8), time += 1000); // jeszcze > 25 m od mety? (meta (0,10) — 10 m) … powrót po 1 odczycie
  s = fix(tr, ll(0, 8), time += 1000);
  assert.equal(s.status, 'onRoute'); assert.ok(s.travelledMeters < 15, String(s.travelledMeters));
  assert.notEqual(s.status, 'arrived');
});

test('E1.3 test obciążeniowy: 20 ziaren szumu × pętle 40/90/200/600 m × odstępy 1/5/15/45 s × szum 0/3/8 m', () => {
  let stillRuns = 0, falseArrivals = 0, walkRuns = 0, early = 0;
  const missed = [];
  for (const L of [40, 90, 200, 600]) for (const closed of [true, false]) {
    const { route, end, path } = squareLoop(L, closed);
    const pts = densify(route, 1), total = lengthOf(pts);
    for (const interval of [1, 5, 15, 45]) for (const amp of [0, 3, 8]) for (let seed = 1; seed <= 20; seed++) {
      // postój przy starcie/mecie przez 30 odczytów
      { const tr = N.createTracker(path), nz = noiseGen(seed * 7919 + L + interval + amp);
        const near = closed ? [0, Math.min(8, L / 8)] : [0, Math.min(8, L / 4 * 0.3)];
        let time = 1e6;
        for (let k = 0; k < 30; k++) {
          if (interval >= 45) tr.tick(time - 1);
          const [dx, dy] = nz(amp);
          if (fix(tr, ll(near[0] + dx, near[1] + dy), time, 8).status === 'arrived') { falseArrivals++; break; }
          time += interval * 1000;
        }
        stillRuns++; }
      // przejście pętli (gdy odczyty gęstsze niż bok pętli)
      if (L >= 90 && 1.4 * interval <= L / 4) {
        const tr = N.createTracker(path), nz = noiseGen(seed * 104729 + L + interval + amp);
        let time = 1e6, arrived = false;
        for (let d = 0; d <= total + 1e-9; d += 1.4 * interval) {
          const [dx, dy] = nz(amp), q = xy(along(pts, d));
          if (fix(tr, ll(q.x + dx, q.y + dy), time, 8).status === 'arrived') { arrived = true; if (d < 0.95 * total - 2 * amp - 5) early++; break; }
          time += interval * 1000;
        }
        if (!arrived && fix(tr, ll(...end), time, 8).status !== 'arrived') missed.push({ L, interval, amp });
        walkRuns++;
      }
    }
  }
  assert.equal(stillRuns, 1920); assert.equal(falseArrivals, 0, 'fałszywy cel przy postoju');
  assert.equal(walkRuns, 1200); assert.equal(early, 0, 'cel przed przejściem pętli');
  // Konserwatyzm: brak automatycznego celu dopuszczalny tylko przy rzadkich (15 s) i zaszumionych (8 m) odczytach na małych pętlach.
  assert.ok(missed.length <= 12, String(missed.length));
  assert.ok(missed.every((m) => m.interval === 15 && m.amp === 8 && m.L <= 200), JSON.stringify(missed));
});

// ---------- wydajność i kopie ----------
test('wydajność: 3 × 30 000 punktów (limit modelu na odcinek) — 300 odczytów na trasie < 1 s', () => {
  const segments = [];
  let lon = 18;
  for (let k = 0; k < 3; k++) {
    const points = [];
    for (let i = 0; i < 30000; i++) { points.push({ lat: 59.3, lon: Math.round(lon * 1e6) / 1e6 }); lon += 0.0001; }
    segments.push({ from: points[0], to: points.at(-1), mode: 'drive', key: 'k' + k, status: 'routed', points, km: 170 });
  }
  const path = N.buildPath({ segments });
  const tr = N.createTracker(path);
  const t0 = performance.now();
  for (let i = 0; i < 300; i++) { const p = path.edges[45000 + i * 5].a; /* ok. 100 km/h */ tr.update({ ...p, accuracy: 10, timestamp: 1e6 + i * 1000 }, 1e6 + i * 1000); }
  const ms = performance.now() - t0;
  assert.ok(ms < 1000, ms.toFixed(0) + ' ms');
  assert.equal(tr.snapshot().status, 'onRoute');
});

test('kopie docs/ identyczne z katalogiem aplikacji', () => {
  for (const f of ['nav-core.js', 'nav-texts.js'])
    assert.equal(readFileSync(new URL('../docs/staging-account-edit-preview-20261204/' + f, import.meta.url), 'utf8'),
      readFileSync(new URL('../staging-account-edit-preview-20261204/' + f, import.meta.url), 'utf8'), f);
});
