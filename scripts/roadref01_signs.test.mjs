// ROADREF-01: numery dróg i zjazdów — odczyt z odpowiedzi Valhalli, zapis trasy, rozmieszczenie tabliczek. Bez sieci i przeglądarki.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/';
const S = require('../' + APP + 'road-signs.js'), R = require('../staging-trips/routing-core.js'), I = require('../staging-trips-integrated/integration-model.js'), M = require('../staging-trips/route-model.js'), T = require('../' + APP + 'route-integrity.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const real = JSON.parse(read('scripts/fixtures/roadref01_e4_147_259.json'));
const points = R.decodePolyline6(real.trip.legs[0].shape), signs = S.fromValhalla(real, points.length);
const EXPECTED = [{ t: 'road', refs: ['E4', 'E20'], from: 1, to: 13 }, { t: 'exit', refs: ['147'], from: 13, to: 29 }, { t: 'road', refs: ['259'], from: 41, to: 47 }, { t: 'road', refs: ['259'], from: 53, to: 82 }];
const answer = (maneuvers) => ({ trip: { legs: [{ maneuvers }] } });
const trip = (() => { let t = M.emptyTrip(); const a = points[0], b = points.at(-1); t = M.add(t, { ...a, name: 'A', kind: 'start', mode: 'none' }); return M.add(t, { ...b, name: 'B', kind: 'finish', mode: 'drive' }); })();
const seg = R.displaySegments(trip, {})[0];
const route = (extra) => ({ [seg.key]: { key: seg.key, mode: 'drive', status: 'routed', legalAccess: 'unverified', points, km: 2.63, ...extra } });

test('prawdziwa odpowiedź: E4 i E20 bez powtórzonego „E 04”, zjazd 147, droga 259; nazwy ulic pominięte', () => assert.deepEqual(signs, EXPECTED));
test('rozpoznawanie numerów', () => {
  for (const [a, b] of [['E 4', 'E4'], ['E 04', 'E4'], ['E4', 'E4'], ['E 20', 'E20'], ['226', '226'], ['75', '75'], ['E 4.19', null], ['Nygatan', null], ['', null], ['0', null], ['12345', null], ['AB 584', null], ['<b>4</b>', null], [null, null], [4, null]]) assert.equal(S.roadRef(a), b, String(a));
  for (const [a, b] of [['147', '147'], ['12A', '12A'], ['Fittja', null], ['', null], [undefined, null]]) assert.equal(S.exitRef(a), b, String(a));
});
test('łączenie kolejnych odcinków tej samej drogi; przerwa (rondo) i inny numer rozdzielają', () => {
  const m = (a, b, n) => ({ begin_shape_index: a, end_shape_index: b, street_names: n });
  assert.deepEqual(S.fromValhalla(answer([m(0, 3, ['226']), m(3, 6, ['Huddingevägen', '226']), m(6, 8), m(8, 9, ['226']), m(9, 12, ['226', '259'])]), 20),
    [{ t: 'road', refs: ['226'], from: 0, to: 6 }, { t: 'road', refs: ['226'], from: 8, to: 9 }, { t: 'road', refs: ['226', '259'], from: 9, to: 12 }]);
});
test('uszkodzone i nietypowe odpowiedzi: pusta lista, bez wyjątku', () => {
  for (const x of [null, {}, { trip: {} }, answer(null), answer([null, 5, {}]), answer([{ begin_shape_index: 0, end_shape_index: 99, street_names: ['226'] }]), answer([{ begin_shape_index: 5, end_shape_index: 5, street_names: ['226'] }]), answer([{ begin_shape_index: 0, end_shape_index: 2, street_names: 'E 4' }])]) assert.deepEqual(S.fromValhalla(x, 10), []);
});
test('zapis trasy: numery przetrwają pack/unpack bez zmian; ponowny zapis daje identyczną treść', () => {
  const a = I.pack(trip, route({ signs })), b = I.unpack(JSON.parse(JSON.stringify(a)));
  assert.deepEqual(a.routes[seg.key].signs, EXPECTED); assert.equal(JSON.stringify(b), JSON.stringify(a)); assert.equal(T.canonical(b), T.canonical(a)); assert.equal(a.version, 2);
});
test('stara trasa bez numerów: zapis bajt w bajt w dotychczasowym formacie', () => {
  const a = I.pack(trip, route({}));
  assert.deepEqual(Object.keys(a.routes[seg.key]), ['key', 'mode', 'status', 'legalAccess', 'points', 'km']);
});
test('błędne numery w zapisie nie odrzucają trasy: przebieg zostaje, numery znikają', () => {
  for (const bad of ['x', {}, [], [{ t: 'road', refs: ['<img>'], from: 0, to: 2 }], [{ t: 'road', refs: ['226'], from: 3, to: 3 }], [{ t: 'road', refs: ['226'], from: 0, to: points.length }], [{ t: 'inne', refs: ['226'], from: 0, to: 2 }], [null], Array(401).fill(EXPECTED[0])]) {
    const r = I.pack(trip, route({ signs: bad })).routes[seg.key]; assert.equal(r.points.length, points.length); assert.ok(!('signs' in r));
    const item = { id: 'a', name: 'n', data: { version: 2, trip, routes: route({ signs: bad }) } };
    assert.doesNotThrow(() => T.check(item, 'a', { I, R }));
  }
});
test('GPX bez zmian', () => assert.equal(I.gpx(trip, route({ signs })), I.gpx(trip, route({}))));

// ---------- rozmieszczenie ----------
const px = (z) => points.map((p) => { const n = 256 * 2 ** z, s = Math.sin(p.lat * Math.PI / 180); return { x: (p.lon + 180) / 360 * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n }; });
const overlap = (list) => list.some((a, i) => list.slice(i + 1).some((b) => Math.hypot(a.x - b.x, a.y - b.y) < (S.signSize(a.sign).w + S.signSize(b.sign).w) / 2));
test('układ z17: są E4+E20, 147 i 259; tabliczki leżą na linii i nie nachodzą na siebie przy żadnym obrocie', () => {
  const pts = px(17), out = S.layout([{ pts, signs }], []);
  assert.deepEqual([...new Set(out.map((o) => o.sign.refs.join('+')))].sort(), ['147', '259', 'E4+E20']);
  assert.equal(out.filter((o) => o.sign.t === 'exit').length, 1); assert.equal(overlap(out), false);
  for (const o of out) { let best = 1e9; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], l = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1, t = Math.max(0, Math.min(1, ((o.x - a.x) * (b.x - a.x) + (o.y - a.y) * (b.y - a.y)) / l)); best = Math.min(best, Math.hypot(a.x + (b.x - a.x) * t - o.x, a.y + (b.y - a.y) * t - o.y)); } assert.ok(best < 0.01); }
});
test('każdy zoom 10–19: bez nakładania, wynik powtarzalny', () => { for (let z = 10; z <= 19; z++) { const r = [{ pts: px(z), signs }], a = S.layout(r, []); assert.equal(overlap(a), false, 'z' + z); assert.deepEqual(S.layout(r, []), a); } });
test('tabliczka omija punkt trasy; ta sama droga tam i z powrotem bez podwójnych tabliczek', () => {
  const line = [{ x: 0, y: 0 }, { x: 600, y: 0 }], s = [{ t: 'road', refs: ['226'], from: 0, to: 1 }], pin = { x: 150, y: 0 };
  const out = S.layout([{ pts: line, signs: s }, { pts: [...line].reverse(), signs: s }], [pin]);
  assert.ok(out.length >= 2); assert.equal(overlap(out), false); for (const o of out) assert.ok(Math.hypot(o.x - pin.x, o.y - pin.y) >= 24 + S.signSize(o.sign).w / 2);
});
test('długa trasa 30 000 punktów przy z17: układ poniżej 1 s', () => {
  const pts = Array.from({ length: 30000 }, (_, i) => ({ x: i * 40, y: Math.sin(i / 50) * 2000 })), t = performance.now();
  const out = S.layout([{ pts, signs: [{ t: 'road', refs: ['E4'], from: 0, to: 29999 }] }], []); assert.ok(out.length > 1000); assert.ok(performance.now() - t < 1000);
});
test('integracja: moduł bez sieci, pamięci i HTML z danych; planer działa bez modułu; tylko samochód; kopie docs/ identyczne', () => {
  const code = read(APP + 'road-signs.js').replace(/\/\*[^]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  for (const x of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'geolocation', 'innerHTML', 'console.']) assert.ok(!code.includes(x), x);
  const p = read(APP + 'planner.html'), i = read(APP + 'index.html');
  assert.ok(p.includes('roadSigns=window.NordicRoadSigns?') && p.includes("if(s.mode==='drive'&&window.NordicRoadSigns)try{"));
  for (const h of [p, i]) assert.ok(h.includes('integration-model.js?v=20261227-roadref01"'));
  assert.ok(p.includes('./road-signs.js?v=20261227-roadref01"'));
  assert.equal(S.PANE_Z, '450');
  for (const f of [APP + 'planner.html', APP + 'index.html', APP + 'nav-ui.css', APP + 'road-signs.js', 'staging-trips-integrated/integration-model.js']) assert.equal(read(f), read('docs/' + f), f);
});
