// ROADCHECK-01 E1.1: road-check-rules.js, traceEdges i zakres zmian. Bez sieci.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/';
const N = require('../' + APP + 'road-check-rules.js'), A = require('../' + APP + 'planner-road-audit.js'), S = require('../' + APP + 'road-signs.js'), CORE = require('../staging-road-access-audit-20261124/road-access-core.js'), R = require('../staging-trips/routing-core.js'), G = require('../' + APP + 'overpass-gate.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const NONE = {}, FF = { forward: true, traversability: 'forward' }, BF = { forward: false, traversability: 'forward' }, BB = { forward: false, traversability: 'backward' }, FB = { forward: true, traversability: 'backward' }, F2 = { forward: true, traversability: 'both' }, B2 = { forward: false, traversability: 'both' };
const road = (t) => ({ highway: 'primary', ...t }), codes = (t, e = F2) => N.assess(road(t), e).reasons.map((r) => r.code), text = (t, e = F2) => N.assess(road(t), e).reasons.map((r) => r.text).join(' | '), info = (t, e) => N.assess(road(t), e).info;

test('A. hierarchia dostępu: motorcar → motor_vehicle → vehicle → access', () => {
  assert.deepEqual(codes({ access: 'no', motorcar: 'yes' }), []); assert.deepEqual(codes({ access: 'yes', motorcar: 'no' }), ['forbidden']);
  assert.deepEqual(codes({ access: 'private', motor_vehicle: 'permissive' }), []); assert.deepEqual(codes({ vehicle: 'no', access: 'yes' }), ['forbidden']); assert.deepEqual(codes({ motor_vehicle: 'no', motorcar: 'designated' }), []); assert.deepEqual(codes({ vehicle: 'yes', motor_vehicle: 'private' }), ['forbidden']);
  assert.deepEqual(codes({ motorcar: '', access: 'no' }), ['forbidden'], 'pusta wartość nie jest zgodą'); assert.deepEqual(codes({ motor_vehicle: 'destination', access: 'no' }), ['destination']); assert.deepEqual(codes({ access: 'foo' }), ['access_unknown']); assert.deepEqual(codes({ access: 'no;private' }), ['access_unknown']); assert.deepEqual(codes({ access: 'constructor' }), ['access_unknown']);
  for (const v of ['no', 'private', 'agricultural', 'forestry', 'delivery', 'customers', 'permit', 'emergency', 'official', 'military', 'bus']) assert.deepEqual(codes({ access: v }), ['forbidden'], v); assert.deepEqual(codes({ hgv: 'no', bicycle: 'no', bus: 'no' }), []);
});
test('A. warunki a hierarchia: szczegółowe działają, ogólne przy osobnym oznaczeniu samochodu zostają jako „nieustalone”', () => {
  assert.deepEqual(codes({ 'motor_vehicle:conditional': 'no @ (Nov-Apr)' }), ['condition']); assert.deepEqual(codes({ access: 'yes', 'motorcar:conditional': 'no @ (Nov-Apr)' }), ['condition']);
  assert.deepEqual(codes({ motorcar: 'yes', 'motor_vehicle:conditional': 'no @ (Nov-Apr)' }), ['condition_general']);
  assert.match(text({ access: 'private', 'access:conditional': 'yes @ (May-Sep)' }), /^Droga prywatna\. Warunek: dozwolone, maj–wrzesień$/); assert.match(text({ access: 'no', 'motorcar:conditional': 'yes @ (dziwne)' }), /^Zakaz przejazdu samochodem\. Warunek nierozpoznany: „yes @ \(dziwne\)”$/);
  assert.deepEqual(codes({ motorcar: 'no', 'access:conditional': 'yes @ (May-Sep)' }), ['forbidden', 'condition_general']);
});
test('warunki sezonowe i czasowe: opis po polsku; nierozpoznane dosłownie', () => {
  for (const [v, x] of [['no @ (Nov-Apr)', 'Warunek: zakaz, listopad–kwiecień'], ['no @ (Nov 01-Apr 15)', 'Warunek: zakaz, 1 listopada–15 kwietnia'], ['no @ (Jun 5-20)', 'Warunek: zakaz, 5 czerwca–20 czerwca'], ['no @ (Mo-Fr 07:00-09:00,15:00-18:00)', 'Warunek: zakaz, pon.–pt., 07:00–09:00, 15:00–18:00'], ['no @ winter', 'Warunek: zakaz, zimą'], ['no @ snow', 'Warunek: zakaz, na śniegu'], ['no @ (22:00-06:00)', 'Warunek: zakaz, 22:00–06:00'], ['no @ (weight>3.5)', 'Warunek: zakaz, masa pojazdu > 3,5 t'], ['no @ (Nov-Apr AND weight>3.5)', 'Warunek: zakaz, listopad–kwiecień i masa pojazdu > 3,5 t'], ['yes @ (May-Sep); no @ (Sa,Su)', 'Warunek: dozwolone, maj–wrzesień; zakaz, sob., niedz.'], ['no @ (Mo-Fr 07:00-19:00; Sa 08:00-12:00)', 'Warunek: zakaz, pon.–pt., 07:00–19:00; sob., 08:00–12:00']]) assert.equal(N.conditional(v), x);
  for (const v of ['no @ (easter)', 'no @ (Nov 45-Apr)', 'no @ (25:00-26:00)', 'no', '', '@', 'foo @ (Nov-Apr)', 'no @ (2026 Nov-Apr)', 'no @ (Nov-Apr', 'yes @ (May-Sep); no @ (easter)', 'no @ (weight>3.5 lbs)', 'no @ ()', 'no @ (__proto__)', 'no @ (Nov-Apr PH off)']) assert.equal(N.conditional(v), 'Warunek nierozpoznany: „' + v + '”', v);
  assert.doesNotMatch(read(APP + 'road-check-rules.js'), /new Date|Date\.now/, 'aplikacja nie rozstrzyga, czy warunek teraz obowiązuje');
  for (const [k, v] of [['seasonal', 'yes'], ['seasonal', 'winter'], ['seasonal', 'Dec-Mar'], ['winter_road', 'yes'], ['ice_road', 'yes']]) assert.deepEqual(codes({ [k]: v }), ['seasonal'], k + v); for (const k of ['seasonal', 'winter_road', 'ice_road']) assert.deepEqual(codes({ [k]: 'no' }), []);
});
test('B. tabela kierunku: zgodnie, pod prąd, nieustalony', () => {
  for (const v of ['yes', '1']) { assert.deepEqual([codes({ oneway: v }, FF), info({ oneway: v }, FF)], [[], ['oneway_ok']]); assert.deepEqual(codes({ oneway: v }, BF), ['against']); assert.deepEqual(codes({ oneway: v }, BB), ['direction_unknown']); }
  assert.deepEqual([codes({ oneway: '-1' }, BB), info({ oneway: '-1' }, BB)], [[], ['oneway_ok']]); assert.deepEqual(codes({ oneway: '-1' }, FB), ['against']);
  for (const o of ['yes', '1', '-1']) for (const e of [NONE, F2, B2, { forward: true }, { forward: null, traversability: 'forward' }, { traversability: 'forward' }, { forward: 'true', traversability: 'forward' }, { forward: 1, traversability: 'forward' }, { forward: true, traversability: 'FORWARD' }, { forward: true, traversability: 1 }]) assert.deepEqual([codes({ oneway: o }, e), info({ oneway: o }, e)], [['direction_unknown'], []], o + JSON.stringify(e));
  assert.deepEqual(codes({ oneway: 'yes' }, { forward: true, traversability: 'none' }), ['direction_conflict', 'direction_unknown']); assert.deepEqual(codes({ oneway: 'yes' }, FB), ['direction_conflict', 'direction_unknown']);
  for (const v of ['reversible', 'alternating']) for (const e of [NONE, FF, BF, F2]) assert.ok(codes({ oneway: v }, e).includes('oneway_variable')); assert.deepEqual(codes({ oneway: 'dziwne' }, FF), ['direction_unknown']);
});
test('B. autostrada i rondo bez oneway; jawne oneway=no; wyjątki dla samochodów; warunki kierunkowe', () => {
  for (const t of [{ highway: 'motorway' }, { junction: 'roundabout' }]) { assert.deepEqual(codes(t, FF), []); assert.deepEqual(info(t, FF), ['oneway_ok']); assert.deepEqual(codes(t, BF), ['against']); assert.deepEqual(codes(t, NONE), ['direction_unknown']); for (const e of [NONE, F2, B2]) assert.deepEqual(codes({ ...t, oneway: 'no' }, e), []); assert.deepEqual(codes({ ...t, oneway: 'no' }, BF), ['direction_conflict']); }
  for (const k of ['oneway:motorcar', 'oneway:motor_vehicle', 'oneway:vehicle']) { assert.deepEqual(codes({ oneway: 'yes', [k]: 'no' }, B2), []); assert.deepEqual(codes({ oneway: 'yes', [k]: 'no' }, NONE), ['direction_unknown']); assert.ok(codes({ oneway: 'yes', [k]: 'no' }, BF).includes('direction_conflict')); assert.deepEqual(codes({ oneway: 'no', [k]: 'yes' }, BF), ['against']); assert.deepEqual(codes({ oneway: 'no', [k]: 'yes' }, FF), []); }
  assert.deepEqual(codes({ oneway: 'yes', 'oneway:bicycle': 'no' }, FF), []); assert.deepEqual(codes({ 'oneway:conditional': 'yes @ (Mo-Fr)' }), ['oneway_condition']); assert.deepEqual(codes({ oneway: 'yes', 'oneway:conditional': 'no @ (22:00-06:00)' }, FF), ['oneway_condition']); assert.deepEqual(codes({ 'oneway:motorcar': 'no', 'oneway:conditional': 'yes @ (Mo-Fr)' }), ['condition_general']); assert.deepEqual(codes({ oneway: 'reversible', 'oneway:conditional': 'yes @ (06:00-10:00)' }, FF), ['oneway_variable', 'oneway_condition']);
});
test('B. ograniczenia :forward i :backward liczone dla kierunku jazdy', () => {
  const t = { 'motor_vehicle:backward': 'no' }; assert.deepEqual(codes(t, FF), []); assert.ok(codes(t, BF).includes('forbidden')); assert.deepEqual(codes(t, NONE), ['direction_access']); assert.deepEqual(codes(t, F2), ['direction_conflict'], 'źródła się nie zgadzają'); assert.ok(codes(t, B2).includes('forbidden'));
  assert.deepEqual(codes({ 'motor_vehicle:forward': 'no', 'motor_vehicle:backward': 'private' }, NONE), ['forbidden', 'forbidden']); assert.deepEqual(codes({ motorcar: 'yes', 'vehicle:backward': 'no' }, BF), ['direction_conflict'], 'motorcar=yes wygrywa, sprzeczność z trasą zostaje');
  assert.deepEqual(codes({ 'motor_vehicle:backward:conditional': 'no @ (Nov-Apr)' }, F2), []); assert.deepEqual(codes({ 'motor_vehicle:backward:conditional': 'no @ (Nov-Apr)' }, B2), ['condition']); assert.match(text({ 'motor_vehicle:backward:conditional': 'no @ (Nov-Apr)' }, NONE), /\(dotyczy jazdy przeciwnie do rysunku drogi w OSM\)$/);
});
test('potwierdzony kierunek usuwa tylko ostrzeżenie o jednokierunkowości; zakaz ma pierwszeństwo i niczego nie zasłania', () => {
  const extra = [[{ motor_vehicle: 'no' }, 'forbidden'], [{ access: 'private' }, 'forbidden'], [{ highway: 'track' }, 'track'], [{ highway: 'footway' }, 'path'], [{ 'motor_vehicle:conditional': 'no @ winter' }, 'condition'], [{ 'vehicle:lanes': 'yes|no' }, 'lanes'], [{ 'vehicle:lanes': 'no|no' }, 'lanes_closed'], [{ smoothness: 'impassable' }, 'impassable'], [{ '4wd_only': 'yes' }, 'fourwd'], [{ motor_vehicle: 'destination' }, 'destination'], [{ barrier: 'gate' }, 'barrier'], [{ seasonal: 'yes' }, 'seasonal'], [{ highway: 'construction' }, 'class_unknown'], [{ 'access:signed': 'yes' }, 'access_other']];
  for (const [t, c] of extra) { assert.deepEqual(codes({ ...t, oneway: 'yes' }, FF), [c]); assert.deepEqual(codes({ ...t, oneway: 'yes' }, BF).sort(), [c, 'against'].sort()); assert.deepEqual(codes({ ...t, oneway: 'yes' }, NONE).sort(), [c, 'direction_unknown'].sort()); }
  assert.deepEqual(codes({ highway: 'track', access: 'private', oneway: 'yes', smoothness: 'impassable', '4wd_only': 'yes', seasonal: 'winter' }, BF), ['forbidden', 'against', 'impassable', 'fourwd', 'seasonal', 'track']);
});
test('C. nieprzejezdna i 4×4: ograniczenia techniczne, nie zakazy; inne wartości bez zmian; wymiary i bród: kontrakt E1.2', () => {
  for (const [t, c] of [[{ smoothness: 'impassable' }, 'impassable'], [{ '4wd_only': 'yes' }, 'fourwd']]) { const [r] = N.assess(road(t), F2).reasons; assert.deepEqual([r.code, r.kind, r.priority], [c, 'technical', 2]); assert.doesNotMatch(r.text, /[Zz]akaz|Twój|Twoje/); }
  assert.deepEqual(codes({ smoothness: 'very_bad', '4wd_only': 'no' }), []); assert.deepEqual(codes({ maxheight: '2', maxwidth: '1.8', maxweight: '2', ford: 'yes' }), ['ford', 'height', 'width', 'weight'], 'od E1.2 ostrzegają');
});
test('E1: stare powody nadal działają: ścieżka, droga gruntowa, klasa, brak danych', () => {
  assert.deepEqual(codes({ highway: 'footway', motor_vehicle: 'yes' }), ['path_conflict']); assert.deepEqual(codes({ highway: 'footway', access: 'yes' }), ['path']); assert.deepEqual(codes({ highway: 'track', access: 'yes' }), ['track']); assert.deepEqual(codes({ highway: 'track', motor_vehicle: 'yes' }), []); assert.deepEqual(codes({ footway: 'sidewalk' }), ['path']); assert.deepEqual(codes({ highway: 'constructor' }), ['class_unknown']);
  for (const t of [undefined, null, {}, { name: 'x' }, { highway: '' }, { highway: 5 }]) assert.deepEqual(N.assess(t, FF).reasons.map((r) => [r.code, r.priority]), [['missing', 4]]);
});

// Porównanie ze starym klasyfikatorem na losowych tagach: ostrzeżenie E1 może zniknąć tylko przy potwierdzonym kierunku.
test('100 000 losowych dróg: żadne ostrzeżenie E1 nie znika bez potwierdzonego kierunku, a żaden zakaz E1 nie słabnie', () => {
  let seed = 20261231; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; }, pick = (a) => a[rnd(a.length)];
  const V = ['yes', 'no', 'private', 'destination', 'designated', 'permissive', 'forestry', 'foo', ''], K = { highway: ['primary', 'motorway', 'track', 'footway', 'service', 'residential', 'construction', 'path', 'motorway_link'], oneway: ['yes', 'no', '-1', '1', 'reversible', 'alternating'], 'oneway:motorcar': ['yes', 'no'], junction: ['roundabout'], motorcar: V, motor_vehicle: V, vehicle: V, access: V, 'access:conditional': ['yes @ (May-Sep)', 'x'], 'motorcar:conditional': ['no @ winter'], 'motor_vehicle:backward': V, 'vehicle:forward': V, 'motor_vehicle:lanes': ['yes|no', 'no|no'], 'access:signed': ['yes'], 'motor_vehicle:backward:conditional': ['no @ (Nov-Apr)'], barrier: ['gate'], footway: ['sidewalk'], smoothness: ['impassable', 'good'], seasonal: ['yes', 'no'] };
  const E = [NONE, FF, BF, BB, FB, F2, B2, { forward: true, traversability: 'none' }, { forward: true }, { traversability: 'both' }]; let gone = 0, kept = 0, stronger = 0;
  for (let i = 0; i < 100000; i++) {
    const t = { highway: pick(K.highway) }; for (const k of Object.keys(K)) if (k !== 'highway' && rnd(6) === 0) t[k] = pick(K[k]);
    const e = pick(E), old = CORE.assess({ match: 'exact', osm: t }).status, now = N.assess(t, e), P1 = now.reasons.some((r) => r.priority === 1), show = JSON.stringify([t, e, now]);
    if (old === 'exclude') assert.ok(P1, show); if (P1 && old === 'review') stronger++;
    const known = typeof e.forward === 'boolean' && ['forward', 'backward', 'both'].includes(e.traversability);
    if (old === 'review' && !now.reasons.length) { gone++; assert.ok(known, show); assert.ok(t.oneway || Object.keys(t).some((k) => /:(forward|backward)/.test(k)), show); const bare = Object.fromEntries(Object.entries(t).filter(([k]) => !/^oneway|:(forward|backward)/.test(k))); assert.equal(CORE.assess({ match: 'exact', osm: bare }).status, 'candidate', show); } else if (old === 'review') kept++;
  }
  assert.ok(gone > 200 && kept > 10000 && stronger > 1000, [gone, kept, stronger].join());
});

