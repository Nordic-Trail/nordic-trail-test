// NAV-01 E2.3: ujednolicona jednorazowa lokalizacja („celownik”) na mapie głównej i w planerze.
// Moduł position-marker.js na atrapach Leaflet/DOM/zegara + kontrole integracji w index.html i planner.html (oraz kopii docs/).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, '..', 'staging-account-edit-preview-20261204');
const docsDir = path.join(here, '..', 'docs', 'staging-account-edit-preview-20261204');
const read = (f, d = dir) => fs.readFileSync(path.join(d, f), 'utf8');
const require = createRequire(import.meta.url);
const PM = require(path.join(dir, 'position-marker.js'));
const index = read('index.html'), planner = read('planner.html'), moduleSrc = read('position-marker.js');

// ---------- atrapy ----------
function fakeEnv({ maxZoom = 19 } = {}) {
  let clock = 1_000_000, tid = 0;
  const timers = new Map();
  const panes = {}, layers = new Set(), calls = { setView: [], fitBounds: [], get: 0 };
  const listeners = {};
  const classes = new Set(), attrs = {};
  const button = {
    classList: { toggle(c, on) { if (on) classes.add(c); else classes.delete(c); }, contains: (c) => classes.has(c) },
    setAttribute(k, v) { attrs[k] = String(v); }, removeAttribute(k) { delete attrs[k]; }
  };
  const styles = [];
  const doc = {
    visibilityState: 'visible', head: { appendChild(n) { styles.push(n); } },
    getElementById: (id) => styles.find((s) => s.id === id) || null,
    createElement: () => ({ id: '', textContent: '' }),
    addEventListener(t, f) { (listeners[t] ||= []).push(f); }, defaultView: { addEventListener(t, f) { (listeners['win:' + t] ||= []).push(f); } }
  };
  const map = {
    getPane: (n) => panes[n], createPane: (n) => (panes[n] = { name: n, style: {} }),
    removeLayer: (l) => layers.delete(l), getMaxZoom: () => maxZoom,
    setView: (at, z) => calls.setView.push({ at, z }), fitBounds: (b, o) => calls.fitBounds.push({ b, o })
  };
  const mk = (kind) => (at, opts) => ({ kind, at, opts, addTo(g) { g.items.push(this); return this; } });
  const L = {
    layerGroup: () => { const g = { items: [], addTo() { layers.add(g); return g; }, clearLayers() { g.items = []; }, getLayers: () => g.items }; return g; },
    circle: mk('circle'), circleMarker: mk('circleMarker'),
    latLng: (at) => ({ toBounds: (m) => ({ at, size: m }) })
  };
  const pending = [];
  const geolocation = { getCurrentPosition(ok, err, o) { calls.get++; pending.push({ ok, err, o }); } };
  const env = {
    map, L, doc, button, geolocation, calls, panes, layers, styles, attrs, classes,
    now: () => clock,
    setTimer: (f, ms) => { const id = ++tid; timers.set(id, { f, at: clock + ms }); return id; },
    clearTimer: (id) => timers.delete(id),
    advance(ms, { runTimers = true } = {}) {
      const end = clock + ms;
      for (;;) {
        if (!runTimers) break;
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        clock = due[1].at; timers.delete(due[0]); due[1].f();
      }
      clock = end;
    },
    timers,
    fire(t) { for (const f of listeners[t] || []) f(); },
    respond(lat, lon, acc, ageMs = 0, i = 0) { const p = pending.splice(i, 1)[0]; p.ok({ coords: { latitude: lat, longitude: lon, accuracy: acc }, timestamp: clock - ageMs }); },
    fail(code = 1, i = 0) { const p = pending.splice(i, 1)[0]; p.err({ code }); },
    pending,
    drawn() { const out = []; for (const g of layers) out.push(...g.items); return out; }
  };
  return env;
}
function makeLocator(env, extra = {}) {
  return PM.createLocator({ map: env.map, L: env.L, button: env.button, doc: env.doc, geolocation: env.geolocation,
    now: env.now, setTimer: env.setTimer, clearTimer: env.clearTimer, ...extra });
}
const results = () => { const r = []; const cb = (k, i) => r.push([k, i]); cb.list = r; return cb; };

