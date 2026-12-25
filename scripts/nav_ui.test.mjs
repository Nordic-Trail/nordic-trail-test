// NAV-01 / E2.1: kontroler sesji nawigacji (nav-ui.js) i teksty panelu (nav-texts.js → panel()).
// Uruchomienie: node --test scripts/nav_ui.test.mjs
// Symulowane środowisko: GPS (watchPosition), zegar, timery, Wake Lock, widoczność strony, pagehide.
// Trasy budowane PRAWDZIWYM modelem planera (route-model → integration-model.pack → routing-core.displaySegments).
// Współrzędne testowe są fikcyjne (siatka metryczna wokół 59,3° N 18,0° E) — żadnych rzeczywistych pozycji użytkownika.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const M = require('../staging-trips/route-model.js');
const R = require('../staging-trips/routing-core.js');
const I = require('../staging-trips-integrated/integration-model.js');
const APP = '../staging-account-edit-preview-20261204/';
const N = require(APP + 'nav-core.js');
const T = require(APP + 'nav-texts.js');
const U = require(APP + 'nav-ui.js');
const UI_PATH = new URL(APP + 'nav-ui.js', import.meta.url);
const TEXTS_PATH = new URL(APP + 'nav-texts.js', import.meta.url);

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

// =====================================================================
// nav-core: pole lastFixTimestamp (E2.1, bez zmiany algorytmu)
// =====================================================================
test('nav-core: snapshot.lastFixTimestamp = czas pomiaru ostatniego ZAAKCEPTOWANEGO odczytu', () => {
  const t = straight(1000), tr = N.createTracker(N.buildPath({ segments: t.segments }));
  assert.equal(tr.snapshot().lastFixTimestamp, null);
  let s = tr.update({ ...ll(0, 0), accuracy: 8, timestamp: 1e6 }, 1e6 + 2000);
  assert.equal(s.lastFixTimestamp, 1e6, 'timestamp pomiaru, nie chwila odbioru');
  s = tr.update({ ...ll(10, 0), accuracy: 200, timestamp: 1e6 + 3000 }, 1e6 + 3000);
  assert.equal(s.lastRejected, 'accuracy'); assert.equal(s.lastFixTimestamp, 1e6, 'odrzucony odczyt nie zmienia pola');
  s = tr.update({ ...ll(10, 0), accuracy: 8, timestamp: 1e6 - 5000 }, 1e6 + 4000);
  assert.equal(s.lastRejected, 'outOfOrder'); assert.equal(s.lastFixTimestamp, 1e6);
  s = tr.update({ ...ll(20, 0), accuracy: 8, timestamp: 1e6 + 5000 }, 1e6 + 5000);
  assert.equal(s.lastFixTimestamp, 1e6 + 5000);
  assert.equal(tr.reset().lastFixTimestamp, null, 'reset() usuwa');
});

// =====================================================================
// nav-texts: panel() zgodny z zatwierdzoną wizualizacją
// =====================================================================
const base = { signal: 'ok', remainingMeters: 12400, remainingRouteMeters: 12400, remainingGapMeters: 0, directMeters: 9000,
  distanceComplete: true, remainingSeconds: 18 * 60, distanceFromRoute: null, lastFixTimestamp: 1e6 };