// ---------- nazwy ----------
test('D. nazwy: numer jak na tabliczkach, potem nazwa, potem opis; bez identyfikatorów OSM', () => {
  const n = (t) => N.roadName(road(t), S.roadRef); assert.equal(n({ ref: 'E 4' }), 'E4'); assert.equal(n({ ref: 'E 4;E 20', name: 'Essingeleden' }), 'E4 / E20'); assert.equal(n({ ref: '226' }), 'Droga 226'); assert.equal(n({ name: 'Storgatan' }), 'Storgatan'); assert.equal(n({ ref: 'E 4.19' }), 'Droga E 4.19'); assert.equal(n({ highway: 'track' }), 'Droga gruntowa bez nazwy'); assert.equal(n({ highway: 'motorway_link' }), 'Łącznica bez nazwy'); assert.equal(n({ highway: 'foo' }), 'Droga bez nazwy'); assert.equal(N.roadName(undefined), 'Droga bez danych'); assert.equal(n({ ref: 'E 4' }), 'E4');
  assert.equal(n({ name: 'a\u202Eb\u0000c\n d' }), 'a b c d'); assert.equal([...n({ name: 'x'.repeat(500) })].length, 60);
});

// ---------- fragmenty i grupowanie ----------
const line = (n) => Array.from({ length: n }, (_, i) => ({ lat: 59 + i / 1000, lon: 17 })), way = (id, tags) => ({ type: 'way', id, tags });
const stage = (list, extra = {}) => ({ stage: 1, key: 's1', points: line(list.length + 1), edges: list.map((x, i) => ({ id: Array.isArray(x) ? x[0] : x, from: i, to: i + 1, ...(Array.isArray(x) ? x[1] : F2) })), ...extra });
const T = { 1: { highway: 'service', access: 'private', name: 'Skogsvägen' }, 2: { highway: 'primary', ref: '226' }, 3: { highway: 'motorway', oneway: 'yes', ref: 'E 4' }, 4: { highway: 'track' }, 5: { highway: 'service', access: 'private', name: 'Skogsvägen' } };
const rep = (stages, tags = T) => N.report(stages, Object.entries(tags).map(([id, t]) => way(+id, t)), S.roadRef);

