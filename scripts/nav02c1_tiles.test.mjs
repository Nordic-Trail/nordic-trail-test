// NAV-02C.1: doczytywanie kafli z wyprzedzeniem (nav-tiles.js) — logika i integracja.
// Uruchomienie: node --test scripts/nav02c1_tiles.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/';
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const T = require('../' + APP + 'nav-tiles.js'), planner = read(APP + 'planner.html'), src = read(APP + 'nav-tiles.js');
const drive = (l, vx, vy, s, z = 19, t0 = 0) => { let due = 0; for (let i = 1; i <= s * 60; i++) if (l.pan(vx / 60, vy / 60, t0 + i * 1000 / 60, z)) due++; return due; };
// Minimalna makieta mapy i warstwy z zachowaniem Leaflet 1.9: zakres kafli z prostokąta, dodawanie brakujących.
function fake({ w = 390, h = 844, version = '1.9.4' } = {}) {
  const P = (x, y) => ({ x, y, subtract: ([a, b]) => P(x - a, y - b), add: ([a, b]) => P(x + a, y + b) });
  const L = { version, point: P, bounds: (a, b) => ({ min: a, max: b, getCenter: () => P((a.x + b.x) / 2, (a.y + b.y) / 2) }) }, d = Math.ceil(Math.hypot(w, h)) + 2, m = { c: P(100000, 100000), zoom: 19 };
  const map = { getZoom: () => m.zoom, getCenter: () => m.c, getContainer: () => ({ clientWidth: w, clientHeight: h }), _animatingZoom: false };
  class Layer { constructor() { this._tiles = {}; this._tileZoom = 19; this.updates = 0; } getTileSize() { return P(256, 256); } _tileCoordsToKey(c) { return c.x + ':' + c.y; } _isValidTile() { return true; }
    _getTiledPixelBounds(c) { return L.bounds(P(c.x - d / 2, c.y - d / 2), P(c.x + d / 2, c.y + d / 2)); } _pxBoundsToTileRange(b) { return { min: P(Math.floor(b.min.x / 256), Math.floor(b.min.y / 256)), max: P(Math.ceil(b.max.x / 256) - 1, Math.ceil(b.max.y / 256) - 1) }; }
    _update() { this.updates++; const r = this._pxBoundsToTileRange(this._getTiledPixelBounds(m.c)); for (let y = r.min.y; y <= r.max.y; y++) for (let x = r.min.x; x <= r.max.x; x++) { const p = P(x, y); p.z = 19; if (this._isValidTile(p)) this._tiles[x + ':' + y] = 1; } } }
  const layer = new Layer(); return { L, map, layer, m, P, r: Math.hypot(w, h) / 2 };
}
test('wyprzedzenie: w kierunku ruchu, droga z 1,5 s, najwyżej 256 px; zerowane przez reset()', () => {
  const l = T.createLead(); drive(l, 100, 0, 4); let a = l.ahead(); assert.ok(Math.abs(a.x - 150) < 2 && Math.abs(a.y) < 1e-9, JSON.stringify(a)); drive(l, 0, -600, 5, 19, 4000); a = l.ahead(); assert.ok(Math.abs(Math.hypot(a.x, a.y) - 256) < 1e-6 && a.y < -255); l.reset(); assert.deepEqual(l.ahead(), { x: 0, y: 0 });
});
test('sprawdzenie kafli co 32 px, nie co klatkę; zapas większy niż krok; zmiana zoomu przelicza prędkość', () => {
  assert.ok(T.CONFIG.marginPx - T.CONFIG.stepPx >= 256 / 16); const l = T.createLead(); const n = drive(l, 164, 0, 10); assert.ok(n >= 45 && n <= 52, 'sprawdzeń w 10 s: ' + n); const v = l.ahead().x; l.pan(0, 0, 10000, 18); assert.ok(Math.abs(l.ahead().x - v / 2) < 1, 'zoom − 1 = połowa prędkości w px'); assert.equal(l.pan(NaN, 0, 1), false);
});
test('każdy punkt widoczny przy dowolnym obrocie ma kafel podczas ciągłej jazdy w dowolnym kierunku', () => {
  for (const deg of [0, 30, 57, 135, 250]) for (const v of [23, 91, 164]) { const f = fake(), t = T.createTiles({ map: f.map, layer: f.layer, L: f.L }), a = deg * Math.PI / 180; assert.equal(t.enable(), true); f.layer._update(); const u0 = f.layer.updates;
    for (let i = 1; i <= 600; i++) { const dx = v * Math.cos(a) / 60, dy = v * Math.sin(a) / 60; f.m.c = f.P(f.m.c.x + dx, f.m.c.y + dy); t.pan(dx, dy, i * 1000 / 60); if (i % 5) continue; for (let k = 0; k < 24; k++) { const q = k * Math.PI / 12, x = f.m.c.x + f.r * Math.cos(q), y = f.m.c.y + f.r * Math.sin(q); assert.ok(f.layer._tiles[Math.floor(x / 256) + ':' + Math.floor(y / 256)], [deg, v, i, k].join()); } }
    assert.ok(f.layer.updates - u0 < 45, 'aktualizacje warstwy w 10 s: ' + (f.layer.updates - u0)); }
});
test('kafle niewidoczne przy żadnym obrocie są pomijane: mniej niż pełny kwadrat z tym samym zapasem', () => {
  const f = fake(), t = T.createTiles({ map: f.map, layer: f.layer, L: f.L }); t.enable(); f.layer._update(); const r = f.layer._pxBoundsToTileRange(f.layer._getTiledPixelBounds(f.m.c)), all = (r.max.x - r.min.x + 1) * (r.max.y - r.min.y + 1); assert.ok(Object.keys(f.layer._tiles).length < all);
  assert.equal(T.tileDistance(0, 0, 256, { x: 100, y: 100 }, { x: 0, y: 0 }), 0); assert.equal(T.tileDistance(0, 0, 256, { x: 356, y: 100 }, { x: 0, y: 0 }), 100); assert.equal(T.tileDistance(0, 0, 256, { x: 356, y: 100 }, { x: -200, y: 0 }), 0);
});
test('destroy() zdejmuje zmianę z warstwy; inna wersja Leaflet lub błąd = dotychczasowe doczytywanie', () => {
  const f = fake(), t = T.createTiles({ map: f.map, layer: f.layer, L: f.L }); t.enable(); assert.ok(Object.hasOwn(f.layer, '_getTiledPixelBounds')); t.destroy(); assert.ok(!Object.hasOwn(f.layer, '_getTiledPixelBounds') && !Object.hasOwn(f.layer, '_isValidTile'));
  const g = fake({ version: '2.0.0' }), u = T.createTiles({ map: g.map, layer: g.layer, L: g.L }); assert.equal(u.enable(), false); u.pan(500, 0, 1); assert.equal(g.layer.updates, 0); assert.equal(T.createTiles({ map: g.map, layer: null, L: g.L }).enable(), false);
  const e = fake(), x = T.createTiles({ map: e.map, layer: e.layer, L: e.L }); x.enable(); e.layer._update = () => { throw Error('test'); }; x.pan(40, 0, 1); assert.deepEqual([x.info().active, x.info().failed, Object.hasOwn(e.layer, '_isValidTile')], [false, true, false]);
});
test('integracja: kafle oddzielone od moveend i znaczników; progi moveend bez zmian; kopia docs/', () => {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''); assert.doesNotMatch(code, /moveend|\.fire\(|drawMarkers|localStorage|fetch|console\.|geolocation|\blat\b|\blon\b/);
  assert.ok(planner.includes('if(NAV.panAcc>=128||now-NAV.lastMoveEnd>=1000)navMoveEnd(now);')); assert.equal((planner.match(/NAV\.tiles\.pan\(/g) || []).length, 1); assert.ok(planner.includes('if(NAV.tiles){NAV.tiles.destroy();NAV.tiles=null;}'));
  assert.ok(planner.includes('<script src="./nav-tiles.js?v=20261225-nav02c1"></script>')); assert.equal(read(APP + 'nav-tiles.js'), read('docs/' + APP + 'nav-tiles.js'));
});