// ---------- progi wygaszania ----------
test('wygaszanie: 0–60 s aktualna, 60 s – 5 min szara, > 5 min usunięta (granice)', () => {
  assert.equal(PM.CONFIG.freshMs, 60000); assert.equal(PM.CONFIG.staleMs, 300000);
  const t = 10_000_000;
  assert.equal(PM.stateFor(t, t), 'live');
  assert.equal(PM.stateFor(t, t + 59_999), 'live');
  assert.equal(PM.stateFor(t, t + 60_000), 'stale');
  assert.equal(PM.stateFor(t, t + 299_999), 'stale');
  assert.equal(PM.stateFor(t, t + 300_000), 'gone');
  assert.equal(PM.stateFor(NaN, t), 'gone');
  assert.equal(PM.nextChangeIn(t, t + 10_000), 50_000);
  assert.equal(PM.nextChangeIn(t, t + 100_000), 200_000);
  assert.equal(PM.nextChangeIn(t, t + 300_000), null);
  assert.equal(PM.fixTimeOf({ timestamp: t + 5000 }, t), t, 'pomiar z przyszłości przycięty do teraz');
  assert.equal(PM.fixTimeOf({ timestamp: t - 5000 }, t), t - 5000);
  assert.equal(PM.fixTimeOf({}, t), t);
});

// ---------- wygląd zgodny z NAV-01 ----------
test('wygląd 1:1 jak pozycja nawigacji NAV-01 (kolory, obwódka, promień, koło dokładności, szara kropka, z-index 640)', () => {
  const nav = planner.slice(planner.indexOf('function navEnsureLayers(at,p){'), planner.indexOf('function enterNavMode(){')) // NAV-02 A: warstwy trwałe;
  assert.ok(nav.includes("L.circle(at,{pane,radius:Math.max(5,p.accuracy||0),color:'#7fb2ff',weight:1,fillColor:'#2f80ed',fillOpacity:.12,"));
  assert.ok(nav.includes("L.circleMarker(at,{pane,radius:8,color:'#ffffff',weight:3,fillColor:'#2f80ed',fillOpacity:1,"));
  assert.ok(nav.includes("L.circleMarker(at,{pane,radius:8,color:'#ffffff',weight:3,fillColor:'#8a948f',fillOpacity:1,"));
  assert.ok(planner.includes("pane.style.zIndex='640';pane.style.pointerEvents='none';"));
  assert.deepEqual({ ...PM.STYLE.live }, { radius: 8, color: '#ffffff', weight: 3, fillColor: '#2f80ed', fillOpacity: 1 });
  assert.deepEqual({ ...PM.STYLE.stale }, { radius: 8, color: '#ffffff', weight: 3, fillColor: '#8a948f', fillOpacity: 1 });
  assert.deepEqual({ ...PM.STYLE.accuracy }, { color: '#7fb2ff', weight: 1, fillColor: '#2f80ed', fillOpacity: 0.12, minRadius: 5 });
  assert.equal(PM.PANE_Z, '640'); assert.notEqual(PM.PANE, 'ntNavPositionPane', 'osobna warstwa: bez kolizji z NAV-01');
});

