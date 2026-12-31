// NAV-02C.2: kafle planera zamawiane podczas gestu (co najwyżej 200 ms).
// Uruchomienie: node --test scripts/nav02c2_gesture_tiles.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const APP = 'staging-account-edit-preview-20261204/', read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), planner = read(APP + 'planner.html');
test('warstwa kafli planera: doczytywanie podczas ruchu mapy, najwyżej co 200 ms', () => {
  const m = planner.match(/baseTiles=[^\n]*tileLayer\(L,[^,]+,\{([\s\S]*?)\}\)\.addTo\(map\)/); assert.ok(m); assert.match(m[1], /updateWhenIdle:false/); assert.match(m[1], /updateInterval:200\b/); assert.match(m[1], /maxZoom:19/); assert.equal((planner.match(/\.tileLayer\(L,/g) || []).length, 1);
});
test('gest nie przerysowuje znaczników ani trasy: nadal tylko moveend / zoomend; doczytywanie podążania bez zmian', () => {
  assert.ok(planner.includes("map.on('zoomend moveend',drawMarkers);")); assert.doesNotMatch(planner, /map\.on\('[^']*\bmove\b[^']*',\s*drawMarkers/); assert.ok(planner.includes('if(NAV.panAcc>=128||now-NAV.lastMoveEnd>=1000)navMoveEnd(now);')); assert.equal((planner.match(/NAV\.tiles\.pan\(/g) || []).length, 1);
});
test('kopia docs/ i numer wersji adresu planera', () => {
  for (const f of ['planner.html', 'index.html']) assert.equal(read(APP + f), read('docs/' + APP + f), f); assert.ok(read(APP + 'index.html').includes('graphite&amp;v=20261231-roadcheck02"'));
});
