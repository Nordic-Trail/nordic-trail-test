// ROADREF-02: numery dróg dla gotowej trasy — dopasowanie, konwersja, zapis. Prawdziwe odpowiedzi Valhalli (27.12.2026; dłuższa przycięta na końcach, żeby repozytorium nie zawierało adresu startu i celu), bez sieci i przeglądarki.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/';
const N = require('../' + APP + 'road-numbers.js'), S = require('../' + APP + 'road-signs.js'), A = require('../' + APP + 'planner-road-audit.js');
const R = require('../staging-trips/routing-core.js'), I = require('../staging-trips-integrated/integration-model.js'), M = require('../staging-trips/route-model.js'), T = require('../' + APP + 'route-integrity.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), json = (f) => JSON.parse(read('scripts/fixtures/' + f)), copy = (x) => JSON.parse(JSON.stringify(x));
const gpx = json('roadref02_trace_226_e4_139.json'), e4 = json('roadref02_trace_e4_147_259.json'), route = json('roadref01_e4_147_259.json');
const GPX = R.decodePolyline6(gpx.shape), E4 = R.decodePolyline6(e4.shape);
const signsOf = (trace, pts) => S.fromTrace(N.verify(trace, pts, R), pts.length);
const plan = (pts, mode = 'drive') => {
  let t = M.emptyTrip(); t = M.add(t, { ...pts[0], name: 'A', kind: 'start', mode: 'none' }); t = M.add(t, { ...pts.at(-1), name: 'B', kind: 'finish', mode });
  const s = R.displaySegments(t, {})[0]; return { t, key: s.key, routes: { [s.key]: { key: s.key, mode, source: 'osm-routing', status: 'routed', legalAccess: 'unverified', points: pts, km: 40.155, timeSeconds: 2322 } } };
};

test('zapytanie: pełna geometria wraca z kodowania bez zmian; tylko samochód, edge_walk i potrzebne pola', () => {
  const q = N.request(GPX, R, A.encode);
  assert.equal(q.encoded_polyline, gpx.shape); assert.deepEqual(R.decodePolyline6(q.encoded_polyline), GPX); assert.equal(GPX.length, 604);
  assert.deepEqual([q.costing, q.shape_match, q.filters.action], ['auto', 'edge_walk', 'include']);
  assert.deepEqual(Object.keys(q).sort(), ['costing', 'encoded_polyline', 'filters', 'shape_match'], 'bez nazw, konta i identyfikatorów');
  assert.throws(() => N.request(Array(16001).fill(GPX[0]), R, A.encode)); assert.throws(() => N.request([GPX[0]], R, A.encode));
});
test('prawdziwa trasa Tullinge–Hölö (środkowe 604 z 676 punktów, bez adresu startu i celu): 226, E4+E20, E4 i zjazd 139', () => assert.deepEqual(signsOf(gpx, GPX), [
  { t: 'road', refs: ['226'], from: 0, to: 83 }, { t: 'road', refs: ['E4', 'E20'], from: 283, to: 383 }, { t: 'road', refs: ['E4'], from: 383, to: 583 }, { t: 'exit', refs: ['139'], from: 583, to: 593 }]));
test('zgodność z ROADREF-01 na tej samej geometrii: ten sam zjazd i te same numery; 259 także na rondach', () => {
  const a = signsOf(e4, E4), b = S.fromValhalla(route, E4.length);
  assert.deepEqual(a, [{ t: 'road', refs: ['E4', 'E20'], from: 4, to: 13 }, { t: 'exit', refs: ['147'], from: 13, to: 29 }, { t: 'road', refs: ['259'], from: 29, to: 82 }]);
  assert.deepEqual(a.find((x) => x.t === 'exit'), b.find((x) => x.t === 'exit')); assert.deepEqual([...new Set(a.map((x) => x.refs.join()))], [...new Set(b.map((x) => x.refs.join()))]);
});
test('łącznica: numer obejmuje jej dalszy ciąg, ale nie nową drogę ani nowy zjazd', () => {
  const e = (a, b, x = {}) => ({ begin_shape_index: a, end_shape_index: b, ...x }), ex = (n) => ({ sign: { exit_number: [n] } });
  assert.deepEqual(S.fromTrace([e(0, 2, { use: 'ramp', ...ex('10') }), e(2, 4, { use: 'ramp' }), e(4, 5, { use: 'road' }), e(5, 6, { use: 'ramp' })], 9), [{ t: 'exit', refs: ['10'], from: 0, to: 4 }]);
  assert.deepEqual(S.fromTrace([e(0, 2, { use: 'ramp', ...ex('10') }), e(2, 4, { use: 'ramp', ...ex('10') }), e(4, 6, { use: 'ramp', ...ex('11') }), e(6, 7, { use: 'ramp', names: ['226'] })], 9),
    [{ t: 'exit', refs: ['10'], from: 0, to: 4 }, { t: 'exit', refs: ['11'], from: 4, to: 6 }, { t: 'road', refs: ['226'], from: 6, to: 7 }]);
  for (const bad of [null, {}, [null, 1, {}], [e(0, 99, { names: ['226'] })], [e(3, 3, { names: ['226'] })], [e(0, 1, { names: '226' })], [e(0, 1, { names: ['<b>1</b>'] })]]) assert.deepEqual(S.fromTrace(bad, 9), []);
});
test('niedopasowanie: każda różnica geometrii, luka lub brak danych odrzuca odpowiedź', () => {
  const ways = {
    'punkt przesunięty o 0,1 m': (x) => { const p = copy(E4); p[40].lat += 1e-6; x.shape = A.encode(p, R); }, 'brak punktu': (x) => { x.shape = A.encode(E4.slice(0, -1), R); }, 'odwrócona': (x) => { x.shape = A.encode([...E4].reverse(), R); },
    'uszkodzona geometria': (x) => { x.shape = '~'; }, 'brak geometrii': (x) => { delete x.shape; }, 'brak dróg': (x) => { x.edges = []; }, 'luka': (x) => { x.edges.splice(3, 1); }, 'brak początku': (x) => { x.edges.shift(); }, 'brak końca': (x) => { x.edges.pop(); },
    'nakładanie': (x) => { x.edges[2].begin_shape_index--; }, 'poza zakresem': (x) => { x.edges.at(-1).end_shape_index++; }, 'zły typ': (x) => { x.edges[1].end_shape_index = '4'; }, 'pusta droga': (x) => { x.edges[1] = null; }
  };
  for (const [name, f] of Object.entries(ways)) { const x = copy(e4); f(x); assert.throws(() => N.verify(x, E4, R), /nie pasuje/, name); }
  for (const x of [null, undefined, [], 'x', { error: 'No path' }]) assert.throws(() => N.verify(x, E4, R), /nie pasuje/);
  assert.equal(N.verify(e4, E4, R), e4.edges);
});
test('zapis: zmienia się wyłącznie pole signs; dane wejściowe nietknięte', () => {
  const { t, key, routes } = plan(GPX), before = JSON.stringify(routes), signs = signsOf(gpx, GPX), next = N.apply(routes, [{ key, signs }], (x) => I.routesFor(t, x));
  assert.equal(JSON.stringify(routes), before); assert.notEqual(next[key], routes[key]);
  const { signs: got, ...rest } = next[key]; assert.deepEqual(got, signs); assert.equal(JSON.stringify(rest), JSON.stringify(routes[key])); assert.equal(next[key].points, routes[key].points, 'ten sam obiekt geometrii');
  assert.equal(R.geometryMark(next[key].points, next[key].km), R.geometryMark(GPX, 40.155)); assert.equal(I.gpx(t, next), I.gpx(t, routes), 'GPX bez zmian');
});
test('zapis → JSON → ponowne otwarcie: numery, punkty, dystans i tryb bez zmian; postać kanoniczna stabilna', () => {
  const { t, key, routes } = plan(GPX), next = N.apply(routes, [{ key, signs: signsOf(gpx, GPX) }], (x) => I.routesFor(t, x));
  const a = I.pack(t, next), b = I.unpack(copy(a)), old = I.pack(t, routes);
  assert.equal(JSON.stringify(b), JSON.stringify(a)); assert.equal(T.canonical(b), T.canonical(a)); assert.deepEqual(b.routes[key].signs, signsOf(gpx, GPX)); assert.deepEqual(b.trip, old.trip);
  delete b.routes[key].signs; assert.equal(JSON.stringify(b), JSON.stringify(old)); assert.equal(a.version, 2);
});
test('apply odrzuca nieprawidłowe numery i nieznany odcinek bez skutków ubocznych', () => {
  const { t, key, routes } = plan(E4), before = JSON.stringify(routes), keep = (x) => I.routesFor(t, x);
  for (const f of [[{ key, signs: [] }], [{ key, signs: [{ t: 'road', refs: ['<b>'], from: 0, to: 2 }] }], [{ key, signs: [{ t: 'road', refs: ['226'], from: 0, to: 83 }] }], [{ key: 'inny', signs: [{ t: 'road', refs: ['226'], from: 0, to: 2 }] }]]) assert.throws(() => N.apply(routes, f, keep));
  assert.equal(JSON.stringify(routes), before);
});
test('integracja: moduł bez sieci i pamięci; stara trasa bez zmian; kopie docs/ identyczne', () => {
  const code = read(APP + 'road-numbers.js').replace(/\/\*[^]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  for (const x of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'geolocation', 'innerHTML', 'console.']) assert.ok(!code.includes(x), x);
  const p = read(APP + 'planner.html'), op = p.slice(p.indexOf('ROADREF-02: numery dróg bez przeliczania'), p.indexOf('async function calculate('));
  assert.ok(p.includes('MAX_CALLS=6,MAX_SEGMENTS=4,MIN_INTERVAL=1650;')); assert.ok(p.includes('./road-numbers.js?v=20261228-roadref02"'));
  assert.equal(op.split('fetch(').length - 1, 1); assert.equal(op.split('calls++').length - 1, 1); assert.ok(op.indexOf('calls++') < op.indexOf('fetch('), 'licznik przed wysłaniem');
  for (const x of ['requestRoute(', 'storeRoute(', 'recalculate(', 'autoCalculate(', 'fit()']) assert.ok(!op.includes(x), 'bez przeliczania: ' + x);
  for (const f of ['planner.html', 'index.html', 'road-signs.js', 'road-numbers.js']) assert.equal(read(APP + f), read('docs/' + APP + f), f);
});
test('zgoda: oba widoki mówią o pełnej geometrii i numerach dróg przy samym polu wyboru, w opisie i u odbiorcy', () => {
  for (const f of ['planner.html', 'index.html']) {
    const h = read(APP + f), label = h.match(/<span>(Zgadzam się na obliczenia online[^<]*)<\/span>/)[1];
    assert.match(label, /pełnej geometrii odcinków trasy do serwera Valhalla\/FOSSGIS przy kontroli drogi i dodawaniu numerów dróg/);
    assert.ok(h.includes('Dodawanie numerów dróg wysyła do serwera Valhalla/FOSSGIS pełną geometrię odcinków samochodowych, czyli cały przebieg trasy od punktu do punktu.')); assert.ok(h.includes('pełna geometria odcinka, adres IP.'));
  }
});