test('odczyt OK: kropka + koło w warstwie 640 bez dotyku; wskaźnik oczekiwania tylko w trakcie; zoom 16', () => {
  const env = fakeEnv(), loc = makeLocator(env), cb = results();
  assert.equal(loc.locate(cb), true);
  assert.equal(env.calls.get, 1);
  assert.deepEqual({ ...env.pending[0].o }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 15000 });
  assert.equal(env.classes.has('nt-locating'), true, 'oczekiwanie widoczne na przycisku'); assert.equal(env.attrs['aria-busy'], 'true');
  env.respond(59.3, 18.06, 20);
  assert.equal(env.classes.has('nt-locating'), false); assert.equal(env.attrs['aria-busy'], undefined);
  const d = env.drawn();
  assert.deepEqual(d.map((x) => x.kind), ['circle', 'circleMarker']);
  for (const x of d) { assert.equal(x.opts.pane, 'ntLocatePane'); assert.equal(x.opts.interactive, false); assert.match(x.opts.className, /^nt-locate-position /); }
  assert.equal(d[0].opts.radius, 20); assert.equal(d[1].opts.fillColor, '#2f80ed'); assert.equal(d[1].opts.color, '#ffffff');
  assert.equal(env.panes.ntLocatePane.style.zIndex, '640'); assert.equal(env.panes.ntLocatePane.style.pointerEvents, 'none');
  assert.deepEqual(env.calls.setView.at(-1), { at: [59.3, 18.06], z: 16 });
  assert.deepEqual(cb.list, [['ok', { accuracy: 20, approximate: false }]]);
  assert.equal(loc.info().state, 'live');
});

test('mała dokładność: minimalne koło 5 m; brak dokładności: koło 5 m i komunikat orientacyjny', () => {
  const env = fakeEnv(), loc = makeLocator(env), cb = results();
  loc.locate(cb); env.respond(59.3, 18.06, 2);
  assert.equal(env.drawn()[0].opts.radius, 5);
  loc.locate(cb); env.pending[0].ok({ coords: { latitude: 59.3, longitude: 18.06, accuracy: NaN }, timestamp: env.now() });
  assert.equal(env.drawn()[0].opts.radius, 5); assert.equal(cb.list.at(-1)[1].approximate, true);
});

test('słaba dokładność (> 100 m): kadr dopasowany do koła (maks. zoom 16), komunikat orientacyjny', () => {
  const env = fakeEnv({ maxZoom: 15 }), loc = makeLocator(env), cb = results();
  loc.locate(cb); env.respond(59.3, 18.06, 1400);
  assert.equal(env.calls.setView.length, 0);
  assert.deepEqual(env.calls.fitBounds[0].b, { at: [59.3, 18.06], size: 2800 });
  assert.equal(env.calls.fitBounds[0].o.maxZoom, 15, 'nie wyżej niż limit mapy');
  assert.deepEqual(cb.list[0], ['ok', { accuracy: 1400, approximate: true }]);
  assert.equal(env.drawn()[0].opts.radius, 1400, 'koło pokazuje rzeczywistą niepewność');
});

test('przejścia czasowe: po 60 s szara bez koła, po 5 min brak znacznika i timera', () => {
  const env = fakeEnv(), loc = makeLocator(env);
  loc.locate(); env.respond(59.3, 18.06, 15);
  env.advance(59_000); assert.equal(loc.info().state, 'live');
  env.advance(1_100);
  let d = env.drawn(); assert.deepEqual(d.map((x) => x.kind), ['circleMarker']); assert.equal(d[0].opts.fillColor, '#8a948f');
  assert.match(d[0].opts.className, /nt-locate-position-stale/); assert.equal(loc.info().state, 'stale');
  env.advance(239_000); assert.equal(loc.info().state, 'stale');
  env.advance(1_100);
  assert.equal(env.drawn().length, 0); assert.equal(env.layers.size, 0); assert.equal(loc.info().state, 'none'); assert.equal(loc.info().hasTimer, false);
});

test('wiek liczony od chwili pomiaru (odczyt z pamięci 40 s → szara już po 20 s); odczyt > 60 s odrzucony', () => {
  const env = fakeEnv(), loc = makeLocator(env), cb = results();
  loc.locate(cb); env.respond(59.3, 18.06, 15, 40_000);
  env.advance(20_100); assert.equal(loc.info().state, 'stale');
  loc.locate(cb); env.respond(59.3, 18.06, 15, 61_000);
  assert.equal(cb.list.at(-1)[0], 'old');
  assert.equal(loc.info().state, 'none', 'E2.3.1: nowe żądanie usunęło poprzedni znacznik; nieaktualny odczyt nie rysuje nowego');
});

