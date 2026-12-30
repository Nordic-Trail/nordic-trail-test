// ROUTE-01: dokładniejsze wyszukiwanie tras samochodowych (do 100 km w linii prostej na odcinek). Bez sieci.
// Punkty są sztuczne. Nie umieszczać tu prawdziwych tras użytkownika (publiczne repozytorium).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const R = require('../staging-trips/routing-core.js');
const I = require('../staging-trips-integrated/integration-model.js');
const M = require('../staging-trips/route-model.js');
const APP = 'staging-account-edit-preview-20261204/';
const read = (f) => fs.readFileSync(f, 'utf8');
const planner = read(APP + 'planner.html'), index = read(APP + 'index.html');
const A = { lat: 60, lon: 15 }, NEAR = { lat: 60.1, lon: 15.1 };
const R_KM = 6371.0088, north = (km) => ({ lat: 60 + km / R_KM * 180 / Math.PI, lon: 15 });
const legacy = (a, b, costing) => ({ locations: [a, b], costing, units: 'kilometers', directions_options: { units: 'kilometers' } });

test('ROUTE-01 próg: poniżej, dokładnie i powyżej 100 km', () => {
  assert.equal(R.withinFullSearch(99.999999), true);
  assert.equal(R.withinFullSearch(100), true, 'granica włącznie');
  assert.equal(R.withinFullSearch(100.000001), false);
  for (const bad of [NaN, Infinity, -1, '50', null, undefined]) assert.equal(R.withinFullSearch(bad), false);
});
test('ROUTE-01 próg na współrzędnych (odległość liczona tak jak w planerze)', () => {
  assert.equal(R.fullSearchAllowed(A, north(99.999), 'drive'), true);
  assert.equal(R.fullSearchAllowed(A, north(100.001), 'drive'), false);
  const on = (km) => 'costing_options' in R.request(A, north(km), 'drive', { fullSearch: true });
  assert.equal(on(99.999), true); assert.equal(on(100.001), false);
});
test('ROUTE-01 zapytanie samochodowe zawiera wyłącznie nową opcję, bez shortest', () => {
  const body = R.request(A, NEAR, 'drive', { fullSearch: true });
  assert.deepEqual(body, { ...legacy(A, NEAR, 'auto'), costing_options: { auto: { disable_hierarchy_pruning: true } } });
  assert.doesNotMatch(JSON.stringify(body), /shortest/);
  assert.doesNotMatch(planner, /shortest\s*[:'"]/);
});
test('ROUTE-01 bez opcji, pieszo i powyżej progu: zapytanie identyczne jak dotychczas', () => {
  const same = (x, y) => assert.equal(JSON.stringify(x), JSON.stringify(y));
  same(R.request(A, NEAR, 'drive'), legacy(A, NEAR, 'auto'));
  same(R.request(A, NEAR, 'drive', { fullSearch: false }), legacy(A, NEAR, 'auto'));
  same(R.request(A, NEAR, 'walk', { fullSearch: true }), legacy(A, NEAR, 'pedestrian'));
  const far = R.coord(north(150)); same(R.request(A, far, 'drive', { fullSearch: true }), legacy(A, far, 'auto'));
});
test('ROUTE-01 klucz odcinka bez zmian (zapisane trasy)', () => {
  assert.equal(R.routeKey(A, NEAR, 'drive'), 'drive:60.000000,15.000000:60.100000,15.100000');
});
test('ROUTE-01 ostrzeżenie 205: trasa przyjęta jak zwykła', () => {
  const from = { lat: 42.225139, lon: -8.670911 }, to = { lat: 42.225224, lon: -8.670718 };
  const trip = { summary: { length: 0.02, time: 5 }, legs: [{ shape: 'e~epoA|jfpOiDaK' }] };
  const plain = R.parseValhallaResponse({ trip }, from, to, 'drive');
  const warned = R.parseValhallaResponse({ trip, warnings: [{ code: 205, text: 'ignored' }] }, from, to, 'drive');
  assert.deepEqual(warned, plain);
});
test('ROUTE-01 znacznik przebiegu: powtarzalny, wykrywa zmianę punktu, kolejności i długości', () => {
  const p = [A, { lat: 60.05, lon: 15.02 }, NEAR], m = R.geometryMark(p, 12.3);
  assert.equal(R.geometryMark(p.map((x) => ({ ...x })), 12.3), m);
  assert.notEqual(R.geometryMark([p[0], { lat: 60.050001, lon: 15.02 }, p[2]], 12.3), m);
  assert.notEqual(R.geometryMark([p[1], p[0], p[2]], 12.3), m);
  assert.notEqual(R.geometryMark(p, 12.4), m);
});
test('ROUTE-01 znacznik nie trafia do zapisu trasy', () => {
  let t = M.add(M.emptyTrip(), { ...A, name: 'Start', kind: 'start', mode: 'none' });
  t = M.add(t, { ...NEAR, name: 'Cel', kind: 'finish', mode: 'drive' });
  const key = R.routeKey(A, NEAR, 'drive');
  const data = I.pack(t, { [key]: { key, mode: 'drive', status: 'routed', legalAccess: 'unverified', points: [A, NEAR], km: 13 } });
  assert.deepEqual(Object.keys(data.routes[key]).sort(), ['key', 'km', 'legalAccess', 'mode', 'points', 'status']);
  assert.equal(data.version, 2);
  assert.doesNotMatch(planner, /setItem\([^)]*sessionRouted/);
});
test('ROUTE-01 odcinek oznaczany tylko po poprawnej odpowiedzi; stan w historii Cofnij/Ponów', () => {
  assert.equal((planner.match(/sessionRouted\[[^\]]+\]=/g) || []).length, 1, 'jedno miejsce oznaczania');
  assert.equal((planner.match(/storeRoute\(s\.key,result\)/g) || []).length, 3, 'zwykłe i ponowne obliczanie oraz próba kontrolna LIMIT-01A');
  const capture = planner.slice(planner.indexOf('function captureHistory(){'), planner.indexOf('function pushHistory('));
  const restore = planner.slice(planner.indexOf('function restoreHistory('), planner.indexOf('function stepHistory('));
  assert.ok(capture.includes('sessionRouted:{...sessionRouted}'));
  assert.ok(restore.includes('state.sessionRouted'));
});
test('ROUTE-01 limity bez zmian, pliki odświeżane, kopie Pages zgodne', () => {
  assert.ok(planner.includes('MAX_SEGMENTS=4;'));
  for (const html of [planner, index]) assert.ok(html.includes('<script src="../staging-trips/routing-core.js?v=20261222-route01"></script>'));
  assert.ok(index.includes('planner.html?theme=graphite&amp;v=20261230-roadcheck01"'));
  for (const f of [APP + 'planner.html', APP + 'index.html', 'staging-trips/routing-core.js']) assert.equal(read(f), read('docs/' + f), f);
});