test('panel: siedem stanów jak w wizualizacji (A–G) + oczekiwanie, odmowa, brak urządzenia', () => {
  const p = (snap, ctx) => T.panel({ ...base, ...snap }, ctx);
  let v = p({ status: 'onRoute' });
  assert.deepEqual([v.distance, v.time, v.status, v.dot, v.end], ['12,4 km', '~18 min', 'Na trasie', true, 'Zakończ']);
  v = p({ status: 'offRoute', distanceFromRoute: 84 });
  assert.deepEqual([v.distance, v.time, v.status, v.dot], ['12,4 km', '~18 min', 'Poza trasą · 85 m', false]);
  v = p({ status: 'noSignal', signal: 'lost' }, { now: 1e6 + 40_400 });
  assert.deepEqual([v.distance, v.time, v.status], ['12,4 km', '', 'Brak sygnału GPS · 40 s'], 'C: prognoza czasu ukryta');
  v = p({ status: 'onRoute' }, { recenter: true });
  assert.equal(v.showRecenter, true); assert.equal(v.recenter, 'Wróć do pozycji'); assert.equal(v.status, 'Na trasie', 'D: panel bez zmian');
  v = p({ status: 'onRoute', distanceComplete: false, remainingRouteMeters: 12400, remainingGapMeters: 340, remainingMeters: 12740 });
  assert.deepEqual([v.distance, v.time, v.status, v.dot], ['12,4 km + luka 340 m', '', 'Na trasie · dystans niepełny', false], 'E');
  v = p({ status: 'gap', distanceComplete: false, remainingRouteMeters: 3000, remainingGapMeters: 340, remainingMeters: 3340 });
  assert.deepEqual([v.distance, v.status], ['3,0 km + luka 340 m', 'Luka na trasie · dystans niepełny']);
  v = p({ status: 'sketch', remainingMeters: 1800, remainingRouteMeters: 1800 });
  assert.deepEqual([v.distance, v.time, v.status], ['1,8 km', '', 'Szkic ręczny · orientacyjnie'], 'F');
  v = p({ status: 'arrived', remainingMeters: 0 });
  assert.deepEqual([v.distance, v.time, v.status, v.showRecenter], ['Dotarłeś do celu', '', 'Nawigacja zakończona', false], 'G');
  v = p({ status: 'noSignal', signal: 'waiting', lastFixTimestamp: null });
  assert.deepEqual([v.state, v.status, v.time], ['waiting', 'Czekam na pierwszą pozycję', '']);
  v = p({ status: 'noSignal', signal: 'waiting', lastFixTimestamp: null }, { phase: 'denied' });
  assert.deepEqual([v.state, v.status, v.distance], ['denied', 'Brak dostępu do lokalizacji', '12,4 km']);
  v = p({ status: 'noSignal', signal: 'waiting', lastFixTimestamp: null }, { phase: 'unavailable' });
  assert.equal(v.status, 'Lokalizacja niedostępna');
});
test('panel: luka liczona raz (trasa + luka, nie remainingMeters + luka); luka na samym końcu', () => {
  const v = T.panel({ ...base, status: 'onRoute', distanceComplete: false, remainingRouteMeters: 2, remainingGapMeters: 340, remainingMeters: 342 });
  assert.equal(v.distance, 'luka 340 m');
  const w = T.panel({ ...base, status: 'onRoute', distanceComplete: false, remainingRouteMeters: 1000, remainingGapMeters: 500, remainingMeters: 1500 });
  assert.equal(w.distance, '1,0 km + luka 500 m');
});
test('panel: linia prosta tylko poza trasą, gdy przeważa nad dystansem wzdłuż trasy', () => {
  let v = T.panel({ ...base, status: 'offRoute', distanceFromRoute: 900, remainingRouteMeters: 200, remainingMeters: 1100, directMeters: 1100 });
  assert.deepEqual([v.distance, v.time], ['1,1 km', 'w linii prostej']);
  v = T.panel({ ...base, status: 'onRoute', remainingRouteMeters: 200, remainingMeters: 1100, directMeters: 1100 });
  assert.notEqual(v.time, 'w linii prostej', 'na trasie nigdy');
});
test('panel: formaty — ~czas, wiek pomiaru, dystans 10–100 km z miejscem po przecinku; describe() E1.3 bez zmian', () => {
  assert.equal(T.formatApprox(18 * 60), '~18 min'); assert.equal(T.formatApprox(65 * 60), '~1 h 05 min'); assert.equal(T.formatApprox(20), '< 1 min'); assert.equal(T.formatApprox(NaN), '—');
  assert.equal(T.formatAge(40_900), '40 s'); assert.equal(T.formatAge(125_000), '2 min'); assert.equal(T.formatAge(-1), '');
  assert.equal(T.formatPanelDistance(12_400), '12,4 km'); assert.equal(T.formatPanelDistance(99_000), '99,0 km'); assert.equal(T.formatPanelDistance(150_400), '150 km');
  assert.equal(T.formatPanelDistance(3), '< 5 m'); assert.equal(T.formatPanelDistance(950), '950 m');
  assert.equal(T.describe({ status: 'offRoute', signal: 'ok', remainingMeters: 1500, distanceComplete: true, remainingSeconds: 1800, progress: 0.5, distanceFromRoute: 64 }).time, 'ok. 30 min', 'kontrakt E1.3');
});
test('teksty: bez „śledzenie” i bez sugestii wyłączenia lokalizacji telefonu; informacja o kaflach OSM', () => {
  const all = JSON.stringify([T.PANEL, T.PRIVACY, T.STATES, T.LABELS]).toLowerCase();
  assert.doesNotMatch(all, /śledz|tracking|monitoruj|namierz/);
  assert.doesNotMatch(all, /wyłącz.{0,20}lokalizacj|lokalizacja wyłączona/);
  assert.equal(T.PRIVACY.tiles, 'Pobieranie map ujawnia dostawcy adres IP i wyświetlany obszar. Aplikacja nie zapisuje historii ruchu GPS.', 'NAV-01 P1: tekst zatwierdzony 19.12');
});