test('traceEdges: kolejność, położenie i kierunek; zły typ = null; stare traceIds bez zmian', () => {
  const pts = line(5), trace = { shape: A.encode(pts, R), edges: [{ forward: true, traversability: 'forward' }, { forward: 'true', traversability: 'x' }, {}, { forward: false, traversability: 'both' }].map((e, i) => ({ ...e, begin_shape_index: i, end_shape_index: i + 1, way_id: [7, 8, 7, 9][i] })) };
  assert.deepEqual(A.traceEdges(trace, pts, R), [{ id: 7, from: 0, to: 1, forward: true, traversability: 'forward' }, { id: 8, from: 1, to: 2, forward: null, traversability: null }, { id: 7, from: 2, to: 3, forward: null, traversability: null }, { id: 9, from: 3, to: 4, forward: false, traversability: 'both' }]); assert.deepEqual(A.traceIds(trace, pts, R), [7, 8, 9]);
  assert.throws(() => A.traceEdges({ ...trace, edges: trace.edges.slice(1) }, pts, R));
});
test('D. łączone są tylko stykające się fragmenty; oddalone to osobne miejsca; różne numery OSM tej samej drogi razem', () => {
  const r = rep([stage([1, 5, 2, 1, 2, 2, 5])]); assert.equal(r.groups.length, 1); const g = r.groups[0]; assert.deepEqual([g.road, g.priority], ['Skogsvägen', 1]); assert.deepEqual(g.places.map((p) => [p.from, p.to, p.ways.map((w) => w.id).join()]), [[0, 2, '1,5'], [3, 4, '1'], [6, 7, '5']]); assert.deepEqual([r.total, r.checked, r.attention, r.places], [3, 3, 2, 3]); assert.ok(Math.abs(g.places[0].length - 222.4) < 1); assert.ok(Math.abs(g.places[1].start - 333.6) < 1);
});
test('D. osobne liczniki: drogi, miejsca, przyczyny; kilka przyczyn jednej drogi', () => {
  const t = { 1: { highway: 'track', access: 'private', smoothness: 'impassable' }, 2: T[2] }, r = rep([stage([1, 2, 1])], t); assert.deepEqual(r.causes.map((c) => [c.code, c.roads]), [['forbidden', 1], ['impassable', 1], ['track', 1]]); assert.deepEqual([r.total, r.attention, r.places], [2, 1, 2]); assert.deepEqual(r.byPriority, { 1: 2, 2: 2, 3: 0, 4: 0 }); assert.equal(r.groups.length, 3); assert.equal(r.groups[0].priority, 1);
  assert.equal(N.summary(r, true), 'Wymaga uwagi: 1 droga, 2 miejsca. Zakazy i możliwa jazda pod prąd: 2. Sprawdź przed wyjazdem: 2. Nieustalone: 0.');
});
test('ta sama droga przejechana w obu kierunkach: dwa osobne wyniki; potwierdzona jazda nie ukrywa jazdy pod prąd', () => {
  const r = rep([stage([[3, FF], 2, [3, BF]])]); assert.deepEqual(r.groups.map((g) => [g.code, g.places.map((p) => p.from)]), [['against', [2]]]); assert.equal(r.onewayOk, 0); assert.equal(rep([stage([[3, FF], 2])]).onewayOk, 1); assert.deepEqual(rep([stage([[3, FF], [3, BF]])]).groups[0].places.map((p) => [p.from, p.to]), [[1, 2]]);
  const two = rep([stage([1]), stage([1], { stage: 2, key: 's2' })]); assert.deepEqual(two.groups.map((g) => g.stage), [1, 2]); assert.equal(two.places, 2); assert.equal(two.attention, 1);
});
test('długa trasa E4 (dane sztuczne): 102 jednokierunkowe drogi → bez danych 1 miejsce i 102 drogi w szczegółach, z danymi 1 wiersz informacyjny', () => {
  const t = Object.fromEntries(Array.from({ length: 156 }, (_, i) => [i + 1, i < 102 ? { highway: 'motorway', oneway: 'yes', ref: 'E 4' } : { highway: 'primary', ref: '226' }])), ids = Object.keys(t).map(Number);
  let r = rep([stage(ids.map((i) => [i, NONE]))], t); assert.deepEqual([r.total, r.attention, r.places, r.groups.length, r.groups[0].priority, r.groups[0].places[0].ways.length], [156, 102, 1, 1, 3, 102]);
  r = rep([stage(ids.map((i) => [i, i <= 102 ? FF : F2]))], t); assert.deepEqual([r.attention, r.onewayOk, r.groups.length, r.clear], [0, 102, 0, [{ stage: 1, ways: 156 }]]); assert.equal(N.summary(r, true), 'Nie wykryto ograniczeń w sprawdzanych oznaczeniach dróg OSM.');
});
test('grupowanie nie gubi ostrzeżeń: 2000 losowych tras, każdy powód każdego fragmentu jest w dokładnie jednym miejscu', () => {
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; }, X = [{ highway: 'primary' }, ...Object.values(T), { highway: 'track', access: 'private', oneway: 'yes' }, null, { highway: 'service', 'access:conditional': 'no @ x', '4wd_only': 'yes' }], E = [NONE, FF, BF, F2];
  for (let i = 0; i < 2000; i++) {
    const t = Object.fromEntries(Array.from({ length: 6 }, (_, k) => [k + 1, X[rnd(X.length)]])), st = [stage(Array.from({ length: 1 + rnd(20) }, () => [1 + rnd(6), E[rnd(4)]])), stage(Array.from({ length: 1 + rnd(5) }, () => [1 + rnd(6), E[rnd(4)]]), { stage: 2, key: 's2' })], r = rep(st, t); let warn = 0, inGroups = 0; const ids = new Set(), miss = new Set();
    for (const s of st) for (const e of s.edges) for (const x of N.assess(t[e.id], e).reasons) { warn++; (x.code === 'missing' ? miss : ids).add(e.id); assert.equal(r.groups.filter((g) => g.stage === s.stage && g.code === x.code && g.text === x.text && g.places.some((p) => p.from <= e.from && p.to >= e.to && p.ways.some((w) => w.id === e.id && w.forward === e.forward))).length, 1); }
    for (const g of r.groups) for (const p of g.places) inGroups += p.to - p.from; assert.equal(inGroups, warn); assert.equal(r.attention, ids.size); assert.equal(r.missing, miss.size); assert.equal(r.checked + r.missing, r.total); assert.deepEqual(r.groups.map((g) => g.priority), r.groups.map((g) => g.priority).sort());
  }
});
test('podsumowanie: niepełny wynik nie brzmi jak pełny; odmiana liczebników', () => {
  const r = rep([stage([2, 99])]); assert.deepEqual([r.missing, r.checked, r.attention, r.byPriority[4]], [1, 1, 0, 1]); assert.match(N.summary(r, false), /^Na sprawdzonych drogach/); assert.deepEqual(r.clear, []);
  assert.deepEqual([1, 2, 5, 12, 22, 25, 102, 112].map(N.roads), ['1 droga', '2 drogi', '5 dróg', '12 dróg', '22 drogi', '25 dróg', '102 drogi', '112 dróg']); assert.deepEqual([0.2, 999, 1200, 89500].map(N.distance), ['1\u00a0m', '999\u00a0m', '1,2\u00a0km', '89,5\u00a0km']);
});

