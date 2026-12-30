// NAV-02C.4: gest dwoma palcami nie wychodzi poza zakres zoomu na żadnej mapie.
// Uruchomienie: node --test scripts/nav02c4_zoom_limit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const APP = 'staging-account-edit-preview-20261204/', read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
for (const f of ['index.html', 'planner.html']) test(f + ': jedna mapa, bez „odbicia” przy granicy zoomu; kopia docs/ identyczna', () => {
  const s = read(APP + f), m = s.match(/L\.map\('map',\{([^}]*)\}\)/g) || []; assert.equal(m.length, 1); assert.match(m[0], /bounceAtZoomLimits:false/); assert.equal(s, read('docs/' + APP + f));
});
test('nawigacja nadal zapisuje i przywraca ustawienie mapy; nowa wersja adresu planera', () => {
  const p = read(APP + 'planner.html'); assert.ok(p.includes('NAV.bounce=map.options.bounceAtZoomLimits;map.options.bounceAtZoomLimits=false;') && p.includes('map.options.bounceAtZoomLimits=NAV.bounce')); assert.ok(read(APP + 'index.html').includes('graphite&amp;v=20261230-roadcheck01"'));
});
