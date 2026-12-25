// NAV-02C: wygląd znacznika pozycji, zapis wyboru, rodzaj odcinka i integracja z planerem.
// Uruchomienie: node --test scripts/nav02c_marker.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/';
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const K = require('../' + APP + 'nav-marker.js'), U = require('../' + APP + 'nav-ui.js');
const planner = read(APP + 'planner.html'), index = read(APP + 'index.html'), src = read(APP + 'nav-marker.js');
const mem = (init = {}) => { const m = { ...init }; return { m, get: () => ({ getItem: (k) => m[k] ?? null, setItem: (k, v) => { m[k] = String(v); } }) }; };
const fix = (k, mode, n = 1, x = {}) => { for (let i = 0; i < n; i++) k.fix({ mode, ...x }); return k.get(); };

test('domyślnie jasnoniebieska strzałka; uszkodzony zapis nie blokuje i nie wprowadza obcych wartości', () => {
  assert.deepEqual(K.createStore(mem().get).get(), { symbol: 'arrow', color: 'blue' });
  for (const [raw, want] of [['{', { symbol: 'arrow', color: 'blue' }], ['null', { symbol: 'arrow', color: 'blue' }], ['{"symbol":"tank","color":"red"}', { symbol: 'arrow', color: 'red' }],
    ['{"symbol":"car","color":"__proto__"}', { symbol: 'car', color: 'blue' }], ['{"symbol":"car","color":"<b>"}', { symbol: 'car', color: 'blue' }]]) assert.deepEqual(K.createStore(mem({ [K.STORAGE_KEY]: raw }).get).get(), want, raw);
});
test('zapis: tylko symbol i kolor; ponowne otwarcie odczytuje wybór; zmiana z innej karty po refresh()', () => {
  const s = mem(), a = K.createStore(s.get); assert.equal(a.save({ symbol: 'car', color: 'red', lat: 59.3, extra: 1 }), true);
  assert.deepEqual(s.m, { [K.STORAGE_KEY]: '{"symbol":"car","color":"red"}' }); const b = K.createStore(s.get); assert.deepEqual(b.get(), { symbol: 'car', color: 'red' });
  a.save({ symbol: 'arrow', color: 'white' }); assert.equal(b.get().symbol, 'car'); assert.deepEqual(b.refresh(), { symbol: 'arrow', color: 'white' });
});
test('niedostępna pamięć (odczyt i zapis rzucają wyjątek): wybór działa do zamknięcia strony', () => {
  const s = K.createStore(() => { throw Error('SecurityError'); }); assert.equal(s.save({ symbol: 'car', color: 'white' }), false);
  assert.deepEqual(s.refresh(), { symbol: 'car', color: 'white' });
});
test('samochód → pieszo → samochód: strzałka na marszu, wybór i kolor zachowane', () => {
  const choice = K.clean({ symbol: 'car', color: 'red' }), k = K.createKind('drive'), see = () => K.key(K.shown(choice, k.get()));
  assert.equal(see(), 'car-red'); fix(k, 'walk', 2); assert.equal(see(), 'car-red', 'dwa pomiary nie wystarczą'); fix(k, 'walk'); assert.equal(see(), 'arrow'); fix(k, 'drive', 3); assert.equal(see(), 'car-red');
  assert.equal(K.key(K.shown({ symbol: 'arrow', color: 'red' }, 'drive')), 'arrow');
});
test('rodzaj odcinka: prędkość bez znaczenia, brak trybu i pomiar nieaktualny niczego nie zmieniają', () => {
  const k = K.createKind('drive'); assert.equal(fix(k, 'drive', 60, { speed: 0 }), 'drive', 'postój na parkingu'); assert.equal(fix(k, null, 60, { speed: 1.2 }), 'drive', 'poza trasą');
  assert.equal(fix(k, 'walk', 5, { aged: true }), 'drive'); assert.equal(fix(k, 'walk', 5, { stale: true }), 'drive'); fix(k, 'walk', 2); fix(k, 'drive'); assert.equal(fix(k, 'walk', 2), 'drive', 'liczą się kolejne pomiary');
  assert.equal(K.createKind('walk').get(), 'walk'); assert.equal(K.createKind('none').get(), 'drive');
});
test('grafika: kształt strzałki bez zmian, kolory i obrysy z ustaleń, trzy kolory samochodu', () => {
  const a = K.svg({ symbol: 'arrow' }); assert.equal((a.match(/M12 1\.4 21\.6 21 12 16\.9 2\.4 21Z/g) || []).length, 2); assert.ok(a.includes('fill="#70D5FF" stroke="#252934"') && a.includes('fill="#ffffff" stroke="#ffffff"'));
  assert.deepEqual(Object.keys(K.COLORS), ['blue', 'red', 'white']); const cars = Object.keys(K.COLORS).map((color) => K.svg({ symbol: 'car', color })); assert.equal(new Set(cars).size, 3);
  for (const c of cars) assert.ok(c.includes('viewBox="-22 -22 44 44"') && c.includes('stroke="#252934"') && c.includes('fill="#ffffff" stroke="#ffffff"')); // środek rysunku (0,0) = kotwica
  for (const c of Object.values(K.COLORS)) assert.match(c.body + c.roof + c.edge, /^(#[0-9A-F]{6}){3}$/i);
});
test('zoom: start 17, maksimum 19, „Wróć” zachowuje 17–19', () => {
  assert.deepEqual([U.UI_CONFIG.followStartZoom, U.UI_CONFIG.followMaxZoom], [17, 19]); for (const z of [17, 18, 19]) assert.equal(U.followZoom(z), z);
});
test('integracja: jedna warstwa i stała kotwica, stan znacznika nie wpływa na pozycję, kopie docs/ i wersje', () => {
  assert.ok(planner.includes("iconSize:[48,48],iconAnchor:[24,24]")); assert.equal((planner.match(/NAV\.arrow=L\.marker\(/g) || []).length, 1); assert.equal((planner.match(/navMarkSync\(\);/g) || []).length, 1);
  assert.ok(planner.includes('<script src="./nav-marker.js?v=20261225-nav02c"></script>')); assert.ok(index.includes('id="nt-marker-btn"') && index.includes('if(!markerClose())hidePlanner();'));
  for (const f of ['nav-marker.js', 'nav-ui.js', 'nav-ui.css', 'nav-motion.js', 'planner.html', 'index.html']) assert.equal(read(APP + f), read('docs/' + APP + f), f);
});
test('prywatność: jeden zapis (symbol i kolor), bez sieci, logów, współrzędnych i słowa „śledzenie”', () => {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''); assert.equal((code.match(/setItem/g) || []).length, 1);
  assert.doesNotMatch(code, /fetch|XMLHttpRequest|sendBeacon|WebSocket|console\.|sessionStorage|indexedDB|postMessage|geolocation|latitude|\blat\b|\blon\b/i); assert.doesNotMatch(src.toLowerCase(), /śledz|tracking/);
});