// =====================================================================
// nav-ui: sesja
// =====================================================================
test('start: świadomy wybór → jeden obserwator, tick, Wake Lock, panel „czekam”; opcje wysokiej dokładności', async () => {
  const s = sim(), { c, view } = controller(s);
  assert.equal(s.watchers(), 0, 'przed startem brak GPS');
  assert.deepEqual(c.start(straight(1000), { id: 'r1' }), { ok: true, phase: 'active' });
  await flush();
  assert.equal(s.watchers(), 1); assert.equal(s.timers(), 1); assert.equal(c.info().wake, 'held');
  assert.deepEqual(s.options(), { enableHighAccuracy: true, maximumAge: 0 });
  assert.equal(view().state, 'waiting'); assert.equal(view().distance, '1,0 km');
});
test('jedna sesja: drugi start odrzucony („busy”), bez drugiego obserwatora', () => {
  const s = sim(), { c } = controller(s);
  c.start(straight(1000));
  assert.deepEqual(c.start(straight(500)), { ok: false, reason: 'busy' });
  assert.equal(s.watchers(), 1); assert.equal(s.timers(), 1);
});
test('E2.2.1: trasa bez wyznaczonego odcinka (same szkice/luki) — brak startu i brak obserwatora GPS', () => {
  const s = sim(), { c, log } = controller(s);
  const draft = makeTrip([0, 0], [{ to: [800, 0], mode: 'drive', route: null }, { to: [800, 300], mode: 'walk', route: null }]);
  assert.ok(draft.segments.every((x) => x.status === 'draft'));
  assert.deepEqual(c.start(draft), { ok: false, reason: 'noRoutedSegment' });
  assert.equal(c.isActive(), false); assert.equal(s.watchers(), 0); assert.equal(s.timers(), 0); assert.equal(s.wakeLog.requests, 0);
  assert.deepEqual(log.views, []);
});
test('E2.2.1: trasa częściowo wyznaczona (odcinek routed + luka) nadal startuje', () => {
  const s = sim(), { c } = controller(s);
  const t = makeTrip([0, 0], [{ to: [800, 0], mode: 'drive', route: [[0, 0], [800, 0]] }, { to: [800, 300], mode: 'walk', route: null }]);
  assert.deepEqual(c.start(t), { ok: true, phase: 'active' });
  assert.equal(s.watchers(), 1);
});
test('nieprawidłowa trasa: brak sesji i brak GPS', () => {
  const s = sim(), { c } = controller(s);
  assert.deepEqual(c.start({ segments: [] }), { ok: false, reason: 'invalidRoute' });
  assert.equal(c.isActive(), false); assert.equal(s.watchers(), 0);
});
test('przejazd: na trasie, kropka, ~czas; znacznik pozycji tylko z zaakceptowanych odczytów', () => {
  const s = sim(), { c, log, view } = controller(s), pts = densify([[0, 0], [2000, 0]], 5);
  c.start(straight(2000));
  travel(s, pts, { to: 1000 });
  assert.equal(view().state, 'onRoute'); assert.equal(view().dot, true); assert.match(view().time, /^~/);
  assert.equal(view().distance, '1,0 km');
  const n = log.positions.length;
  s.emit(along(pts, 1010), { accuracy: 500 }); // odrzucony (dokładność)
  assert.equal(log.positions.length, n, 'odrzucony odczyt nie przesuwa znacznika');
  assert.equal(log.positions.at(-1).follow, true);
});
test('render tylko przy zmianie tekstu (bez zbędnego odświeżania)', () => {
  const s = sim(), { c, log } = controller(s);
  c.start(straight(1000));
  const n = log.views.length;
  s.advance(5000); // oczekiwanie: tekst się nie zmienia
  assert.equal(log.views.length, n);
});

// ---------- zakończenia ----------
for (const [name, trigger, reason] of [
  ['przycisk Zakończ', (c) => c.stop('user'), 'user'],
  ['zamknięcie planera', (c) => c.stop('plannerClosed'), 'plannerClosed'],
  ['zmiana konta', (c) => c.stop('accountChanged'), 'accountChanged'],
  ['wylogowanie', (c) => c.stop('signedOut'), 'signedOut'],
  ['pagehide', (c, s) => s.pagehide(), 'pagehide']
]) {
  test('zakończenie (' + name + '): clearWatch, timer, Wake Lock, dispose, warstwa pozycji, spóźnione zdarzenia ignorowane', async () => {
    const s = sim(), { c, log } = controller(s), pts = densify([[0, 0], [1000, 0]], 5);
    c.start(straight(1000), { id: 'trasa-1' });
    await flush();
    travel(s, pts, { to: 300 });
    trigger(c, s);
    assertReleased(s, c);
    assert.equal(c.isActive(), false); assert.equal(s.listeners(), 0, 'nasłuch widoczności i pagehide usunięty');
    assert.deepEqual(log.ended, [{ r: reason, ref: { id: 'trasa-1' } }], 'ref do powrotu do podglądu');
    assert.equal(log.positions.at(-1), null, 'warstwa lokalizacji usunięta');
    const views = log.views.length, positions = log.positions.length;
    s.emitLate(along(pts, 310)); s.errorLate(1); s.advance(10_000);
    assert.equal(log.views.length, views); assert.equal(log.positions.length, positions);
    assert.ok(c.stats().ignoredLate >= 2);
    assert.equal(c.stop('user'), false, 'drugie zakończenie bez skutków');
  });
}
test('cel: automatyczne wyłączenie GPS, panel G zostaje do „Zakończ”, potem powrót (ended)', async () => {
  const s = sim(), { c, log, view } = controller(s), pts = densify([[0, 0], [800, 0]], 5);
  c.start(straight(800), 'ref');
  await flush();
  travel(s, pts, { v: 5 });
  assert.equal(view().state, 'arrived'); assert.equal(view().status, 'Nawigacja zakończona');
  assertReleased(s, c);
  assert.equal(c.isActive(), true, 'panel nadal widoczny'); assert.equal(c.info().phase, 'arrived');
  assert.equal(log.positions.at(-1), null);
  s.advance(60_000); assert.equal(view().state, 'arrived', 'bez „Brak sygnału” po celu');
  c.userMovedMap(); assert.equal(view().showRecenter, false);
  c.stop('user');
  assert.deepEqual(log.ended, [{ r: 'user', ref: 'ref' }]);
});
test('ponowne otwarcie: nowa sesja po zakończeniu działa od zera; zdarzenia poprzedniej ignorowane', () => {
  const s = sim(), { c, log, view } = controller(s), pts = densify([[0, 0], [1000, 0]], 5);
  c.start(straight(1000)); travel(s, pts, { to: 500 }); c.stop('plannerClosed');
  assert.deepEqual(c.start(straight(1000)), { ok: true, phase: 'active' });
  assert.equal(view().state, 'waiting'); assert.equal(s.watchers(), 1);
  s.emitLate(along(pts, 600)); assert.equal(view().state, 'waiting', 'stary obserwator nie zasila nowej sesji');
  s.advance(1000); s.emit(along(pts, 0));
  assert.equal(view().state, 'onRoute'); assert.equal(view().distance, '1,0 km');
  assert.equal(c.stats().sessions, 2);
});

