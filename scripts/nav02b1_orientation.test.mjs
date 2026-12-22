// NAV-02B.1: orientacja mapy — logika (nav-orientation.js) i integracja w planerze. Bez sieci i przeglądarki.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const APP = 'staging-account-edit-preview-20261204/';
const O = require('../' + APP + 'nav-orientation.js'), Mo = require('../' + APP + 'nav-motion.js');
const read = (f) => fs.readFileSync(f, 'utf8');
const planner = read(APP + 'planner.html'), index = read(APP + 'index.html'), src = read(APP + 'nav-orientation.js');
const MPD = 111194.93;

// Symulacja: pomiary co 1 s, klatki co 16 ms. heading/speed/acc/… na pomiar; zwraca przebieg kąta.
function sim({ mode = 'drive', store = null } = {}) {
  const o = O.createOrientation({ motion: Mo.createMotion(), mode, store });
  const s = { o, now: 1000, lat: 60, lon: 15, trace: [], ctx: { following: true, held: false } };
  s.frames = (ms) => { for (let t = 0; t < ms; t += 16) { s.now += 16; s.trace.push(o.frame(s.now, s.ctx).bearing); } return o.bearing(); };
  s.fix = (h, v = 14, x = {}) => {
    const a = h * Math.PI / 180; s.lat += v * Math.cos(a) / MPD; s.lon += v * Math.sin(a) / (MPD * Math.cos(60 * Math.PI / 180));
    return o.fix({ lat: s.lat, lon: s.lon, accuracy: 5, heading: h, speed: v, timestamp: s.now, mode, ...x }, s.now);
  };
  s.run = (n, h, v, x) => { for (let i = 0; i < n; i++) { s.fix(typeof h === 'function' ? h(i) : h, v, x); s.frames(1000); } return o.bearing(); };
  return s;
}
const near = (a, b, tol, m) => assert.ok(Math.abs(O.angleDiff(a, b)) <= tol, (m || '') + ' ' + a + ' ≠ ' + b);
const mem = (init) => { const m = new Map(init ? [[O.STORAGE_KEY, init]] : []); return { m, s: O.createStore(() => ({ getItem: (k) => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, v) })) }; };

