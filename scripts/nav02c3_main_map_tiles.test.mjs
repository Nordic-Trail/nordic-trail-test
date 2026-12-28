// NAV-02C.3: mapa główna zamawia kafle podczas gestu (co najwyżej 200 ms), tak samo jak planer.
// Uruchomienie: node --test scripts/nav02c3_main_map_tiles.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const APP = 'staging-account-edit-preview-20261204/', read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), index = read(APP + 'index.html'), planner = read(APP + 'planner.html');
const options = (s) => { const m = s.match(/tileLayer\(L,'[^']+',\{([\s\S]*?)\}\)\.addTo\(map\)/); assert.ok(m); return m[1]; };
test('jedna warstwa kafli mapy głównej z tymi samymi ustawieniami doczytywania co planer', () => {
  assert.equal((index.match(/\.tileLayer\(L,/g) || []).length, 1);
  for (const s of [index, planner]) { const o = options(s); assert.match(o, /updateWhenIdle:false/); assert.match(o, /updateInterval:200\b/); assert.match(o, /maxZoom:19/); assert.match(o, /© <a [^>]+>OpenStreetMap contributors<\/a> · <a [^>]+>Popraw mapę<\/a>/); }
});
test('punkty i grupy OSM nie są przerysowywane podczas ruchu; kopia docs/ identyczna', () => {
  assert.doesNotMatch(index, /map\.on\('(?:[^']*\s)?move(?:\s[^']*)?'/); assert.ok(index.includes("map.on('zoomend',renderOsmClusters);")); assert.equal(index, read('docs/' + APP + 'index.html'));
});