// ---------- uprawnienia i urządzenie ----------
test('odmowa uprawnień: stan „Brak dostępu do lokalizacji”, bez ponawiania, zasoby zwolnione', async () => {
  const s = sim(), { c, view } = controller(s);
  c.start(straight(1000)); await flush();
  s.error(1);
  assert.equal(view().state, 'denied'); assert.equal(view().status, 'Brak dostępu do lokalizacji');
  assertReleased(s, c);
  s.setVisible(false); s.setVisible(true); s.advance(30_000);
  assert.equal(s.watchers(), 0, 'bez ponownej prośby o dostęp');
  assert.equal(view().state, 'denied');
});
test('brak GPS w przeglądarce / kontekst niezabezpieczony: „Lokalizacja niedostępna”, bez obserwatora', () => {
  for (const opt of [{ geo: false }, { secure: false }]) {
    const s = sim(opt), { c, view } = controller(s);
    assert.deepEqual(c.start(straight(1000)), { ok: true, phase: 'unavailable' });
    assert.equal(view().status, 'Lokalizacja niedostępna'); assert.equal(s.watchers(), 0); assert.equal(s.timers(), 0);
  }
});
test('POSITION_UNAVAILABLE przed pierwszym pomiarem: komunikat, obserwator działa; pierwszy pomiar przywraca nawigację', () => {
  const s = sim(), { c, view } = controller(s);
  c.start(straight(1000));
  s.error(2); assert.equal(view().status, 'Lokalizacja niedostępna'); assert.equal(s.watchers(), 1);
  s.error(3); assert.equal(s.watchers(), 1, 'TIMEOUT nie przerywa');
  s.advance(1000); s.emit(ll(0, 0));
  assert.equal(view().state, 'onRoute');
});