// ---------- v2: poprawki po audycie ChatGPT ----------
test('v2: warunkowa jednokierunkowość zachowuje kierunek: yes, 1 i -1, obie strony jazdy, brak i sprzeczność danych', () => {
  const W = ' @ (Mo-Fr 07:00-09:00)', S1 = ', pon.–pt., 07:00–09:00', say = (v, e, k = 'oneway:conditional') => { const r = N.assess(road({ [k]: v + W }), e).reasons.filter((x) => x.code === 'oneway_condition'); assert.equal(r.length, 1); return r[0].text; };
  const along = 'Warunek: ruch jednokierunkowy zgodnie z kierunkiem trasy' + S1, across = 'Warunek: ruch jednokierunkowy przeciwnie do kierunku trasy' + S1;
  for (const k of ['oneway:conditional', 'oneway:motor_vehicle:conditional', 'oneway:motorcar:conditional']) {
    for (const v of ['yes', '1']) { assert.equal(say(v, F2, k), along); assert.equal(say(v, B2, k), across); } assert.equal(say('-1', F2, k), across); assert.equal(say('-1', B2, k), along);
    for (const e of [NONE, { forward: true }, { traversability: 'both' }, { forward: 'true', traversability: 'both' }, FB, BF, { forward: true, traversability: 'none' }]) { for (const v of ['yes', '1']) assert.equal(say(v, e, k), 'Warunek: ruch jednokierunkowy zgodnie z rysunkiem drogi w OSM (wartość ' + v + ')' + S1); assert.equal(say('-1', e, k), 'Warunek: ruch jednokierunkowy przeciwnie do rysunku drogi w OSM (wartość -1)' + S1); }
  }
  assert.equal(say('no', NONE), 'Warunek: ruch dwukierunkowy' + S1);
});
test('v2: yes rano i -1 po południu to dwa rozróżnialne opisy; warunek ogólny też zachowuje kierunek', () => {
  const v = 'yes @ (07:00-09:00); -1 @ (15:00-18:00)', of = (e) => text({ 'oneway:conditional': v }, e);
  assert.equal(of(F2), 'Warunek: ruch jednokierunkowy zgodnie z kierunkiem trasy, 07:00–09:00; ruch jednokierunkowy przeciwnie do kierunku trasy, 15:00–18:00'); assert.equal(of(B2), 'Warunek: ruch jednokierunkowy przeciwnie do kierunku trasy, 07:00–09:00; ruch jednokierunkowy zgodnie z kierunkiem trasy, 15:00–18:00');
  assert.equal(of(NONE), 'Warunek: ruch jednokierunkowy zgodnie z rysunkiem drogi w OSM (wartość yes), 07:00–09:00; ruch jednokierunkowy przeciwnie do rysunku drogi w OSM (wartość -1), 15:00–18:00');
  assert.match(text({ 'oneway:motorcar': 'no', 'oneway:conditional': '-1 @ (07:00-09:00)' }, F2), /przeciwnie do kierunku trasy, 07:00–09:00\. Dotyczy ogółu pojazdów/);
});
test('v2: warunkowy zakaz :forward i :backward przy nieustalonym kierunku to dwa osobne opisy', () => {
  const t = { 'motor_vehicle:forward:conditional': 'no @ winter', 'motor_vehicle:backward:conditional': 'no @ winter' };
  assert.deepEqual(N.assess(road(t), NONE).reasons.map((r) => r.text), ['Warunek: zakaz, zimą (dotyczy jazdy zgodnie z rysunkiem drogi w OSM)', 'Warunek: zakaz, zimą (dotyczy jazdy przeciwnie do rysunku drogi w OSM)']); assert.equal(text(t, F2), 'Warunek: zakaz, zimą'); assert.equal(text(t, B2), 'Warunek: zakaz, zimą');
});
test('v2: miejsca = suma zakresów w etapie: identyczne, zagnieżdżone, nakładające się, stykające się, rozdzielone, różne etapy', () => {
  const Q = { highway: 'service', name: 'A' }, P = { access: 'private' }, I = { smoothness: 'impassable' }, D = { '4wd_only': 'yes' };
  const run = (...tags) => { const t = Object.fromEntries(tags.map((x, i) => [i + 1, { ...Q, ...x }])); return rep([stage(tags.map((_, i) => i + 1))], t); }, sum = (r) => [r.places, r.byPriority[1], r.byPriority[2], r.groups.length, r.groups.flatMap((g) => g.places).length];
  assert.deepEqual(sum(run({ ...P, ...I })), [1, 1, 1, 2, 2], 'identyczne'); assert.deepEqual(sum(run(P, { ...P, ...I })), [1, 1, 1, 2, 2], 'przypadek z audytu'); assert.deepEqual(sum(run(P, { ...P, ...I }, P)), [1, 1, 1, 2, 2], 'zagnieżdżone');
  assert.deepEqual(sum(run(P, { ...P, ...I }, I)), [1, 1, 1, 2, 2], 'częściowo nakładające się'); assert.deepEqual(sum(run(P, I)), [1, 1, 1, 2, 2], 'stykające się'); assert.deepEqual(sum(run(P, {}, I)), [2, 1, 1, 2, 2], 'rozdzielone'); assert.deepEqual(sum(run({ ...I, ...D }, I, {}, D)), [2, 0, 2, 2, 3]); assert.deepEqual(sum(run({ ...P, ...I }, P, P, {}, P)), [2, 2, 1, 2, 3], 'krótszy zakres w dłuższym nie skraca miejsca');
  const two = rep([stage([1]), stage([1], { stage: 2, key: 's2' })], { 1: { ...Q, ...P, ...I } }); assert.deepEqual(sum(two), [2, 2, 2, 4, 4], 'różne etapy'); assert.deepEqual(run(P, { ...P, ...I }).causes.map((c) => [c.code, c.roads]), [['forbidden', 2], ['impassable', 1]]);
  assert.equal(N.summary(run(P, { ...P, ...I }), true), 'Wymaga uwagi: 2 drogi, 1 miejsce. Zakazy i możliwa jazda pod prąd: 1. Sprawdź przed wyjazdem: 1. Nieustalone: 0.');
});
test('v2: licznik miejsc zgodny z niezależnym liczeniem fragment po fragmencie, 3000 losowych tras', () => {
  let seed = 99; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; }, X = [{ highway: 'primary' }, { highway: 'primary', ref: '225' }, ...Object.values(T), { highway: 'service', access: 'private', smoothness: 'impassable' }, { highway: 'track', '4wd_only': 'yes', 'vehicle:lanes': 'yes|no' }, null];
  for (let i = 0; i < 3000; i++) {
    const t = Object.fromEntries(Array.from({ length: 8 }, (_, k) => [k + 1, X[rnd(X.length)]])), st = [1, 2].map((n) => stage(Array.from({ length: 1 + rnd(15) }, () => [1 + rnd(8), [NONE, FF, BF, F2][rnd(4)]]), { stage: n, key: 's' + n })), r = rep(st, t);
    const count = (p) => st.reduce((n, s) => { let on = false; for (const e of s.edges) { const hit = N.assess(t[e.id], e).reasons.some((x) => p.includes(x.priority)); if (hit && !on) n++; on = hit; } return n; }, 0);
    assert.deepEqual([r.places, r.byPriority], [count([1, 2, 3]), { 1: count([1]), 2: count([2]), 3: count([3]), 4: count([4]) }]);
  }
});