test('aplikacja w tle (timery wstrzymane): powrót przelicza stan od razu', () => {
  const env = fakeEnv(), loc = makeLocator(env);
  loc.locate(); env.respond(59.3, 18.06, 15);
  env.advance(120_000, { runTimers: false });
  assert.equal(loc.info().state, 'live', 'bez timerów stan się nie zmienił');
  env.fire('visibilitychange'); assert.equal(loc.info().state, 'stale');
  env.advance(400_000, { runTimers: false });
  env.fire('win:pageshow'); assert.equal(loc.info().state, 'none'); assert.equal(env.drawn().length, 0);
  env.doc.visibilityState = 'hidden'; env.fire('visibilitychange'); // ukrycie: bez błędów i bez rysowania
});

test('spóźniona odpowiedź po reset() (start/koniec nawigacji): bez rysowania, bez przesunięcia mapy, bez komunikatu', () => {
  const env = fakeEnv(), loc = makeLocator(env), cb = results();
  loc.locate(cb); loc.reset();
  assert.equal(env.classes.has('nt-locating'), false, 'reset kończy wskaźnik oczekiwania');
  env.respond(59.3, 18.06, 15);
  assert.equal(env.drawn().length, 0); assert.equal(env.calls.setView.length, 0); assert.deepEqual(cb.list, []);
  loc.locate(cb); loc.reset(); env.fail(2);
  assert.deepEqual(cb.list, [], 'spóźniony błąd też ignorowany');
});

test('reset() usuwa wyświetlany znacznik jednorazowy (start nawigacji) i timer wygaszania', () => {
  const env = fakeEnv(), loc = makeLocator(env);
  loc.locate(); env.respond(59.3, 18.06, 15);
  assert.equal(env.drawn().length, 2);
  loc.reset();
  assert.equal(env.drawn().length, 0); assert.equal(env.layers.size, 0); assert.equal(env.timers.size, 0);
  env.advance(400_000); assert.equal(env.drawn().length, 0, 'nic nie wraca');
});

test('blokada (nawigacja aktywna): celownik nie pyta GPS; odpowiedź po włączeniu blokady ignorowana', () => {
  let nav = true;
  const env = fakeEnv(), loc = makeLocator(env, { blocked: () => nav }), cb = results();
  assert.equal(loc.locate(cb), false); assert.equal(env.calls.get, 0); assert.deepEqual(cb.list, [['blocked', undefined]]);
  nav = false; loc.locate(cb); nav = true; env.respond(59.3, 18.06, 15);
  assert.equal(env.drawn().length, 0); assert.equal(cb.list.length, 1);
});

test('nowsze kliknięcie zastępuje starsze: stara odpowiedź ignorowana, jeden znacznik', () => {
  const env = fakeEnv(), loc = makeLocator(env), cb = results();
  loc.locate(cb); loc.locate(cb);
  env.respond(50, 10, 15, 0, 0); // odpowiedź na pierwsze żądanie
  assert.equal(env.drawn().length, 0);
  assert.equal(env.classes.has('nt-locating'), true, 'drugie żądanie nadal oczekuje');
  env.respond(59.3, 18.06, 15);
  assert.equal(env.layers.size, 1); assert.deepEqual(env.drawn()[1].at, [59.3, 18.06]);
  loc.locate(cb); env.respond(59.31, 18.07, 15);
  assert.equal(env.layers.size, 1, 'ponowne kliknięcie: wciąż jedna warstwa'); assert.equal(env.drawn().length, 2);
});