// ---------- sygnał GPS ----------
// NAV-02A.2 D-1 (zmiana zamierzona): przerwa krótsza niż 30 s nie jest utratą sygnału, ale po przekroczeniu limitu aktualności
// (jazda 5 s, marsz 15 s) panel pokazuje „Pozycja sprzed X s” zamiast statusu trasy.
test('przerwa GPS 15 s: „Pozycja sprzed 15 s” (bez utraty sygnału); 45 s: „Brak sygnału GPS · N s” bez prognozy czasu; powrót sygnału', () => {
  const s = sim(), { c, view, log } = controller(s), pts = densify([[0, 0], [3000, 0]], 5);
  c.start(straight(3000));
  travel(s, pts, { to: 200 });
  s.advance(15_000); assert.equal(view().state, 'aged', '15 s < 30 s: pozycja nieaktualna, nie utrata'); assert.match(view().status, /^Pozycja sprzed 1[56] s$/); assert.equal(view().time, '');
  travel(s, pts, { from: 350, to: 500, v: 10 });
  s.advance(45_000);
  assert.equal(view().state, 'noSignal'); assert.equal(view().status, 'Brak sygnału GPS · 45 s'); assert.equal(view().time, '');
  const counters = log.views.filter((v) => v.state === 'noSignal').map((v) => v.status);
  assert.ok(counters.includes('Brak sygnału GPS · 31 s'), 'licznik od 30 s, co sekundę');
  travel(s, pts, { from: 950, to: 1000 });
  assert.equal(view().state, 'onRoute');
});
test('odczyt sprzed 29 s + 15 s oczekiwania: przyjęty, potem „Brak sygnału GPS · 44 s” (czas pomiaru, nie odbioru)', () => {
  const s = sim(), { c, view } = controller(s);
  c.start(straight(1000));
  s.emit(ll(0, 0), { age: 29_000 });
  // NAV-02A.2 D-1: odczyt przyjęty przez silnik (poza promieniem celu), wyświetlany jako nieaktualny.
  assert.equal(view().state, 'aged'); assert.equal(view().status, 'Pozycja sprzed 29 s'); assert.equal(c.info().position, 'aged');
  s.advance(15_000);
  assert.equal(view().state, 'noSignal'); assert.equal(view().status, 'Brak sygnału GPS · 44 s');
});
test('odczyt starszy niż 30 s: odrzucony (pozostaje „czekam”)', () => {
  const s = sim(), { c, view } = controller(s);
  c.start(straight(1000)); s.emit(ll(0, 0), { age: 31_000 });
  assert.equal(view().state, 'waiting');
});
test('tunel: brak odczytów 60 s, potem wyjazd dalej na trasie — bez fałszywego zejścia', () => {
  const s = sim(), { c, log, view } = controller(s), pts = densify([[0, 0], [4000, 0]], 5);
  c.start(straight(4000));
  travel(s, pts, { to: 1000, v: 15 });
  s.advance(60_000);
  assert.equal(view().state, 'noSignal');
  travel(s, pts, { from: 1900, to: 2200, v: 15 });
  assert.equal(view().state, 'onRoute');
  assert.ok(!log.views.some((v) => v.state === 'offRoute'));
});
// ---------- E2.1.1: znaczniki czasu odbiegające od zegara (regresja audytu) ----------
const H = 3_600_000;
test('E2.1.1 audyt: dwa identyczne odczyty z mety sprzed 25 h (odstęp 1 s) — bez onRoute → arrived', () => {
  const s = sim(), { c, view, log } = controller(s), pts = densify([[0, 0], [1000, 0]], 5);
  c.start(straight(1000));
  travel(s, pts, { to: 900 });
  assert.equal(view().state, 'onRoute');
  const ts = s.now - 25 * H, n = log.positions.length;
  s.advance(1000); s.emit(ll(1000, 0), { timestamp: ts });
  s.advance(1000); s.emit(ll(1000, 0), { timestamp: ts });
  assert.notEqual(view().state, 'arrived'); assert.ok(!log.views.some((v) => v.state === 'arrived'));
  assert.equal(log.positions.length, n, 'odrzucony odczyt nie przesuwa znacznika');
  assert.equal(c.stats().epochCorrected, 0); assert.equal(c.info().watching, true);
});
test('E2.1.1: pomiar 25 h w przyszłości (także powtórzony na mecie) — odrzucony, bez celu', () => {
  const s = sim(), { c, view, log } = controller(s), pts = densify([[0, 0], [1000, 0]], 5);
  c.start(straight(1000));
  s.emit(ll(0, 0), { timestamp: s.now + 25 * H });
  assert.equal(view().state, 'waiting', 'pierwszy odczyt z przyszłości nie startuje nawigacji');
  travel(s, pts, { to: 900 });
  const ts = s.now + 25 * H;
  for (let i = 0; i < 3; i++) { s.advance(1000); s.emit(ll(1000, 0), { timestamp: ts }); }
  assert.ok(!log.views.some((v) => v.state === 'arrived'));
});
test('E2.1.1: wielokrotne przekazanie tego samego starego pomiaru na mecie (stary i świeży znacznik) — bez celu', () => {
  for (const age of [25 * H, 31_000, 10 * 60_000]) {
    const s = sim(), { c, log } = controller(s), pts = densify([[0, 0], [1000, 0]], 5);
    c.start(straight(1000));
    travel(s, pts, { to: 900 });
    const ts = s.now - age;
    for (let i = 0; i < 10; i++) { s.advance(1000); s.emit(ll(1000, 0), { timestamp: ts }); }
    assert.ok(!log.views.some((v) => v.state === 'arrived'), 'wiek ' + age);
  }
  // ten sam (świeży) pomiar przekazany ponownie: kolejność E1.3 odrzuca duplikat
  const s = sim(), { c } = controller(s), pts = densify([[0, 0], [1000, 0]], 5);
  c.start(straight(1000)); travel(s, pts, { to: 900 });
  const reads = c.stats().readings;
  s.advance(1000); const ts = s.now; s.emit(ll(910, 0), { timestamp: ts }); s.advance(1000); s.emit(ll(1000, 0), { timestamp: ts });
  assert.equal(c.stats().readings, reads + 2); assert.notEqual(c.info().phase, 'arrived', 'duplikat znacznika czasu odrzucony (outOfOrder)');
});
test('E2.1.1: granica 24 h — 24 h − 1 s, 24 h, 24 h + 1 s w obie strony: zawsze odrzucone (brak specjalnego progu)', () => {
  for (const d of [24 * H - 1000, 24 * H, 24 * H + 1000]) for (const sign of [-1, 1]) {
    const s = sim(), { c, view } = controller(s);
    c.start(straight(1000));
    s.emit(ll(0, 0), { timestamp: s.now + sign * d });
    assert.equal(view().state, 'waiting', (sign < 0 ? '-' : '+') + d);
    assert.equal(c.stats().epochCorrected, 0);
  }
});
test('E2.1.1: odzyskanie sygnału po świeżym pomiarze (po serii starych i przyszłych odczytów)', () => {
  const s = sim(), { c, view } = controller(s), pts = densify([[0, 0], [2000, 0]], 5);
  c.start(straight(2000));
  travel(s, pts, { to: 300 });
  for (let i = 0; i < 40; i++) { s.advance(1000); s.emit(along(pts, 310), { timestamp: s.now - (i % 2 ? 25 * H : -25 * H) }); }
  assert.equal(view().state, 'noSignal'); assert.match(view().status, /^Brak sygnału GPS · \d+ s$/);
  s.advance(1000); s.emit(along(pts, 320));
  assert.equal(view().state, 'onRoute');
});
test('E2.1.1: przesunięcie epoki WebKit (2001) rozpoznane wyłącznie dokładnie; rzeczywisty wiek pomiaru zachowany', () => {
  const E = U.WEBKIT_2001_EPOCH_MS;
  assert.equal(E, Date.UTC(2001, 0, 1));
  const s = sim(), { c, view, log } = controller(s);
  c.start(straight(1000));
  s.emit(ll(0, 0), { timestamp: s.now - 5000 - E }); // pomiar sprzed 5 s, zła epoka
  assert.equal(view().state, 'onRoute'); assert.equal(c.stats().epochCorrected, 1);
  s.advance(26_000); // rzeczywisty wiek = 31 s → brak sygnału (nie 26 s)
  assert.equal(view().status, 'Brak sygnału GPS · 31 s');
  // zła epoka + pomiar za stary (40 s) → odrzucony
  const s2 = sim(), k = controller(s2);
  k.c.start(straight(1000)); s2.emit(ll(0, 0), { timestamp: s2.now - 40_000 - E });
  assert.equal(k.view().state, 'waiting'); assert.equal(k.c.stats().epochCorrected, 0);
  // przesunięcie inne niż dokładne (±1 h) → odrzucony
  for (const off of [E + H, E - H]) {
    const s3 = sim(), m = controller(s3);
    m.c.start(straight(1000)); s3.emit(ll(0, 0), { timestamp: s3.now - off });
    assert.equal(m.view().state, 'waiting'); assert.equal(m.c.stats().epochCorrected, 0);
  }
  assert.ok(log.positions.length >= 1);
});
test('E2.1.1: correctEpoch() — poprawny znacznik bez zmian; NaN bez korekty', () => {
  const cfg = N.NAV_CONFIG, now = 1_700_000_000_000;
  assert.deepEqual(U.correctEpoch(now - 1000, now, cfg), { ts: now - 1000, corrected: false });
  assert.deepEqual(U.correctEpoch(now - 3000 - U.WEBKIT_2001_EPOCH_MS, now, cfg), { ts: now - 3000, corrected: true });
  assert.equal(U.correctEpoch(NaN, now, cfg).corrected, false);
  assert.equal(U.correctEpoch(now - 25 * H, now, cfg).ts, now - 25 * H, 'bez zastępowania czasem odbioru');
});

