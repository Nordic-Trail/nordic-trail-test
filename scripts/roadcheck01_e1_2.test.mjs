// ROADCHECK-01 E1.2: limity wysokości, szerokości i masy, brody, podstawa źródłowa ostrzeżeń. Bez sieci.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/';
const N = require('../' + APP + 'road-check-rules.js'), S = require('../' + APP + 'road-signs.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const F = { forward: true, traversability: 'both' }, B = { forward: false, traversability: 'both' }, NONE = {};
const run = (t, e = F) => N.assess({ highway: 'primary', ...t }, e), rows = (t, e) => run(t, e).reasons.map((r) => [r.priority, r.code, r.text]), texts = (t, e) => run(t, e).reasons.map((r) => r.text);
const one = (t, p, code, text, e) => assert.deepEqual(rows(t, e), [[p, code, text]], JSON.stringify(t));
const H = 'Ograniczenie wysokości', W = 'Ograniczenie szerokości pojazdu', M = 'Ograniczenie masy rzeczywistej', ODD = ' — wartość nietypowa, sprawdź oznaczenie', FW = ' (dotyczy jazdy zgodnie z rysunkiem drogi w OSM)', BW = ' (dotyczy jazdy przeciwnie do rysunku drogi w OSM)';

test('odczytane limity: jednostki, limit prawny i fizyczny osobno', () => {
  one({ maxheight: '2.8' }, 2, 'height', H + ': 2,8 m'); one({ maxheight: '2.8 m' }, 2, 'height', H + ': 2,8 m'); one({ maxheight: '4.50' }, 2, 'height', H + ': 4,50 m'); one({ 'maxheight:physical': '2.6' }, 2, 'height', 'Fizyczny limit wysokości: 2,6 m');
  one({ maxwidth: '2.0' }, 2, 'width', W + ': 2,0 m'); one({ 'maxwidth:physical': '1.9' }, 2, 'width', 'Fizyczny limit szerokości: 1,9 m'); one({ maxweight: '3.5' }, 2, 'weight', M + ': 3,5 t'); one({ maxweight: '3.5 t' }, 2, 'weight', M + ': 3,5 t'); one({ maxweight: '3500 kg' }, 2, 'weight', M + ': 3500 kg (3,5 t)');
  assert.deepEqual(texts({ maxheight: '3', 'maxheight:physical': '2.6' }).sort(), ['Fizyczny limit wysokości: 2,6 m', H + ': 3 m']);
});
test('stopy i cale: oryginał zostaje, metry w dół', () => {
  one({ maxheight: '6\'7"' }, 2, 'height', H + ': 6\'7" (ok. 2,00 m)'); one({ maxheight: '7\'0"' }, 2, 'height', H + ': 7\'0" (ok. 2,13 m)'); one({ maxwidth: "8'" }, 2, 'width', W + ": 8' (ok. 2,43 m)");
  for (let i = 1; i < 400; i++) { const v = Math.floor(i / 12) + "'" + i % 12 + '"', m = Number(/ok\. ([\d,]+) m/.exec(texts({ maxheight: v })[0])[1].replace(',', '.')); assert.ok(m <= i * 0.0254 + 1e-9 && m > i * 0.0254 - 0.01 - 1e-9, v); }
  one({ maxheight: '6\'13"' }, 2, 'limit_value', H + ', nieodczytana wartość: „6\'13"”'); one({ maxweight: "6'7\"" }, 2, 'limit_value', M + ', nieodczytana wartość: „6\'7"”');
});
test('wartość nietypowa zachowuje jednostkę i znaczenie; próg nie jest nietypowy; nieodczytana to inny przypadek', () => {
  one({ maxweight: '3500' }, 2, 'weight', M + ': 3500 t' + ODD); assert.doesNotMatch(texts({ maxweight: '3500' })[0], /kg/); one({ maxweight: '3500 t' }, 2, 'weight', M + ': 3500 t' + ODD); one({ maxweight: '200000 kg' }, 2, 'weight', M + ': 200000 kg (200 t)' + ODD); one({ maxheight: '28' }, 2, 'height', H + ': 28 m' + ODD); one({ maxwidth: '11 m' }, 2, 'width', W + ': 11 m' + ODD); one({ maxheight: '40\'0"' }, 2, 'height', H + ': 40\'0" (ok. 12,19 m)' + ODD);
  one({ maxheight: '10' }, 2, 'height', H + ': 10 m'); one({ maxweight: '100' }, 2, 'weight', M + ': 100 t'); one({ maxweight: '100000 kg' }, 2, 'weight', M + ': 100000 kg (100 t)');
  one({ 'maxweight:conditional': '3500 @ winter' }, 2, 'weight', M + '. Warunek: limit 3500 t (wartość nietypowa, sprawdź oznaczenie), zimą');
});
test('wartości nieodczytane są pokazane dosłownie, nigdy pominięte', () => {
  for (const v of ['2,8', '3.5;4', 'abc', '0', '0.0', '-2', '2.', '.5', '2.8 cm', '3 t', '1e3', 'no', 'yes', 'constructor', '__proto__', 'Default', '9'.repeat(12)]) one({ maxheight: v }, 2, 'limit_value', H + ', nieodczytana wartość: „' + v + '”');
  for (const v of ['10 st', '7000 lbs', '30 cwt', '25 lt', '3 m', '0 kg']) one({ maxweight: v }, 2, 'limit_value', M + ', nieodczytana wartość: „' + v + '”');
  const long = 'x'.repeat(255), r = run({ maxheight: long }).reasons[0]; assert.ok(r.text.endsWith('…”')); assert.deepEqual(N.evidence({ maxheight: long }), ['maxheight=' + long]); assert.equal(texts({ maxheight: 'a\u202Eb\u0000c' })[0], H + ', nieodczytana wartość: „a b c”');
});
test('wartości nieliczbowe: default bez ostrzeżenia, lecz widoczne; below_default i no_indications', () => {
  for (const v of ['default', 'none', 'no_sign', 'unsigned']) for (const k of ['maxheight', 'maxwidth', 'maxweight']) { const r = run({ [k]: v }); assert.deepEqual([r.reasons, r.unvalued], [[], [k + '=' + v]]); }
  one({ maxheight: 'below_default' }, 2, 'height', 'Wysokość ograniczona fizycznie, bez podanej wartości (below_default)'); one({ maxheight: 'no_indications' }, 3, 'limit_other', 'Nie wiadomo, czy obowiązuje ograniczenie wysokości (no_indications)');
  assert.deepEqual(run({ maxheight: 'default', 'maxheight:conditional': '3 @ winter' }).reasons.map((r) => r.text), [H + '. Warunek: limit 3 m, zimą']);
});
test('czego nie ma w zakresie: width, DMC, nacisk osi, długość, :signed; brak zapytania o pojazd', () => {
  assert.deepEqual(rows({ width: '1.8', est_width: '1.5', maxweightrating: '3.5', maxaxleload: '2', maxlength: '6', 'maxheight:signed': 'no', 'source:maxheight': 'sign' }), []); assert.doesNotMatch(read(APP + 'road-check-rules.js'), /Twój pojazd|zmieści/);
});
test('inne pojazdy, pasy, dopiski i oznaczenie dla samochodu', () => {
  one({ 'maxweight:hgv': '12' }, 3, 'limit_other', 'Limit masy dla wybranych pojazdów (hgv): 12 t'); one({ 'maxheight:bus': 'x' }, 3, 'limit_other', 'Limit wysokości dla wybranych pojazdów (bus): „x”'); one({ 'maxheight:lanes': '2.5|3.5' }, 2, 'height', H + ' zależy od pasa: „2.5|3.5”'); assert.deepEqual([run({ 'maxheight:lanes': 'none||default' }).reasons, run({ 'maxheight:lanes': 'none||default' }).unvalued], [[], ['maxheight:lanes=none||default']]);
  for (const k of ['maxheight:foo', 'maxweight:physical', 'maxheight:forward:backward', 'maxheight:', 'maxheight:access']) one({ [k]: '2' }, 3, 'limit_other', 'Nierozpoznane oznaczenie limitu: ' + k + '=2');
  one({ maxweight: '3.5', 'maxweight:motorcar': '5' }, 2, 'weight', M + ': 5 t'); assert.deepEqual(rows({ 'maxweight:motorcar': '5', 'maxweight:conditional': '3 @ winter' }).map((r) => r.slice(0, 2)), [[2, 'weight'], [3, 'condition_general']]);
});
test('kierunek: zgodny wygrywa z ogólnym, przeciwny odpada tylko przy pewnym kierunku, nieustalony pokazuje wszystko', () => {
  const t = { maxheight: '4', 'maxheight:forward': '3', 'maxheight:backward': '2' }; assert.deepEqual([texts(t, F), texts(t, B)], [[H + ': 3 m'], [H + ': 2 m']]); assert.deepEqual([texts({ 'maxheight:backward': '2' }, F), texts({ 'maxheight:backward': '2' }, B)], [[], [H + ': 2 m']]);
  for (const e of [NONE, { forward: true }, { forward: true, traversability: 'none' }, { forward: true, traversability: 'backward' }, { forward: 'true', traversability: 'both' }]) assert.deepEqual(run(t, e).reasons.filter((r) => r.code === 'height').map((r) => r.text), [H + ': 4 m', H + ': 3 m' + FW, H + ': 2 m' + BW]);
  assert.deepEqual(texts({ 'maxheight:backward': 'zły' }, NONE), [H + ', nieodczytana wartość: „zły”' + BW]);
});
test('warunki: znane, nieznane, kilka, wyjątek przy limicie, kierunek; bez zegara', () => {
  one({ 'maxweight:conditional': '3.5 @ (Nov-Apr)' }, 2, 'weight', M + '. Warunek: limit 3,5 t, listopad–kwiecień'); one({ maxweight: '3.5', 'maxweight:conditional': 'none @ destination' }, 2, 'weight', M + ': 3,5 t. Warunek: bez tego limitu, dojazd do celu'); one({ 'maxweight:conditional': '9.2 @ (axles=2)' }, 2, 'weight', M + '. Warunek nierozpoznany: „9.2 @ (axles=2)”');
  one({ 'maxheight:conditional': '3 @ winter; 4 @ summer' }, 2, 'height', H + '. Warunek: limit 3 m, zimą; limit 4 m, latem'); one({ 'maxheight:backward:conditional': '3 @ winter' }, 2, 'height', H + '. Warunek: limit 3 m, zimą' + BW, NONE); assert.deepEqual(rows({ 'maxheight:backward:conditional': '3 @ winter' }, F), []); assert.doesNotMatch(read(APP + 'road-check-rules.js'), /new Date|Date\.now/);
});
test('bród: wartości, brak tagu, ford=no; głębokość tylko w danych technicznych', () => {
  one({ ford: 'yes', depth: '0.4', tidal: 'yes' }, 2, 'ford', 'Bród: przejazd przez wodę. Sprawdź warunki na miejscu'); assert.deepEqual(run({ ford: 'yes', depth: '0.4', tidal: 'yes' }).reasons[0].keys, ['ford', 'depth', 'tidal']);
  one({ ford: 'stepping_stones' }, 2, 'ford', 'Bród oznaczony jako przejście po kamieniach. Sprawdź, czy przejazd jest możliwy'); one({ ford: 'boat' }, 2, 'ford', 'Przeprawa oznaczona jako łódź. Sprawdź, czy przejazd jest możliwy'); one({ ford: 'toString' }, 2, 'ford', 'Nierozpoznane oznaczenie brodu: „toString”'); one({ 'ford:x': 'y' }, 2, 'ford', 'Nierozpoznane oznaczenie brodu: „ford:x=y”');
  assert.deepEqual([rows({ ford: 'no' }), rows({}), rows({ depth: '2' })], [[], [], []]); assert.ok(N.evidence({ highway: 'x', ford: 'no' }).includes('ford=no')); assert.deepEqual(rows({ ford: 'yes', smoothness: 'impassable', '4wd_only': 'yes' }).map((r) => r[1]), ['impassable', 'fourwd', 'ford']);
});

const line = (n) => Array.from({ length: n }, (_, i) => ({ lat: 59 + i / 1000, lon: 17 })), stage = (list, n = 1) => ({ stage: n, key: 's' + n, points: line(list.length + 1), edges: list.map(([id, e], i) => ({ id, from: i, to: i + 1, ...e })) });
const rep = (st, t) => N.report(st, Object.entries(t).map(([id, tags]) => ({ type: 'way', id: +id, tags })), S.roadRef);
// Klucze, których powód wymaga niezależnie od pola keys: wartość z komunikatu musi być w podstawie.
const NO_TAG = new Set(['missing', 'direction_conflict']);
test('ponad 20 istotnych kluczy: każda przyczyna ma pełną podstawę, nic nie jest ucięte', () => {
  const cond = 'no @ (' + 'Mo-Fr 07:00-09:00; '.repeat(12) + 'KONIEC)'; assert.ok(cond.length > 230 && cond.length <= 255);
  const t = { highway: 'track', motor_vehicle: 'no', 'motor_vehicle:conditional': cond, 'motor_vehicle:lanes': 'yes|no', oneway: 'yes', 'oneway:conditional': 'no @ winter', smoothness: 'impassable', '4wd_only': 'yes', seasonal: 'winter', barrier: 'gate', ford: 'yes', depth: '0.4', maxheight: '2.8', 'maxheight:physical': '2.6', maxwidth: '2', 'maxwidth:lanes': '2|3', maxweight: '3.5', 'maxweight:conditional': 'none @ destination', 'maxweight:hgv': '12', ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['access:x' + i, 'v' + i])) };
  const r = rep([stage([[1, { forward: false, traversability: 'forward' }]])], { 1: t }), want = { forbidden: ['motor_vehicle=no', 'motor_vehicle:conditional=' + cond], against: ['oneway=yes'], impassable: ['smoothness=impassable'], fourwd: ['4wd_only=yes'], seasonal: ['seasonal=winter'], barrier: ['barrier=gate'], ford: ['ford=yes', 'depth=0.4'], weight: ['maxweight=3.5', 'maxweight:conditional=none @ destination'], lanes: ['motor_vehicle:lanes=yes|no'], oneway_condition: ['oneway:conditional=no @ winter'], track: ['highway=track', 'motor_vehicle=no'] };
  for (const [code, basis] of Object.entries(want)) { const g = r.groups.filter((x) => x.code === code); assert.equal(g.length, 1, code); assert.deepEqual(g[0].places[0].ways[0].basis, basis, code); }
  for (const g of r.groups) { const w = g.places[0].ways[0], all = [...w.basis, ...w.rest]; assert.equal(new Set(all).size, all.length); assert.equal(all.length, Object.keys(t).length, g.code); for (const [k, v] of Object.entries(t)) assert.ok(all.includes(k + '=' + v), k); }
  assert.deepEqual([r.places, r.byPriority[1], r.byPriority[2]], [1, 1, 1], 'kilka przyczyn = jedno miejsce');
});
test('losowo: powody E1.1 bez zmian po dodaniu tagów E1.2; każdy powód raz na liście z pełną podstawą; miejsca = niezależne liczenie', () => {
  let seed = 12; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; }, pick = (a) => a[rnd(a.length)];
  const OLD = { highway: ['primary', 'track', 'footway', 'motorway', 'foo'], access: ['no', 'yes', 'x', 'destination'], motor_vehicle: ['yes', 'private'], 'motor_vehicle:backward': ['no'], 'motorcar:conditional': ['no @ winter', '?'], 'access:conditional': ['yes @ summer'], oneway: ['yes', '-1', 'no', 'zz'], 'oneway:motorcar': ['no'], 'oneway:conditional': ['yes @ winter'], barrier: ['gate'], smoothness: ['impassable'], seasonal: ['yes'], 'vehicle:lanes': ['no|no'] };
  const V = ['2.8', 'default', 'zły', '3500', 'below_default', 'no_indications'], NEW = { maxheight: V, 'maxheight:physical': V, 'maxheight:forward': V, 'maxheight:backward': V, maxwidth: V, maxweight: V, 'maxweight:conditional': ['3 @ winter', '?'], 'maxweight:hgv': V, 'maxheight:foo': ['1'], ford: ['yes', 'no', 'q'], depth: ['1'] }, E = [NONE, F, B, { forward: true, traversability: 'forward' }, { forward: false, traversability: 'forward' }], FRESH = new Set(['ford', 'height', 'width', 'weight', 'limit_value', 'limit_other']);
  const make = (K, n) => Object.fromEntries(Object.keys(K).filter(() => rnd(n) === 0).map((k) => [k, pick(K[k])]));
  for (let i = 0; i < 4000; i++) {
    const old = { highway: pick(OLD.highway), ...make(OLD, 4) }, e = pick(E), show = (x) => JSON.stringify(x.reasons.filter((r) => !FRESH.has(r.code))); assert.equal(show(N.assess({ ...old, ...make(NEW, 3) }, e)), show(N.assess(old, e)));
    const t = Object.fromEntries([1, 2, 3, 4, 5].map((k) => [k, { highway: pick(OLD.highway), ...make(OLD, 6), ...make(NEW, 6) }])), st = [1, 2].map((n) => stage(Array.from({ length: 1 + rnd(8) }, () => [1 + rnd(5), pick(E)]), n)), r = rep(st, t); let warn = 0, inGroups = 0;
    for (const s of st) for (const e of s.edges) for (const x of N.assess(t[e.id], e).reasons) {
      warn++; if (!NO_TAG.has(x.code)) assert.ok(x.keys.length, x.code + JSON.stringify(t[e.id]));
      const hit = r.groups.filter((g) => g.stage === s.stage && g.code === x.code && g.text === x.text).flatMap((g) => g.places).filter((p) => p.from <= e.from && p.to >= e.to).flatMap((p) => p.ways).filter((w) => w.id === e.id && w.forward === (e.forward) && w.traversability === e.traversability); assert.equal(hit.length, 1); assert.deepEqual(hit[0].basis, x.keys.map((k) => k + '=' + t[e.id][k]));
    }
    for (const g of r.groups) for (const p of g.places) inGroups += p.to - p.from; assert.equal(inGroups, warn);
    const count = (p) => st.reduce((n, s) => { let on = false; for (const e of s.edges) { const h = N.assess(t[e.id], e).reasons.some((x) => p.includes(x.priority)); if (h && !on) n++; on = h; } return n; }, 0); assert.deepEqual([r.places, r.byPriority], [count([1, 2, 3]), { 1: count([1]), 2: count([2]), 3: count([3]), 4: count([4]) }]);
  }
});
test('losowo: żaden tag limitu nie znika po cichu; pominięcie tylko dla kierunku przeciwnego, :signed i wartości mniej szczegółowej', () => {
  const K = ['maxheight', 'maxwidth', 'maxweight'], X = ['', ':forward', ':backward', ':physical', ':motorcar', ':hgv', ':lanes', ':conditional', ':forward:conditional', ':foo', ':hgv:forward'], V = ['2', 'zły', 'default', '3500', '2 @ winter', 'no_indications'];
  for (const k of K) for (const x of X) for (const v of V) for (const e of [NONE, F, B]) { const key = k + x, r = run({ [key]: v }, e), seen = r.reasons.some((y) => y.keys.includes(key)) || r.unvalued.includes(key + '=' + v), opposite = e === F && x.includes('backward') || e === B && x.includes('forward'); assert.equal(seen, !opposite, key + '=' + v); }
});
test('zakres w tekstach: punkty niesprawdzone, brak zbyt szerokich zapewnień; wiersz wartości bez limitu', () => {
  const planner = read(APP + 'planner.html'), rules = read(APP + 'road-check-rules.js'); assert.match(N.COVERAGE, /^Nie sprawdzono obiektów zapisanych jako punkty/); assert.equal(planner.split('N.COVERAGE').length, 2); assert.ok(planner.includes('Nie są sprawdzane obiekty zapisane jako punkty (część brodów, szlabany, bramki wysokości), DMC, nacisk osi, długość, szerokość jezdni, NVDB i STFS.')); assert.ok(!planner.includes('brody i wymiary pojazdu nie są jeszcze sprawdzane')); for (const x of ['wszystkie brody', 'ograniczeń w danych OSM']) assert.ok(!(planner + rules).toLowerCase().includes(x), x);
  const r = rep([stage([[1, F], [2, F], [1, F]])], { 1: { highway: 'primary', maxheight: 'default' }, 2: { highway: 'primary', maxheight: 'default', maxweight: 'none' } }); assert.deepEqual([r.unvalued, r.attention], [[{ tag: 'maxheight=default', roads: 2 }, { tag: 'maxweight=none', roads: 1 }], 0]); assert.equal(N.summary(r, false), 'Na sprawdzonych drogach nie wykryto ograniczeń w sprawdzanych oznaczeniach OSM.');
  for (const f of ['planner.html', 'index.html', 'road-check-rules.js']) assert.equal(read(APP + f), read('docs/' + APP + f), f);
});