test('błąd i brak odpowiedzi: komunikat, koniec oczekiwania; po 30 s bez odpowiedzi późna odpowiedź ignorowana', () => {
  const env = fakeEnv(), loc = makeLocator(env), cb = results();
  loc.locate(cb); env.fail(1);
  assert.deepEqual(cb.list[0], ['error', { code: 1 }]); assert.equal(env.classes.has('nt-locating'), false);
  loc.locate(cb);
  env.advance(29_000); assert.equal(env.classes.has('nt-locating'), true);
  env.advance(1_100); assert.deepEqual(cb.list[1], ['error', { code: 3 }]); assert.equal(env.classes.has('nt-locating'), false);
  env.respond(59.3, 18.06, 15); assert.equal(env.drawn().length, 0); assert.equal(cb.list.length, 2);
  loc.locate(cb); env.pending[0].ok({ coords: { latitude: 'x', longitude: 1 }, timestamp: env.now() });
  assert.deepEqual(cb.list[2], ['error', { code: 2 }]);
});

test('brak geolokalizacji: „unavailable” bez oczekiwania', () => {
  const env = fakeEnv(), cb = results();
  const loc = PM.createLocator({ map: env.map, L: env.L, button: env.button, doc: env.doc, geolocation: null, now: env.now, setTimer: env.setTimer, clearTimer: env.clearTimer });
  assert.equal(loc.locate(cb), false); assert.deepEqual(cb.list, [['unavailable', undefined]]); assert.equal(env.classes.has('nt-locating'), false);
});

test('wskaźnik oczekiwania: tylko pulsowanie ikony (opacity), bez zmiany wymiarów; reduced-motion bez animacji', () => {
  const env = fakeEnv(); makeLocator(env); makeLocator(env);
  assert.equal(env.styles.length, 1, 'styl dodany raz');
  const css = env.styles[0].textContent;
  assert.match(css, /\.nt-tool-tile\.nt-locating svg\{animation:nt-locate-wait/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.nt-tool-tile\.nt-locating svg\{animation:none;opacity:\.55\}/);
  assert.doesNotMatch(css, /width|height|padding|margin|border|transform|scale|outline|background/);
});

test('tekst dokładności', () => {
  assert.equal(PM.accuracyText(18), 'ok. 20 m'); assert.equal(PM.accuracyText(3), 'ok. 5 m');
  assert.equal(PM.accuracyText(140), 'ok. 140 m'); assert.equal(PM.accuracyText(1430), 'ok. 1,4 km'); assert.equal(PM.accuracyText(null), '');
});

test('prywatność modułu: bez pamięci przeglądarki, sieci, logów, postMessage; bez słowa „śledzenie”', () => {
  const code = moduleSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  for (const banned of ['localStorage', 'sessionStorage', 'indexedDB', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'console.', 'postMessage', 'watchPosition', 'document.cookie'])
    assert.ok(!code.includes(banned), banned);
  assert.doesNotMatch(moduleSrc.toLowerCase(), /śledz|tracking/);
});

// ---------- integracja ----------
test('mapa główna: moduł załadowany, stary jasny okrąg usunięty, blokada podczas nawigacji, czyszczenie przy zmianie konta', () => {
  assert.ok(index.includes('<script src="./position-marker.js?v=20261219-nav01-e2-3-1"></script>'));
  assert.ok(index.includes('planner.html?theme=graphite&amp;v=20261221-nav02a21"'), 'odświeżenie adresu planera (Samsung: pamięć podręczna)');
  assert.ok(!index.includes('ntPositionLayer'), 'stary okrąg #def2bd usunięty');
  assert.ok(!index.includes("color:'#def2bd'"));
  assert.ok(index.includes("window.NTPositionMarker.createLocator({map,L,button:el('nt-main-locate-btn'),blocked:ntPlannerNavOn})"));
  assert.ok(index.includes('window.NTMainLocateClear=function(){ntMainLocator?.clear();};'));
  assert.match(index, /libraryUi\?\.sessionChanged\(\);\}catch\(_\)\{\}\n {6}try\{window\.NTMainLocateClear\?\.\(\);\}catch\(_\)\{\}/);
  assert.ok(!index.includes('enableHighAccuracy:false'), 'jedne parametry odczytu w module');
});