// ---------- trasa ----------
test('postój na parkingu (10 min z szumem): bez celu i bez zejścia', () => {
  const s = sim(), { c, view, log } = controller(s);
  const t = makeTrip([0, 0], [{ to: [1000, 0], mode: 'drive', route: [[0, 0], [1000, 0]] }, { to: [1500, 0], mode: 'walk', route: [[1000, 0], [1500, 0]] }]);
  c.start(t); const pts = densify([[0, 0], [1500, 0]], 5);
  travel(s, pts, { to: 990 });
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 16;
  for (let i = 0; i < 600; i++) { s.advance(1000); const p = along(pts, 995); s.emit({ lat: p.lat + rnd() / MLAT, lon: p.lon + rnd() / MLON }); }
  assert.notEqual(view().state, 'arrived'); assert.ok(!log.views.some((v) => v.state === 'offRoute' || v.state === 'arrived'));
});
test('zmiana trybu samochód → pieszo: ciągłość, czas orientacyjny, cel na końcu', () => {
  const s = sim(), { c, view, log } = controller(s);
  const t = makeTrip([0, 0], [{ to: [1000, 0], mode: 'drive', route: [[0, 0], [1000, 0]] }, { to: [1000, 400], mode: 'walk', route: [[1000, 0], [1000, 400]] }]);
  c.start(t);
  travel(s, densify([[0, 0], [1000, 0]], 5), { v: 10 });
  travel(s, densify([[1000, 0], [1000, 400]], 5), { v: 1.4, from: 2 });
  assert.equal(view().state, 'arrived');
  assert.ok(!log.views.some((v) => v.state === 'offRoute'));
});
test('zejście z trasy i powrót: „Poza trasą · N m” po potwierdzeniu, potem „Na trasie”', () => {
  const s = sim(), { c, view, log } = controller(s), pts = densify([[0, 0], [2000, 0]], 5);
  c.start(straight(2000));
  travel(s, pts, { to: 500 });
  for (let i = 0; i < 6; i++) { s.advance(1000); s.emit(ll(510 + i * 2, 90 + i * 10)); }
  assert.equal(view().state, 'offRoute'); assert.match(view().status, /^Poza trasą · \d+ m$/);
  for (let i = 0; i < 6; i++) { s.advance(1000); s.emit(ll(540 + i * 10, 0)); }
  assert.equal(view().state, 'onRoute');
  assert.ok(!log.views.some((v) => v.state === 'arrived'));
});
test('szkic ręczny: „Szkic ręczny · orientacyjnie”, bez czasu', () => {
  const s = sim(), { c, view, log } = controller(s);
  const t = makeTrip([0, 0], [{ to: [1000, 200], mode: 'walk', route: [[200, 0], [800, 0]] }]);
  const key = t.segments[0].key;
  c.start({ segments: t.segments, manualGaps: [{ segmentKey: key, side: 'start', via: [ll(100, 60)] }, { segmentKey: key, side: 'end', via: [ll(900, 40), ll(950, 150)] }] });
  travel(s, densify([[0, 0], [100, 60], [200, 0], [800, 0], [900, 40], [950, 150], [1000, 200]], 5), { v: 1.4 });
  const sk = log.views.find((v) => v.state === 'sketch');
  assert.ok(sk); assert.equal(sk.status, 'Szkic ręczny · orientacyjnie'); assert.equal(sk.time, '');
  assert.equal(view().state, 'arrived');
});
test('luka: „+ luka N m”, „dystans niepełny”, bez fikcyjnej drogi i bez czasu', () => {
  const s = sim(), { c, log, view } = controller(s);
  const t = makeTrip([0, 0], [{ to: [1000, 0], mode: 'walk', route: [[0, 0], [600, 0]] }]);
  c.start(t);
  travel(s, densify([[0, 0], [1000, 0]], 5), { v: 1.4 });
  const first = log.views.find((v) => v.state === 'onRoute');
  assert.match(first.distance, /\+ luka \d+ m$/); assert.equal(first.status, 'Na trasie · dystans niepełny'); assert.equal(first.time, '');
  assert.ok(log.views.some((v) => v.status === 'Luka na trasie · dystans niepełny'));
  assert.equal(view().state, 'arrived');
});
test('pętla i ósemka: bez celu przed przejściem, cel na końcu', () => {
  const loops = {
    pętla: [[0, 0], [400, 0], [400, 400], [0, 400], [0, 20]],
    ósemka: [[0, 0], [300, 300], [600, 0], [300, -300], [0, 0], [-300, 300], [-600, 0], [-300, -300], [-20, -20]]
  };
  for (const [name, route] of Object.entries(loops)) {
    const s = sim(), { c, log, view } = controller(s);
    c.start(makeTrip(route[0], [{ to: route.at(-1), mode: 'walk', route }]));
    const pts = densify(route, 5), L = lengthOf(pts);
    travel(s, pts, { v: 1.4, to: L * 0.9 });
    assert.ok(!log.views.some((v) => v.state === 'arrived'), name + ': cel przed przejściem');
    travel(s, pts, { v: 1.4, from: L * 0.9 + 1.4 });
    assert.equal(view().state, 'arrived', name);
  }
});
test('start i meta w tym samym miejscu: brak celu na starcie (szum przy starcie)', () => {
  const s = sim(), { c, log } = controller(s);
  const route = [[0, 0], [300, 0], [300, 300], [0, 300], [0, 5]];
  c.start(makeTrip([0, 0], [{ to: [0, 5], mode: 'walk', route }]));
  for (let i = 0; i < 120; i++) { s.advance(1000); s.emit(ll((i % 3) * 3, (i % 5) * 2)); }
  assert.ok(!log.views.some((v) => v.state === 'arrived'));
});