// ---------- zakres i kod ----------
test('bramki bez zmian (SHA-256 z 29687b3), QUERY_VERSION=1 i ten sam szablon; core bez zmian', () => {
  const sha = (f) => createHash('sha256').update(readFileSync(new URL('../' + f, import.meta.url))).digest('hex');
  assert.equal(sha(APP + 'valhalla-gate.js'), 'b8c81c508ec7d99fd677b134f8da6db69c08d8bce04480b9659f4071827a5259'); assert.equal(sha(APP + 'overpass-gate.js'), '32f3a6951bf2fbe1438ca224a8d8e6a35bbc53b61a6d27151d0c88ea20ac683f'); assert.equal(sha('staging-road-access-audit-20261124/road-access-core.js'), 'c1dab3e6f8fffb7049dbbd5d49eaaf559d0aa742e6a683c7b2a531b48e4ed31f');
  assert.deepEqual([G.QUERY_VERSION, G.LIMIT, G.WINDOW, G.MAX_WAYS, G.query([2, 1])], [1, 3, 900000, 400, '[out:json][timeout:25][maxsize:67108864];way(id:1,2);out tags;']);
});
test('zapytanie Valhalli: jedno miejsce, dokładnie dwa nowe pola; moduł reguł bez sieci, zapisu i HTML; kopie docs/ identyczne', () => {
  const planner = read(APP + 'planner.html'), rules = read(APP + 'road-check-rules.js'), a = planner.indexOf('// ---------- ROADCHECK-01 E1.1'), ui = planner.slice(a, planner.indexOf("const ROAD_NOTE=", a)); assert.ok(a > 0 && ui.length > 3000);
  assert.equal(planner.split("attributes:['shape','edge.way_id','edge.begin_shape_index','edge.end_shape_index','edge.forward','edge.traversability']").length, 2); assert.equal(planner.split('OVERPASS.send(').length, 2); assert.equal(planner.split('gateSend(TRACE_URL').length, 3, 'Kontrola dróg i numery dróg');
  for (const [n, code] of [['reguły', rules], ['lista i mapa', ui]]) for (const x of ['fetch(', 'gateSend', 'OVERPASS', 'localStorage', 'sessionStorage', 'indexedDB', 'innerHTML', 'insertAdjacentHTML', 'eval(', 'console.', 'XMLHttpRequest']) assert.ok(!code.includes(x), n + ': ' + x);
  for (const x of ['trip=', 'routes[', 'modify(', 'saveDraft', 'markDirty']) assert.ok(!ui.includes(x), 'podgląd nie zmienia trasy: ' + x);
  assert.ok(!planner.includes('road-access-core.js')); for (const f of ['planner.html', 'index.html', 'planner-road-audit.js', 'road-check-rules.js', 'overpass-gate.js', 'valhalla-gate.js']) assert.equal(read(APP + f), read('docs/' + APP + f), f);
});