test('planer: moduł załadowany po nav-ui, czyszczenie przy zamknięciu planera i zmianie konta; start/koniec nawigacji bez zmian', () => {
  assert.ok(planner.includes('<script src="./nav-ui.js?v=20261221-nav02a21"></script><script src="./nav-motion.js?v=20261220-nav02a1"></script><script src="./position-marker.js?v=20261219-nav01-e2-3-1"></script>'));
  assert.ok(planner.includes("createLocator({map,L,button:el('nt-plan-locate-btn'),blocked:()=>document.documentElement.dataset.ntNav==='on'})"));
  assert.ok(!planner.includes('planLocateToken'));
  assert.ok(!planner.includes('enableHighAccuracy:false'));
  const close = planner.slice(planner.indexOf('function preparePlannerClose(){'), planner.indexOf('function requestPlannerExit(){'));
  assert.match(close, /try\{window\.NTPlannerLocateClear\?\.\(\);\}catch\(_\)\{\}[^\n]*\n return true;\n\}/);
  assert.match(planner, /NAV\.ctrl\.stop\(owner\?'accountChanged':'signedOut'\);[^\n]*\n try\{window\.NTPlannerLocateClear\?\.\(\);\}/);
  // NAV-01: kod pozycji nawigacji nietknięty, start i koniec nadal wywołują unieważnienie (teraz także usuwa znacznik).
  assert.ok(planner.includes("function navInvalidateLocate(){try{window.NTPlannerLocateInvalidate?.();}catch(_){}try{window.parent!==window&&window.parent.NTMainLocateInvalidate?.();}catch(_){}}"));
  const enter = planner.slice(planner.indexOf('function enterNavMode(){'), planner.indexOf('function exitNavMode(){'));
  assert.ok(enter.includes('navInvalidateLocate();'));
  // Wskazywanie startu/punktów/celu nie dotyka warstwy jednorazowej (brak globalnego czyszczenia warstw mapy).
  assert.ok(!/map\.eachLayer\(/.test(planner));
});

test('kopie docs/ identyczne (index, planner, position-marker.js)', () => {
  for (const f of ['index.html', 'planner.html', 'position-marker.js']) assert.equal(read(f, docsDir), read(f), f);
});