// ---------- mapa przesunięta ----------
test('mapa przesunięta: centrowanie wstrzymane, nawigacja działa; „Wróć do pozycji” przywraca', () => {
  const s = sim(), { c, view, log } = controller(s), pts = densify([[0, 0], [2000, 0]], 5);
  c.start(straight(2000));
  travel(s, pts, { to: 200 });
  c.userMovedMap();
  assert.equal(view().showRecenter, true); assert.equal(c.following(), false);
  travel(s, pts, { from: 210, to: 400 });
  assert.equal(log.positions.at(-1).follow, false, 'znacznik aktualny, bez centrowania');
  assert.equal(view().state, 'onRoute'); assert.equal(view().showRecenter, true);
  c.recenter();
  assert.equal(view().showRecenter, false); assert.equal(c.following(), true);
});

// ---------- Wake Lock ----------
test('Wake Lock: brak wsparcia nie blokuje nawigacji', () => {
  const s = sim({ wake: 'none' }), { c, view } = controller(s);
  c.start(straight(1000)); assert.equal(c.info().wake, 'unsupported');
  s.advance(1000); s.emit(ll(0, 0)); assert.equal(view().state, 'onRoute');
});
test('Wake Lock: odmowa → nawigacja działa; ponowna próba po powrocie do aplikacji', async () => {
  const s = sim({ wake: 'deny' }), { c, view } = controller(s);
  c.start(straight(1000)); await flush();
  assert.equal(c.info().wake, 'denied'); assert.equal(s.wakeLog.requests, 1);
  s.setVisible(false); s.setVisible(true); await flush();
  assert.equal(s.wakeLog.requests, 2, 'ponowna próba po powrocie');
  s.advance(1000); s.emit(ll(0, 0)); assert.equal(view().state, 'onRoute');
});
test('Wake Lock: automatyczne zwolnienie przez system (ukrycie strony) → ponowne uzyskanie po powrocie', async () => {
  const s = sim(), { c } = controller(s);
  c.start(straight(1000)); await flush();
  assert.equal(c.info().wake, 'held');
  s.setVisible(false); s.wakeLog.sentinels[0].systemRelease();
  assert.equal(c.info().wake, 'released');
  s.setVisible(true); await flush();
  assert.equal(c.info().wake, 'held'); assert.equal(s.wakeLog.requests, 2);
});
test('Wake Lock: odpowiedź po zakończeniu sesji jest natychmiast zwalniana', async () => {
  const s = sim({ wake: 'manual' }), { c } = controller(s);
  c.start(straight(1000)); c.stop('user');
  const sent = s.makeSentinel(); s.wakeLog.pending[0].res(sent); await flush();
  assert.equal(sent.released, true);
});
test('powrót z tła: natychmiastowa kontrola aktualności (bez czekania na tick)', () => {
  const s = sim(), { c, view } = controller(s);
  c.start(straight(1000)); s.advance(1000); s.emit(ll(0, 0));
  s.setVisible(false);
  // symulacja wstrzymanych timerów w tle: czas mija bez ticków
  const t = s.now; s.env.now = () => t + 120_000;
  s.setVisible(true);
  assert.equal(view().state, 'noSignal'); assert.equal(view().status, 'Brak sygnału GPS · 2 min');
});