test('1. domyślnie: samochód — kierunek u góry, pieszo — północ u góry', () => {
  assert.deepEqual({ ...O.DEFAULTS }, { drive: 'heading', walk: 'north' });
  near(sim().run(8, 120), 120, 0.5); assert.equal(sim({ mode: 'walk' }).run(40, 120, 1.4), 0);
});
test('1. zapamiętany wybór ma pierwszeństwo, osobno dla trybów; uszkodzony wpis = domyślne', () => {
  const a = mem('{"drive":"north","walk":"heading"}');
  assert.equal(sim({ store: a.s }).run(8, 120), 0); near(sim({ mode: 'walk', store: a.s }).run(40, 120, 1.4), 120, 6);
  for (const bad of ['{', 'null', '[]', '{"drive":"x","walk":5}', '"heading"']) assert.equal(sim({ store: mem(bad).s }).o.choice(), 'heading', bad);
  const b = mem(), d = sim({ store: b.s }); d.o.toggle();
  assert.equal(b.m.get(O.STORAGE_KEY), '{"drive":"north"}'); assert.equal(sim({ mode: 'walk', store: b.s }).o.choice(), 'north');
  sim({ mode: 'walk', store: b.s }).o.toggle(); assert.equal(b.m.get(O.STORAGE_KEY), '{"drive":"north","walk":"heading"}');
});
test('1. brak pamięci przeglądarki: wybór działa w sesji', () => {
  const st = O.createStore(() => { throw Error('brak'); }); const s = sim({ store: st }); assert.equal(s.o.toggle(), 'north'); assert.equal(s.o.choice(), 'north');
});
test('2. obrót dopiero po potwierdzonym ruchu', () => {
  const s = sim(); s.run(2, 90); assert.equal(s.o.bearing(), 0); s.run(5, 90); near(s.o.bearing(), 90, 0.5);
});
test('2. nieaktualny pomiar nie zmienia kąta, nie potwierdza ruchu i zatrzymuje obrót w toku', () => {
  const s = sim(); s.run(12, 90, 14, { aged: true }); assert.equal(s.o.bearing(), 0); assert.equal(s.o.reliable(), false);
  s.run(1, 90); assert.equal(s.o.bearing(), 0, 'jeden świeży pomiar po nieaktualnych nie wystarcza');
  s.run(6, 90); near(s.o.bearing(), 90, 0.5);
  s.fix(200); s.fix(200); s.frames(400); const mid = s.o.bearing(); assert.ok(mid > 92 && mid < 199, 'obrót w toku ' + mid);
  s.fix(200, 14, { aged: true }); s.frames(3000); assert.equal(s.o.bearing(), mid);
});
test('2. utrata sygnału i przerwanie: kąt zostaje, potem ponowne potwierdzenie i płynny powrót', () => {
  const s = sim(); s.run(8, 90); const b = s.o.bearing(); s.o.fix({ lat: s.lat, lon: s.lon, stale: true }, s.now); s.frames(40000); assert.equal(s.o.bearing(), b);
  s.o.interrupt(); s.run(2, 200); assert.equal(s.o.bearing(), b); s.trace.length = 0; s.run(5, 200); near(s.o.bearing(), 200, 0.5);
  for (let i = 1; i < s.trace.length; i++) assert.ok(Math.abs(O.angleDiff(s.trace[i], s.trace[i - 1])) <= 90 * 0.016 + 1e-6, 'skok');
});
test('2. słaba dokładność i mała prędkość: kąt bez zmian', () => {
  for (const x of [{ accuracy: 40 }, { accuracy: null }]) { const s = sim(); s.run(8, 90); const b = s.o.bearing(); s.run(6, 200, 14, x); assert.equal(s.o.bearing(), b); }
  const s = sim(); s.run(8, 90); const b = s.o.bearing(); s.run(30, (i) => (i * 97) % 360, 0.9); assert.equal(s.o.bearing(), b, 'postój z przypadkowym kursem');
  s.run(1, 250, 2.0); assert.equal(s.o.bearing(), b, 'pojedynczy szybki odczyt na postoju');
});
// D-1: minimum prędkości obrotu dla obu źródeł. Pozycje na sferze jak w nav-motion.js; progi włącznie.
const DEG = 6371008.8 * Math.PI / 180;
function ride({ mode, v, device, h = 60, n = 60, from = null }) {
  const s = from || { o: O.createOrientation({ motion: Mo.createMotion(), mode, store: mem('{"drive":"heading","walk":"heading"}').s }), now: 1000, lat: 60, lon: 15 };
  for (let i = 0; i < n; i++) {
    const a = h * Math.PI / 180; s.lat += v * Math.cos(a) / DEG; s.lon += v * Math.sin(a) / (DEG * Math.cos(60 * Math.PI / 180));
    s.o.fix({ lat: s.lat, lon: s.lon, accuracy: 5, heading: device === 'speed' ? h : null, speed: device === 'speed' ? v : device, timestamp: s.now, mode }, s.now);
    for (let t = 0; t < 1000; t += 20) { s.now += 20; s.o.frame(s.now, { following: true, held: false }); }
  }
  return s;
}
test('D-1 próg prędkości: poniżej, dokładnie i powyżej; brak prędkości nie wystarcza', () => {
  assert.deepEqual([O.CONFIG.minSpeedDrive, O.CONFIG.minSpeedWalk], [1.5, 0.8]);
  for (const [m, t] of [['drive', 1.5], ['walk', 0.8]]) { assert.equal(O.fastEnough(t - 0.01, m), false); assert.equal(O.fastEnough(t, m), true); assert.equal(O.fastEnough(t + 0.01, m), true); }
  for (const x of [null, undefined, NaN, Infinity, '5']) assert.equal(O.fastEnough(x, 'drive'), false);
});
for (const [src, device] of [['coords.speed', 'speed'], ['z pozycji, coords.speed = null', null], ['z pozycji, coords.speed = −1', -1]]) for (const [mode, below, limit, above] of [['drive', 1.4, 1.5, 1.6], ['walk', 0.7, 0.8, 0.9]]) {
  // coords.speed: ruch potwierdza nav-motion.js od 1,0 m/s, więc marsz sprawdzany jest po wcześniejszym ruchu 1,4 m/s.
  test('D-1 ' + (mode === 'drive' ? 'samochód' : 'pieszo') + ', prędkość ' + src + ': ' + below + ' nie obraca, ' + limit + ' i ' + above + ' obraca', () => {
    for (const [v, turns] of [[below, false], [limit, true], [above, true]]) {
      const from = device === 'speed' && mode === 'walk' ? ride({ mode, v: 1.4, device, h: 0, n: 10 }) : null;
      const s = ride({ mode, v, device, from });
      if (turns) near(s.o.bearing(), 60, 5, v + ' m/s'); else { assert.equal(s.o.bearing(), 0, v + ' m/s'); assert.equal(s.o.reliable(), false); }
    }
  });
}
test('D-1 bez coords.speed: zwykła jazda i marsz obracają mapę; zwolnienie poniżej progu zatrzymuje kąt; ponowny start działa', () => {
  near(ride({ mode: 'walk', v: 1.4, device: null }).o.bearing(), 60, 5);
  const s = ride({ mode: 'drive', v: 10, device: null, n: 10 }); near(s.o.bearing(), 60, 0.5);
  ride({ mode: 'drive', v: 0.9, device: null, n: 12, from: s }); assert.equal(s.o.reliable(), false); const b = s.o.bearing();
  ride({ mode: 'drive', v: 0.9, device: null, h: 150, n: 30, from: s }); assert.equal(s.o.bearing(), b, 'powolny ruch w innym kierunku');
  ride({ mode: 'drive', v: 10, device: null, h: 150, n: 10, from: s }); near(s.o.bearing(), 150, 0.5);
});
test('D-1 bez coords.speed: po zatrzymaniu kierunek przestaje być wiarygodny najpóźniej po 4 s (samochód) i 8 s (marsz)', () => {
  for (const [mode, v, max] of [['drive', 3, 4], ['drive', 14, 4], ['drive', 30, 4], ['walk', 1.4, 8]]) {
    const s = ride({ mode, v, device: null, n: 30 }); assert.equal(s.o.reliable(), true, mode + ' ' + v);
    let last = 0; for (let i = 1; i <= 30; i++) { ride({ mode, v: 0, device: null, n: 1, from: s }); if (s.o.reliable()) last = i; }
    assert.ok(last <= max, mode + ' ' + v + ' m/s: ' + last + ' s');
  }
});
test('D-1 po powolnym odcinku mapa obraca się od razu do bieżącego kierunku, nie do dawnego', () => {
  const s = ride({ mode: 'drive', v: 10, device: null, h: 0, n: 10 }); ride({ mode: 'drive', v: 0.9, device: null, h: 0, n: 12, from: s }); ride({ mode: 'drive', v: 0.9, device: null, h: 80, n: 30, from: s }); assert.equal(s.o.bearing(), 0);
  let low = 0; for (let i = 0; i < 10; i++) { ride({ mode: 'drive', v: 10, device: null, h: 300, n: 1, from: s }); const d = O.angleDiff(s.o.bearing(), 0); if (d > low) low = d; }
  near(s.o.bearing(), 300, 0.5); assert.ok(low <= 0.001, 'obrót w złą stronę o ' + low + '°');
});
test('2. dryf GPS na postoju bez prędkości z urządzenia nie obraca mapy', () => {
  const s = sim(); let k = 7; const r = () => { k = (k * 1103515245 + 12345) % 2147483648; return k / 2147483648 - 0.5; };
  for (let i = 0; i < 120; i++) { s.o.fix({ lat: 60 + r() * 6 / MPD, lon: 15 + r() * 12 / MPD, accuracy: 8, heading: null, speed: null, timestamp: s.now, mode: 'drive' }, s.now); s.frames(1000); }
  assert.equal(s.o.bearing(), 0);
});
test('płynność: przejście 359° → 1° najkrótszą drogą; drgania < 5° nie ruszają mapy; najwyżej 90°/s', () => {
  const s = sim(); s.run(8, 350); s.trace.length = 0; s.run(5, 10); near(s.o.bearing(), 10, 0.5); assert.ok(s.trace.every((b) => b >= 349 || b <= 11), 'bez obrotu dookoła');
  s.run(4, 10); const b = s.o.bearing(); s.run(10, (i) => 10 + (i % 2 ? 3 : -3)); assert.equal(s.o.bearing(), b);
  const u = sim(); u.run(8, 0); u.trace.length = 0; u.run(8, 180); near(u.o.bearing(), 180, 0.5);
  for (let i = 1; i < u.trace.length; i++) assert.ok(Math.abs(O.angleDiff(u.trace[i], u.trace[i - 1])) <= 90 * 0.016 + 1e-6);
});
test('dotyk i wyłączone centrowanie wstrzymują obrót; pętla nie pracuje bez potrzeby', () => {
  for (const c of [{ following: true, held: true }, { following: false, held: false }]) { const s = sim(); s.run(8, 90); const b = s.o.bearing(); s.ctx = c; s.run(5, 200); assert.equal(s.o.bearing(), b); assert.equal(s.o.frame(s.now + 16, c).active, false); }
  const n = sim({ mode: 'walk' }); assert.equal(n.o.frame(2000, n.ctx).active, false);
});
test('kompas: przełącza orientację bieżącego trybu; północ także bez aktualnego GPS', () => {
  const s = sim(); s.run(8, 200); s.o.interrupt(); s.ctx = { following: false, held: false }; assert.equal(s.o.toggle(), 'north'); assert.equal(s.frames(4000), 0);
  assert.equal(s.o.toggle(), 'heading'); s.frames(1000); assert.equal(s.o.bearing(), 0, 'bez wiarygodnego kierunku mapa czeka');
});
test('trasa mieszana: tryb zmienia się po 3 kolejnych pomiarach; brak trybu (poza trasą) nic nie zmienia', () => {
  const s = sim(); s.run(8, 90); s.run(2, 90, 1.4, { mode: 'walk' }); assert.equal(s.o.mode(), 'drive'); s.run(1, 90, 14, { mode: null }); s.run(2, 90, 1.4, { mode: 'walk' }); assert.equal(s.o.mode(), 'drive');
  s.run(1, 90, 1.4, { mode: 'walk' }); assert.equal(s.o.mode(), 'walk'); s.frames(4000); assert.equal(s.o.bearing(), 0, 'pieszo: północ u góry');
});
test('integracja: jedno wejście pomiarów, jedno zakończenie, kopie docs/ zgodne', () => {
  assert.equal((planner.match(/NAV\.orient\.fix\(/g) || []).length, 1); assert.equal((planner.match(/navTurnStart\(\);/g) || []).length, 1);
  const exit = planner.slice(planner.indexOf('function exitNavMode(){'), planner.indexOf('function navRouteStillValid('));
  assert.ok(exit.indexOf('navTurnStop();') > 0 && exit.indexOf('navTurnStop();') < exit.indexOf('map.removeLayer(NAV.layer)'));
  assert.ok(planner.includes('<script src="./nav-orientation.js?v=20261222-nav02b1"></script>'));
  for (const f of ['planner.html', 'index.html', 'nav-ui.js', 'nav-ui.css', 'nav-orientation.js']) assert.equal(read(APP + f), read('docs/' + APP + f), f);
});
test('prywatność i zakres: tylko dwa wybory w pamięci; bez sieci, czujników i gestu obrotu (NAV-02B.2)', () => {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.equal((code.match(/setItem/g) || []).length, 1);
  assert.doesNotMatch(code, /fetch|XMLHttpRequest|sendBeacon|WebSocket|console\.|deviceorientation|sessionStorage|indexedDB|touchstart|touchmove|gesturechange|L\.\w+\.(include|prototype)/i);
  assert.doesNotMatch(planner + index, /leaflet-rotate/);
});