// ---------- E2.3.1: ponowne żądanie usuwa poprzedni znacznik ----------
function withMarker(stale = false) {
  const env = fakeEnv(), loc = makeLocator(env), cb = results();
  loc.locate(cb); env.respond(59.3, 18.06, 15);
  if (stale) env.advance(61_000);
  assert.equal(loc.info().state, stale ? 'stale' : 'live');
  assert.equal(env.timers.size, 1, 'timer wygaszania aktywny');
  return { env, loc, cb };
}
function assertClearedPending(env, loc, label) {
  assert.equal(env.drawn().length, 0, label + ': bez znacznika'); assert.equal(env.layers.size, 0, label + ': bez warstwy');
  assert.equal(loc.info().state, 'none'); assert.equal(loc.info().hasTimer, false, label + ': bez timera wygaszania');
  assert.equal(env.classes.has('nt-locating'), true, label + ': celownik pulsuje'); assert.equal(env.attrs['aria-busy'], 'true');
  assert.equal(env.timers.size, 1, label + ': tylko bezpiecznik 30 s');
}
for (const stale of [false, true]) {
  const from = stale ? 'szarego' : 'niebieskiego';
  test('E2.3.1: ponowne żądanie od ' + from + ' znacznika → odmowa uprawnień: znacznik usunięty od razu i nie wraca', () => {
    const { env, loc, cb } = withMarker(stale);
    loc.locate(cb);
    assertClearedPending(env, loc, 'oczekiwanie');
    env.fail(1);
    assert.deepEqual(cb.list.at(-1), ['error', { code: 1 }]);
    assert.equal(env.drawn().length, 0); assert.equal(env.classes.has('nt-locating'), false); assert.equal(env.attrs['aria-busy'], undefined);
    assert.equal(env.timers.size, 0, 'bez timerów');
    env.advance(400_000); assert.equal(env.drawn().length, 0, 'stary znacznik nie wraca');
  });
  test('E2.3.1: ponowne żądanie od ' + from + ' znacznika → przekroczenie czasu (przeglądarka TIMEOUT i bezpiecznik 30 s)', () => {
    const { env, loc, cb } = withMarker(stale);
    loc.locate(cb); assertClearedPending(env, loc, 'oczekiwanie');
    env.fail(3);
    assert.deepEqual(cb.list.at(-1), ['error', { code: 3 }]); assert.equal(env.drawn().length, 0); assert.equal(env.classes.has('nt-locating'), false);
    loc.locate(cb); assertClearedPending(env, loc, 'drugie oczekiwanie');
    env.advance(30_100);
    assert.deepEqual(cb.list.at(-1), ['error', { code: 3 }]); assert.equal(env.drawn().length, 0); assert.equal(env.classes.has('nt-locating'), false);
    env.respond(59.31, 18.07, 15);
    assert.equal(env.drawn().length, 0, 'odpowiedź po bezpieczniku ignorowana'); assert.equal(env.timers.size, 0);
  });
  test('E2.3.1: ponowne żądanie od ' + from + ' znacznika → nieaktualny pomiar (> 60 s): bez znacznika', () => {
    const { env, loc, cb } = withMarker(stale);
    const views = env.calls.setView.length;
    loc.locate(cb); assertClearedPending(env, loc, 'oczekiwanie');
    env.respond(59.31, 18.07, 15, 61_000);
    assert.equal(cb.list.at(-1)[0], 'old'); assert.equal(env.drawn().length, 0); assert.equal(env.classes.has('nt-locating'), false);
    assert.equal(env.calls.setView.length, views, 'mapa nie przesunięta'); assert.equal(env.timers.size, 0);
  });
}
test('E2.3.1: ponowne żądanie → udany odczyt: jeden nowy znacznik z pełnym czasem 60 s', () => {
  const { env, loc, cb } = withMarker(true);
  loc.locate(cb); assertClearedPending(env, loc, 'oczekiwanie');
  env.respond(59.31, 18.07, 15);
  assert.equal(env.layers.size, 1); assert.deepEqual(env.drawn().map((x) => x.kind), ['circle', 'circleMarker']);
  assert.deepEqual(env.drawn()[1].at, [59.31, 18.07]);
  env.advance(59_000); assert.equal(loc.info().state, 'live');
});
test('E2.3.1: spóźniona odpowiedź poprzedniego żądania nie przywraca znacznika ani nie kończy oczekiwania nowego', () => {
  const env = fakeEnv(), loc = makeLocator(env), cb = results();
  loc.locate(cb); env.respond(59.3, 18.06, 15);
  loc.locate(cb); loc.locate(cb);
  env.respond(50, 10, 15, 0, 0);
  assertClearedPending(env, loc, 'po spóźnionej odpowiedzi');
  env.fail(1, 0); assert.equal(env.classes.has('nt-locating'), false); assert.equal(env.drawn().length, 0);
});
test('E2.3.1: celownik zablokowany (nawigacja) i brak geolokalizacji nie są przyjętym żądaniem — znacznik bez zmian', () => {
  let nav = false;
  const env = fakeEnv(), cb = results(), loc = makeLocator(env, { blocked: () => nav });
  loc.locate(cb); env.respond(59.3, 18.06, 15);
  nav = true; assert.equal(loc.locate(cb), false); assert.equal(loc.info().state, 'live');
  assert.equal(env.classes.has('nt-locating'), false);
});