// ---------- zoom i kafle ----------
test('NAV-02C zoom nawigacji: start 17, maks. 19 (konfigurowalny); szerokość kafla zależna od szerokości geograficznej', () => {
  for (const z of [14, 17, 18, 19]) assert.equal(U.followZoom(z), z, 'wybrany zoom zachowany');
  assert.equal(U.followZoom(20), 19); assert.equal(U.followZoom(undefined), 17);
  assert.equal(U.followZoom(18, { ...U.UI_CONFIG, followMaxZoom: 15 }), 15);
  assert.ok(Math.abs(U.tileWidthMeters(0, 16) - 611.5) < 1);
  assert.ok(Math.abs(U.tileWidthMeters(59.3, 16) - 312.5) < 1.5);
  assert.ok(Math.abs(U.tileWidthMeters(67.9, 16) - 230) < 2);
  assert.ok(U.tileWidthMeters(67.9, 16) < U.tileWidthMeters(55.6, 16), 'na północy kafel węższy (dokładniej wskazuje obszar)');
});

// =====================================================================
// prywatność
// =====================================================================
test('prywatność (kod): nav-ui i nav-texts bez pamięci przeglądarki, sieci, logów, Supabase i diagnostyki', () => {
  for (const url of [UI_PATH, TEXTS_PATH]) {
    const code = readFileSync(url, 'utf8').replace(/\/\*[^]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    for (const banned of ['localStorage', 'sessionStorage', 'indexedDB', 'WORKING_KEY', 'cookie', 'fetch(', 'XMLHttpRequest', 'WebSocket',
      'sendBeacon', 'EventSource', 'console.', 'supabase', 'postMessage', 'importScripts', 'import(', 'eval(', 'Function(', 'ntdiag', 'history.'])
      assert.ok(!code.includes(banned), url.pathname.split('/').pop() + ' zawiera ' + banned);
  }
  const ui = readFileSync(UI_PATH, 'utf8');
  assert.doesNotMatch(ui, /(window|document|self|top|parent)\.location|location\.(href|replace|assign|search|hash)/, 'bez adresów URL');
  assert.equal((ui.match(/watchPosition\(/g) || []).length, 1, 'jedno miejsce uruchamiania obserwatora');
  assert.ok(!ui.includes('getCurrentPosition'));
});
test('prywatność (wykonanie): pełna sesja w piaskownicy — zero dostępu do pamięci przeglądarki, sieci i konsoli', () => {
  const touched = [];
  const trap = (name) => new Proxy({}, { get(_, k) { touched.push(name + '.' + String(k)); return () => {}; } });
  const sandbox = { localStorage: trap('localStorage'), sessionStorage: trap('sessionStorage'), console: trap('console'), indexedDB: trap('indexedDB'),
    fetch: () => touched.push('fetch'), XMLHttpRequest: function () { touched.push('XHR'); }, Date, Math, Object, Array, Number, String, Set, Map, Error, JSON, Promise, Infinity, NaN };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const f of ['nav-core.js', 'nav-texts.js', 'nav-ui.js']) vm.runInContext(readFileSync(new URL(APP + f, import.meta.url), 'utf8'), sandbox);
  const s = sim();
  const c = sandbox.NordicNavUI.createController({ core: sandbox.NordicNavCore, texts: sandbox.NordicNavTexts, env: s.env, hooks: {} });
  c.start(straight(1000)); travel(s, densify([[0, 0], [1000, 0]], 5), { v: 5 }); c.stop('user');
  assert.deepEqual(touched, []);
});
test('prywatność (pamięć): po zakończeniu brak współrzędnych w stanie kontrolera; widok bez współrzędnych', () => {
  const s = sim(), { c, log } = controller(s), pts = densify([[0, 0], [1000, 0]], 5);
  c.start(straight(1000)); travel(s, pts, { to: 400 });
  const coordRe = /59\.\d{3,}|18\.\d{3,}/;
  for (const v of log.views) assert.doesNotMatch(JSON.stringify(v), coordRe, 'widok panelu bez współrzędnych');
  assert.doesNotMatch(JSON.stringify(c.info()) + JSON.stringify(c.stats()), coordRe);
  c.stop('user');
  assert.doesNotMatch(JSON.stringify(c.info()) + JSON.stringify(c.stats()), coordRe);
});
test('kopie docs/ identyczne z katalogiem aplikacji (nav-core, nav-texts, nav-ui)', () => {
  for (const f of ['nav-core.js', 'nav-texts.js', 'nav-ui.js'])
    assert.equal(readFileSync(new URL('../docs/staging-account-edit-preview-20261204/' + f, import.meta.url), 'utf8'),
      readFileSync(new URL(APP + f, import.meta.url), 'utf8'), f);
});
