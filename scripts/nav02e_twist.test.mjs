// NAV-02E: obrót mapy dwoma palcami — logika bez przeglądarki.
// Uruchomienie: node --test scripts/nav02e_twist.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/';
const O = require('../' + APP + 'nav-orientation.js'), M = require('../' + APP + 'nav-motion.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const pts = (deg, r = 80) => { const a = deg * Math.PI / 180; return [{ x: 200 - r * Math.cos(a), y: 400 - r * Math.sin(a) }, { x: 200 + r * Math.cos(a), y: 400 + r * Math.sin(a) }]; };
const mem = (v) => { let s = v ? JSON.stringify(v) : null; return { getItem: () => s, setItem: (_, x) => { s = x; }, get: () => s && JSON.parse(s) }; };
const make = (mode, saved) => { const st = mem(saved); return { st, o: O.createOrientation({ motion: M.createMotion(), mode, store: O.createStore(() => st) }) }; };
const K = Math.cos(59 * Math.PI / 180), MPD = 111194.93;
function runner(o, mode) {
  let t = 1000, lat = 59, lon = 17; const v = mode === 'walk' ? 1.5 : 14;
  return {
    go(n, h, speed = v) { for (let i = 0; i < n; i++) { const a = h * Math.PI / 180; lat += speed * Math.cos(a) / MPD; lon += speed * Math.sin(a) / (MPD * K); o.fix({ lat, lon, accuracy: 5, heading: h, speed, timestamp: t, mode }, t); this.frames(1000); } },
    frames(ms, ctx = {}) { for (const e = t + ms; t < e;) { t += 20; o.frame(t, { following: !o.manual(), held: false, ...ctx }); } },
  };
}
const near = (a, b, e = 6) => assert.ok(Math.abs(O.angleDiff(a, b)) <= e, a + ' zamiast ' + b);

test('próg 10°: przed nim brak obrotu, po nim start bez skoku i znak zgodny z zegarem', () => {
  const w = O.createTwist(); w.start(...pts(0));
  for (let d = 1; d < 10; d++) assert.equal(w.move(...pts(d)), null);
  const r = w.move(...pts(11)); assert.equal(r.first, true); assert.ok(Math.abs(r.deg - 1) < 1e-6);
  const q = w.move(...pts(40)); assert.equal(q.first, false); assert.ok(Math.abs(q.deg - 30) < 1e-6);
  assert.ok(Math.abs(w.move(...pts(0)).deg + 10) < 1e-6, 'po starcie bez progu w drugą stronę');
});
test('obrót w lewo i przez ±180° bez przeskoku', () => {
  const w = O.createTwist(); w.start(...pts(170)); let r; for (let d = 170; d <= 380; d += 5) r = w.move(...pts(d)) || r; assert.ok(Math.abs(r.deg - 200) < 1e-6);
  w.start(...pts(0)); for (let d = 0; d >= -50; d -= 5) r = w.move(...pts(d)); assert.ok(Math.abs(r.deg + 40) < 1e-6);
});
test('zwykłe przybliżanie z lekkim skrętem 18° nie obraca mapy; 25° już tak', () => {
  const w = O.createTwist(); w.start(...pts(0, 60)); for (let i = 1; i <= 18; i++) assert.equal(w.move(...pts(i * .5, 60 + i * 4)), null);
  for (let d = 10; d <= 18; d++) assert.equal(w.move(...pts(d, 132)), null);
  assert.ok(w.move(...pts(25, 132)).first);
});
test('palce zbyt blisko siebie i zakończony gest nie dają obrotu', () => {
  const w = O.createTwist(); w.start(...pts(0, 10)); assert.equal(w.move(...pts(90, 10)), null);
  w.start(...pts(0)); w.end(); assert.equal(w.move(...pts(60)), null);
});
for (const mode of ['drive', 'walk']) {
  test(mode + ': ręczny kąt nie zmienia się od GPS, także po skręcie i utracie sygnału; „Wróć” przywraca orientację', () => {
    const { o, st } = make(mode, { drive: 'heading', walk: 'heading' }), r = runner(o, mode); r.go(6, 90); near(o.bearing(), 90);
    o.turnTo(-40); assert.equal(o.bearing(), 320); assert.equal(o.view(), 'manual');
    r.go(8, 180); o.interrupt(); r.go(6, 180); assert.equal(o.bearing(), 320);
    assert.equal(o.release(), true); r.frames(5000); near(o.bearing(), 180); assert.equal(o.view(), 'heading');
    assert.deepEqual(st.get(), { drive: 'heading', walk: 'heading' });
  });
  test(mode + ': „Wróć” na postoju — ostatni znany kierunek, bez czekania na ruszenie', () => {
    const { o } = make(mode, { drive: 'heading', walk: 'heading' }), r = runner(o, mode); r.go(6, 90); o.turnTo(10); r.go(12, 200); r.go(3, 200, 0); assert.equal(o.reliable(), false);
    o.release(); r.frames(5000); near(o.bearing(), 200);
    r.go(2, 200, 0); near(o.bearing(), 200);
  });
  test(mode + ': kompas po obrocie = północ bez zmiany zapisu; kolejne dotknięcie = kierunek', () => {
    const { o, st } = make(mode), r = runner(o, mode); r.go(6, 90); o.turnTo(50);
    assert.equal(o.toggle(), 'north'); assert.equal(st.get(), null); assert.equal(o.view(), 'north'); r.frames(4000); assert.equal(o.bearing(), 0); assert.equal(o.manual(), true);
    r.go(5, 120); assert.equal(o.bearing(), 0, 'widok ręczny trwa');
    assert.equal(o.toggle(), 'heading'); assert.equal(o.manual(), false); assert.equal(st.get()[mode], 'heading'); r.go(5, 120); near(o.bearing(), 120);
  });
}
test('wartości domyślne po „Wróć”: samochód kierunek u góry, pieszo północ', () => {
  for (const [mode, b] of [['drive', 90], ['walk', 0]]) { const { o } = make(mode), r = runner(o, mode); r.go(6, 90); o.turnTo(200); r.go(3, 90); assert.equal(o.bearing(), 200); o.release(); r.frames(5000); near(o.bearing(), b); }
});
test('trasa mieszana: zmiana trybu nie zdejmuje ręcznego kąta, „Wróć” stosuje orientację nowego trybu', () => {
  const { o } = make('drive'), r = runner(o, 'drive'), w = runner(o, 'walk'); r.go(6, 90); o.turnTo(200); w.frames(8000); w.go(8, 90); assert.equal(o.mode(), 'walk'); assert.equal(o.bearing(), 200); o.release(); w.frames(6000); near(o.bearing(), 0, 1);
});
test('palec na mapie wstrzymuje obrót do północy; release bez ręcznego kąta nic nie robi', () => {
  const { o } = make('drive'), r = runner(o, 'drive'); assert.equal(o.release(), false); o.turnTo(60); o.toggle(); r.frames(500, { held: true }); assert.equal(o.bearing(), 60); r.frames(4000); assert.equal(o.bearing(), 0);
});
test('pliki: wersje, kopie docs, sprzątanie nasłuchów', () => {
  const p = read(APP + 'planner.html'), i = read(APP + 'index.html');
  for (const f of ['planner.html', 'index.html', 'nav-orientation.js']) assert.equal(read(APP + f), read('docs/' + APP + f), f);
  assert.ok(p.includes('nav-orientation.js?v=20261226-nav02e') && i.includes('graphite&amp;v=20261231-roadcheck03"') && i.includes('Mapa obrócona ręcznie'));
  assert.ok(p.includes('(!e.touches||e.touches.length!==2)'), 'sztuczny koniec dotyku nie ma listy palców');
  for (const [n, f] of [['touchstart', 'navTwistStart'], ['touchmove', 'navTwistMove'], ['touchend', 'navTwistTouchEnd'], ['touchcancel', 'navTwistTouchEnd']]) for (const a of ['add', 'remove']) assert.ok(p.includes(`${a}EventListener('${n}',${f},opt)`), a + ' ' + n);
});
