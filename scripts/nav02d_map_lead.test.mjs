// NAV-02D: krótkie wyprzedzenie kafli w kierunku ruchu (map-lead.js) — logika i integracja.
// Uruchomienie: node --test scripts/nav02d_map_lead.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/', read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const M = require('../' + APP + 'map-lead.js'), src = read(APP + 'map-lead.js'), index = read(APP + 'index.html'), planner = read(APP + 'planner.html');
const swipe = (m, vx, vy, ms, t0 = 0, x0 = 0, y0 = 0) => { let t = t0; for (; t <= t0 + ms; t += 16) m.move(x0 + vx * (t - t0) / 1000, y0 + vy * (t - t0) / 1000, t); return t - 16; };
test('wyprzedzenie: kierunek ruchu, droga z 200 ms, najwyżej pół kafla', () => {
  let m = M.createMotion(), t = swipe(m, 500, 0, 600), a = m.ahead(t); assert.ok(Math.abs(a.x - 100) < 3 && a.y === 0, JSON.stringify(a)); m = M.createMotion(); t = swipe(m, -3000, 3000, 400); a = m.ahead(t); assert.ok(Math.abs(Math.hypot(a.x, a.y) - 128) < 1e-6 && a.x < 0 && a.y > 0);
});
test('bez ruchu, po przerwie, po przeskoku i po reset(): zero wyprzedzenia', () => {
  const m = M.createMotion(), zero = { x: 0, y: 0 }; assert.deepEqual(m.ahead(0), zero); m.move(0, 0, 0); assert.deepEqual(m.ahead(5), zero, 'jeden pomiar'); const t = swipe(m, 1000, 0, 300, 10); assert.ok(m.ahead(t + 300).x > 120, 'przerwa między ruchami palca'); assert.deepEqual(m.ahead(t + 400), zero);
  m.move(99999, 0, t + 16); assert.deepEqual(m.ahead(t + 16), zero, 'przeskok widoku'); swipe(m, 1000, 0, 300, t + 100, 99999); m.reset(); assert.deepEqual(m.ahead(t + 400), zero); m.move(NaN, 0, 1); assert.deepEqual(m.ahead(2), zero);
});
test('zmiana kierunku: wyprzedzenie odwraca się w ok. 0,1 s; wolny ruch daje małe wyprzedzenie', () => {
  const m = M.createMotion(); let t = swipe(m, 800, 0, 300); t = swipe(m, -800, 0, 100, t + 16, 240); assert.ok(m.ahead(t).x < 0); const s = M.createMotion(); t = swipe(s, 60, 0, 500); assert.ok(s.ahead(t).x < 20);
});
// Makieta Leaflet 1.9: tylko używane metody.
function lib(version = '1.9.4') {
  const pt = (x, y) => ({ x, y, add: ([a, b]) => pt(x + a, y + b) }), calls = [];
  class TileLayer { constructor(u, o) { this.url = u; this.options = o; this._tileZoom = 17; } getEvents() { return { move() { calls.push('move'); }, viewreset: this._resetView }; } _resetView() { calls.push('reset'); } _getTiledPixelBounds() { return { min: pt(0, 0), max: pt(390, 844) }; }
    static extend(p) { const C = class extends this {}; Object.assign(C.prototype, p); return C; } }
  return { version, TileLayer, calls, tileLayer: (u, o) => ({ plain: true, u, o }), bounds: (min, max) => ({ min, max }), pt };
}
test('warstwa: najpierw prędkość, potem doczytywanie; bierna w nawigacji, przy zmianie zoomu i po niej', () => {
  const L = lib(), l = M.tileLayer(L, 'u', { a: 1 }); assert.deepEqual([l.url, l.options.a, l.plain], ['u', 1, undefined]); let x = 0; const map = { _animatingZoom: false, getZoom: () => 17, containerPointToLayerPoint: () => ({ x, y: 0 }) }; l._map = map; const ev = l.getEvents(); const real = performance.now; let now = 0; performance.now = () => now;
  try { for (; now < 200; now += 16) { x = now; ev.move.call(l, {}); } const b = l._getTiledPixelBounds(); assert.ok(b.max.x > 505 && b.max.x <= 518 && b.min.x === 0 && b.min.y === 0 && b.max.y === 844); map.getZoom = () => 17.4; assert.equal(l._getTiledPixelBounds().max.x, 390); map.getZoom = () => 17;
    l._getTiledPixelBounds = function (c) { return Object.getPrototypeOf(l)._getTiledPixelBounds.call(this, c); }; assert.equal(l._getTiledPixelBounds().max.x, 390, 'nawigacja'); delete l._getTiledPixelBounds; assert.ok(l._getTiledPixelBounds().max.x > 505); l._resetView(); assert.equal(l._getTiledPixelBounds().max.x, 390); } finally { performance.now = real; }
  assert.ok(L.calls.filter((c) => c === 'move').length > 10 && L.calls.includes('reset'));
});
test('integracja: obie mapy, zwykła warstwa jako zabezpieczenie, granice zoomu i odstęp bez zmian, kopie docs/', () => {
  for (const s of [index, planner]) { assert.ok(s.includes('<script src="./map-lead.js?v=20261225-nav02d"></script>')); assert.match(s, /\(window\.NordicMapLead\|\|\{tileLayer:\(l,u,o\)=>l\.tileLayer\(u,o\)\}\)\.tileLayer\(L,/); assert.match(s, /bounceAtZoomLimits:false/); assert.match(s, /updateInterval:200\b/); assert.doesNotMatch(s, /keepBuffer/); }
  assert.ok(index.indexOf('map-lead.js') > index.indexOf('leaflet.js') && index.indexOf('map-lead.js') < index.indexOf("map=L.map('map'")); for (const f of ['map-lead.js', 'index.html', 'planner.html']) assert.equal(read(APP + f), read('docs/' + APP + f), f);
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''); assert.doesNotMatch(code, /localStorage|fetch|console\.|geolocation|\.fire\(|drawMarkers|\blat\b|\blon\b/);
});
test('inna wersja Leaflet lub brak metod: zwykła warstwa', async () => {
  const url = new URL('../' + APP + 'map-lead.js', import.meta.url), fresh = () => { delete require.cache[require.resolve(url.pathname)]; return require(url.pathname); }; assert.equal(fresh().tileLayer(lib('2.0.0'), 'u', {}).plain, true); const L = lib(); L.TileLayer = undefined; assert.equal(fresh().tileLayer(L, 'u', {}).plain, true);
});
