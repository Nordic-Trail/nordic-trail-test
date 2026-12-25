// NAV-02 A: logika płynnego znacznika (nav-motion.js) — testy i symulacje bez przeglądarki.
// Symulacje używają OSTATECZNEJ konfiguracji z nav-motion.js (CONFIG). Wyniki liczbowe drukowane do raportu (prefiks „SIM”).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = 'staging-account-edit-preview-20261204';
const require = createRequire(import.meta.url);
const NM = require(path.join(here, '..', APP, 'nav-motion.js'));
const { CONFIG, createMotion, arrowSize, angleDiff, meters } = NM;

const LAT0 = 59.2, LON0 = 17.5, K = Math.cos(LAT0 * Math.PI / 180), MPD = 111194.93;
const ll = (e, n) => ({ lat: LAT0 + n / MPD, lon: LON0 + e / (MPD * K) });
const en = (p) => ({ e: (p.lon - LON0) * MPD * K, n: (p.lat - LAT0) * MPD });
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function gauss(r) { const u = Math.max(1e-12, r()), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
// Szum GPS: proces Gaussa-Markowa (σ = dokładność / 1,51, korelacja tau s) + szum biały 0,15σ; krok 1 s.
function gpsNoise(acc, tau, r) {
  const s = acc / 1.51, a = Math.exp(-1 / tau); let x = gauss(r) * s, y = gauss(r) * s;
  return () => { x = a * x + gauss(r) * s * Math.sqrt(1 - a * a); y = a * y + gauss(r) * s * Math.sqrt(1 - a * a); return { e: x + gauss(r) * 0.15 * s, n: y + gauss(r) * 0.15 * s }; };
}
const pct = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p / 100 * b.length))]; };
const SIM = [];
const report = (s) => { SIM.push(s); console.log('SIM ' + s); };

// Przejazd po prostej (oś E) z prędkością v; pomiary o czasach odbioru `rec` (ms), wiek `age` ms.
// Zwraca: dodatkowe opóźnienie wizualne (s) = odległość wyświetlana→ostatni pomiar / v; całkowite (s) = odległość wyświetlana→prawdziwa pozycja / v;
// przekroczenia ostatniego pomiaru (m); najdłuższy postój wartości nieokrąglonej podczas ruchu (ms).
function driveLine(v, rec, age, { withSpeed = true } = {}) {
  const m = createMotion(); let lastFixE = null, extra = [], total = [], overshoot = 0, still = 0, maxStill = 0, prevE = null, k = 0;
  const end = rec[rec.length - 1];
  for (let t = rec[0]; t <= end; t += 4) {
    while (k < rec.length && rec[k] <= t) {
      const e = v * (rec[k] - age) / 1000;
      m.fix({ ...ll(e, 0), accuracy: 5, speed: withSpeed ? v : undefined, heading: withSpeed ? 90 : undefined, timestamp: rec[k] - age }, rec[k]);
      lastFixE = e; k++;
    }
    const f = m.frame(t); const de = en(f).e;
    if (t > rec[0] + 5000) {
      extra.push((lastFixE - de) / v); total.push((v * t / 1000 - de) / v);
      overshoot = Math.max(overshoot, de - lastFixE);
      if (prevE !== null && de - prevE < 1e-6) still += 4; else { maxStill = Math.max(maxStill, still); still = 0; }
    }
    prevE = de;
  }
  return { extra, total, overshoot, maxStill };
}

test('NAV-02 A: wszystkie progi w jednym obiekcie CONFIG (zamrożony), nadpisywalne bez zmiany mechanizmu', () => {
  assert.ok(Object.isFrozen(CONFIG));
  for (const k of ['emaAlpha', 'factor', 'minMs', 'maxMs', 'snapGapMs', 'snapMeters', 'startSpeed', 'stopSpeed', 'windowMaxMs', 'windowMinMeters', 'windowAccFactor',
    'headingMaxAccuracy', 'deviceHeadingMinSpeed', 'tauFast', 'tauMid', 'tauSlow', 'deadbandDrive', 'deadbandWalk', 'holdMs', 'expireMs', 'stillFilterMeters', 'arrowMinPx', 'arrowMaxPx']) assert.ok(k in CONFIG, k);
  assert.deepEqual([CONFIG.emaAlpha, CONFIG.factor, CONFIG.minMs, CONFIG.maxMs], [0.3, 1.0, 400, 1200]);
  assert.deepEqual([CONFIG.tauFast, CONFIG.tauMid, CONFIG.tauSlow, CONFIG.holdMs, CONFIG.stillFilterMeters], [0.25, 0.5, 1.5, 120000, 4]);
  assert.equal(createMotion({ maxMs: 900 }).config.maxMs, 900);
  const src = fs.readFileSync(path.join(here, '..', APP, 'nav-motion.js'), 'utf8');
  assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest|sendBeacon|console\./.test(src), 'bez zapisu, sieci i logów');
});

test('NAV-02C: rozmiar strzałki z12–z16 = 28/30/32/34/36 px, płynnie, poza zakresem wartości graniczne', () => {
  assert.deepEqual([12, 13, 14, 15, 16].map((z) => arrowSize(z)), [28, 30, 32, 34, 36]);
  assert.equal(arrowSize(14.5), 33); assert.equal(arrowSize(10), 28); for (const z of [17, 18, 19]) assert.equal(arrowSize(z), 36);
});

test('NAV-02 A: 359° → 1° najkrótszą drogą (+2°), obrót ciągły bez skoku o 360°', () => {
  assert.equal(angleDiff(1, 359), 2); assert.equal(angleDiff(359, 1), -2); assert.equal(Math.abs(angleDiff(180, 0)), 180);
  const m = createMotion(); let t = 0, prev = null, maxStep = 0;
  for (const [i, h] of [350, 353, 356, 359, 2, 5, 8].entries()) {
    const ang = h * Math.PI / 180; m.fix({ ...ll(i * 10 * Math.sin(ang), i * 10 * Math.cos(ang)), accuracy: 5, speed: 10, heading: h, timestamp: i * 1000 }, i * 1000);
    for (; t < (i + 1) * 1000; t += 16) { const f = m.frame(t); if (f.rotation !== null) { if (prev !== null) maxStep = Math.max(maxStep, Math.abs(f.rotation - prev)); prev = f.rotation; } }
  }
  assert.ok(maxStep < 2, 'krok obrotu na klatkę ' + maxStep);
  assert.ok(prev > 360 && prev < 370, 'obrót ciągły (bez cofnięcia o 358°): ' + prev);
});

test('NAV-02 A: pomiary regularne 1 s — ruch ciągły, brak przekroczenia pomiaru, opóźnienie wizualne ≤ v·(d + 0,1 s)', () => {
  for (const kmh of [30, 50, 90, 110]) {
    const v = kmh / 3.6, rec = Array.from({ length: 60 }, (_, i) => i * 1000);
    const r = driveLine(v, rec, 300);
    assert.ok(r.overshoot <= 1e-6, kmh + ' km/h: przekroczenie ostatniego pomiaru ' + r.overshoot);
    assert.ok(Math.max(...r.extra) <= 1.2 + 0.1, kmh + ' km/h: opóźnienie wizualne ' + Math.max(...r.extra));
    assert.ok(r.maxStill <= 150, kmh + ' km/h: postój wartości ' + r.maxStill + ' ms');
    report(`regularne 1,0 s, wiek 0,3 s, ${kmh} km/h: dodatkowe opóźnienie wizualne śr ${(r.extra.reduce((a, b) => a + b) / r.extra.length).toFixed(2)} s / p95 ${pct(r.extra, 95).toFixed(2)} s / max ${Math.max(...r.extra).toFixed(2)} s; całkowite śr ${(r.total.reduce((a, b) => a + b) / r.total.length).toFixed(2)} s / p95 ${pct(r.total, 95).toFixed(2)} s / max ${Math.max(...r.total).toFixed(2)} s (= ${(Math.max(...r.total) * v).toFixed(1)} m); najdłuższy postój ${r.maxStill} ms`);
  }
});

test('NAV-02 A: pomiary nieregularne (0,4–2,5 s) i wiek 0,1/0,3/1,0 s — zmierzone p95 i maksimum; zastępowanie celów bez przekroczeń', () => {
  for (const age of [100, 300, 1000]) for (const [lab, sd] of [['±0,25 s', 250], ['±0,5 s', 500]]) {
    const r0 = rng(age + sd); let t = 0; const rec = [];
    for (let i = 0; i < 400; i++) { rec.push(t); t += Math.max(400, Math.min(2500, 1000 + gauss(r0) * sd)); }
    const v = 90 / 3.6, r = driveLine(v, rec, age);
    assert.ok(r.overshoot <= 1e-6, 'bez przekroczenia pomiaru');
    report(`nieregularne ${lab}, wiek ${age / 1000} s, 90 km/h: dodatkowe wizualne p95 ${pct(r.extra, 95).toFixed(2)} s / max ${Math.max(...r.extra).toFixed(2)} s; całkowite p95 ${pct(r.total, 95).toFixed(2)} s / max ${Math.max(...r.total).toFixed(2)} s; najdłuższy postój ${r.maxStill} ms`);
    assert.ok(Math.max(...r.extra) <= 2.5 + 0.1, 'opóźnienie wizualne ograniczone przez najdłuższy odstęp danych');
  }
});

test('NAV-02 A: przeskok bez animacji — pierwszy pomiar, przerwa > 3 s, skok > 120 m, po utracie sygnału i po powrocie strony', () => {
  const m = createMotion();
  assert.equal(m.fix({ ...ll(0, 0), accuracy: 5, timestamp: 0 }, 0).snap, true);
  assert.equal(m.fix({ ...ll(20, 0), accuracy: 5, timestamp: 1000 }, 1000).snap, false);
  assert.equal(m.fix({ ...ll(40, 0), accuracy: 5, timestamp: 4500 }, 4500).snap, true, 'przerwa 3,5 s');
  assert.equal(m.fix({ ...ll(200, 0), accuracy: 5, timestamp: 5500 }, 5500).snap, true, 'skok 160 m');
  m.stale(6000, ll(200, 0)); assert.equal(m.frame(6000).state, 'stale');
  assert.equal(m.fix({ ...ll(210, 0), accuracy: 5, timestamp: 7000 }, 7000).snap, true, 'po utracie');
  assert.equal(m.fix({ ...ll(230, 0), accuracy: 5, timestamp: 8000 }, 8000).snap, false);
  m.discontinuity();
  assert.equal(m.fix({ ...ll(250, 0), accuracy: 5, timestamp: 9000 }, 9000).snap, true, 'po powrocie strony');
});

test('NAV-02 A: marsz 2/3/5 km/h × dokładność 5/10/20 m — z prędkością urządzenia i bez; filtr 4 m nie zamraża marszu', () => {
  for (const withSpeed of [true, false]) for (const acc of [5, 10, 20]) {
    const row = [];
    for (const kmh of [2, 3, 5]) {
      const v = kmh / 3.6, det = [], arrow = []; let frozenWalk = 0, maxGap = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const r = rng(seed * 97 + acc), noise = gpsNoise(acc, 20, r), m = createMotion();
        let tDet = Infinity, tArrow = Infinity;
        for (let s = 0; s < 120; s++) {
          const walking = s >= 30, e = walking ? (s - 30) * v : 0, nz = noise(), now = s * 1000;
          const fix = { ...ll(e + nz.e, nz.n), accuracy: acc, timestamp: now };
          if (withSpeed) { fix.speed = Math.max(0, (walking ? v : 0) + gauss(r) * 0.15); if (walking && fix.speed >= 1.5) fix.heading = 90 + gauss(r) * 10; }
          m.fix(fix, now);
          const f = m.frame(now + 999);
          if (walking) {
            if (m.info().frozen && s >= 33) frozenWalk++; // pierwsze 3 s: urządzenie może jeszcze zgłaszać postój
            if (m.info().moving && tDet === Infinity) tDet = s - 30;
            if (f.state === 'moving' && tArrow === Infinity) tArrow = s - 30;
            maxGap = Math.max(maxGap, meters(f, ll(e + nz.e, nz.n)));
          }
        }
        det.push(tDet); arrow.push(tArrow);
      }
      const med = (a) => { const b = [...a].sort((x, y) => x - y); const x = b[Math.floor(b.length / 2)]; return x === Infinity ? '—' : x + ' s'; };
      assert.equal(frozenWalk, 0, `${kmh} km/h acc ${acc}: filtr postoju zamroził marsz`);
      assert.ok(maxGap <= CONFIG.stillFilterMeters + 0.01, `${kmh} km/h acc ${acc}: znacznik odstaje od pomiaru o ${maxGap.toFixed(1)} m`);
      row.push(`${kmh} km/h: ruch ${med(det)}, strzałka ${med(arrow)}`);
      // próg ruchu z urządzenia 1,0 m/s (3,6 km/h): 2 i 3 km/h pozostają niebieską kropką, która się przesuwa (raport)
      if (withSpeed && kmh === 5) assert.ok(det.every((x) => x <= 3), `${kmh} km/h acc ${acc}: z prędkością urządzenia wykrycie ≤ 3 s`);
    }
    report(`marsz ${withSpeed ? 'Z coords.speed' : 'BEZ coords.speed/heading'}, dokładność ${acc} m (mediana 6 przebiegów): ` + row.join('; '));
  }
});

test('NAV-02 A: postój bez coords.speed — fałszywy „ruch” i fałszywa strzałka przy dryfie GPS (raport, model pesymistyczny)', () => {
  for (const [tau, lab] of [[20, 'pesymistyczny dryf τ=20 s'], [300, 'wolny dryf τ=300 s']]) for (const acc of [5, 10, 20]) {
    let mv = 0, ar = 0, n = 0;
    for (let seed = 1; seed <= 5; seed++) {
      const r = rng(seed * 31 + acc), nz = gpsNoise(acc, tau, r), m = createMotion();
      for (let s = 0; s < 600; s++) { const p = nz(); m.fix({ ...ll(p.e, p.n), accuracy: acc, timestamp: s * 1000 }, s * 1000); if (s > 30) { n++; if (m.info().moving) mv++; if (m.frame(s * 1000).state !== 'none') ar++; } }
    }
    report(`postój BEZ coords.speed, dokładność ${acc} m, ${lab}: fałszywy ruch ${(mv / n * 100).toFixed(1)}% czasu, strzałka zamiast kropki ${(ar / n * 100).toFixed(1)}% czasu`);
  }
});

test('NAV-02 A: potwierdzony postój — filtr 4 m wygasza drganie; przesunięcie ≥ 4 m natychmiast przesuwa znacznik', () => {
  const m = createMotion(), r = rng(3); let moved = 0, last = null;
  for (let s = 0; s < 60; s++) {
    m.fix({ ...ll(gauss(r) * 0.8, gauss(r) * 0.8), accuracy: 6, speed: 0.1, timestamp: s * 1000 }, s * 1000);
    const f = m.frame(s * 1000 + 999); if (s > 5 && last && meters(f, last) > 0.01) moved++; last = f;
  }
  assert.equal(moved, 0, 'znacznik nieruchomy na potwierdzonym postoju');
  const seg = m.fix({ ...ll(6, 0), accuracy: 6, speed: 0.2, timestamp: 60000 }, 60000);
  assert.equal(seg.frozen, false); assert.ok(meters(seg.target, ll(6, 0)) < 0.01, 'przesunięcie 6 m przesuwa znacznik');
  // bez dowodu postoju (bez prędkości, dryf) filtr nie działa
  const m2 = createMotion(), r2 = rng(9), nz = gpsNoise(10, 20, r2); let fr = 0;
  for (let s = 0; s < 120; s++) { const p = nz(); m2.fix({ ...ll(p.e, p.n), accuracy: 10, timestamp: s * 1000 }, s * 1000); if (m2.info().frozen) fr++; }
  report(`postój bez coords.speed, dryf (dokładność 10 m): filtr aktywny w ${fr}/120 pomiarach (pozytywne potwierdzenie wymagane)`);
});

test('NAV-02 A: postój zachowuje ostatni kierunek 120 s, potem kropka; ruch < 10 s przed postojem → kropka; ruch bez aktualizacji kierunku 10 s → kropka', () => {
  const m = createMotion(); let t = 0;
  for (let i = 0; i < 15; i++, t += 1000) m.fix({ ...ll(i * 10, 0), accuracy: 5, speed: 10, heading: 90, timestamp: t }, t);
  assert.equal(m.frame(t).state, 'moving');
  for (let i = 0; i < 130; i++, t += 1000) { m.fix({ ...ll(140, 0), accuracy: 5, speed: 0, timestamp: t }, t); if (i === 60) assert.equal(m.frame(t).state, 'held', 'postój 60 s: strzałka'); }
  assert.equal(m.frame(t).state, 'none', 'po 120 s: kropka');
  const m1 = createMotion(); t = 0;
  for (let i = 0; i < 5; i++, t += 1000) m1.fix({ ...ll(i * 10, 0), accuracy: 5, speed: 10, heading: 90, timestamp: t }, t);
  for (let i = 0; i < 6; i++, t += 1000) m1.fix({ ...ll(40, 0), accuracy: 5, speed: 0, timestamp: t }, t);
  assert.equal(m1.frame(t).state, 'none', 'krótki ruch (5 s): bez zachowania kierunku');
  const m2 = createMotion(); t = 0;
  for (let i = 0; i < 4; i++, t += 1000) m2.fix({ ...ll(i * 10, 0), accuracy: 5, speed: 10, heading: 90, timestamp: t }, t);
  for (let i = 0; i < 12; i++, t += 1000) m2.fix({ ...ll(40 + i * 10, 0), accuracy: 40, speed: 10, timestamp: t }, t); // dokładność 40 m: kierunek nie aktualizowany
  assert.equal(m2.frame(t).state, 'none');
});

test('NAV-02 A: odrzucanie skoków kursu — pojedynczy skok przy wolnym ruchu ignorowany, potwierdzony przyjmowany', () => {
  const m = createMotion(); let t = 0;
  for (let i = 0; i < 4; i++, t += 1000) m.fix({ ...ll(i * 2.5, 0), accuracy: 5, speed: 2.5, heading: 90, timestamp: t }, t);
  m.fix({ ...ll(10, 0), accuracy: 5, speed: 2.5, heading: 270, timestamp: t }, t); t += 1000;
  let f; for (let x = t - 1000; x <= t; x += 16) f = m.frame(x); assert.ok(Math.abs(angleDiff(f.heading, 90)) < 3, 'pojedynczy skok ignorowany');
  m.fix({ ...ll(10, 0), accuracy: 5, speed: 2.5, heading: 268, timestamp: t }, t);
  for (let x = t; x <= t + 4000; x += 16) f = m.frame(x); assert.ok(Math.abs(angleDiff(f.heading, 268)) < 5, 'potwierdzony zwrot przyjęty: ' + f.heading);
});

// Rondo o promieniu r: błąd strzałki względem prawdziwego kursu w WYŚWIETLANYM miejscu (styczna do okręgu w punkcie znacznika).
function roundabout(kmh, source, seed = 5) {
  const r = 15, v = kmh / 3.6, w = v / r, rr = rng(seed), m = createMotion(), errs = [];
  const at = (t) => { const a = w * t; return { e: r * Math.sin(a), n: r - r * Math.cos(a) }; }; // start na S okręgu, jazda na E, przeciwnie do wskazówek
  for (let k = 0; k <= 30; k++) {
    const p = at(k), a = w * k, now = k * 1000;
    const trueH = ((90 - a * 180 / Math.PI) % 360 + 360) % 360;
    const fix = { ...ll(p.e + gauss(rr) * 0.5, p.n + gauss(rr) * 0.5), accuracy: 5, speed: v, timestamp: now };
    if (source === 'gps') fix.heading = trueH + gauss(rr) * 2; else fix.speed = undefined;
    m.fix(fix, now);
    for (let t = now; t < now + 1000; t += 16) {
      const f = m.frame(t); if (k < 4 || f.heading === null) continue;
      const q = en(f), ang = Math.atan2(q.e, r - q.n); const tang = ((90 - ang * 180 / Math.PI) % 360 + 360) % 360;
      errs.push(Math.abs(angleDiff(f.heading, tang)));
    }
  }
  return { mean: errs.reduce((a, b) => a + b, 0) / errs.length, p95: pct(errs, 95), max: Math.max(...errs), n: errs.length };
}
test('NAV-02 A: rondo r = 15 m z ostatecznymi stałymi — kurs z GPS ≤ 15° (15/25/30 km/h); kurs zastępczy raportowany', () => {
  for (const kmh of [15, 25, 30]) {
    const g = roundabout(kmh, 'gps'), c = roundabout(kmh, 'cog');
    report(`rondo r=15 m, ${kmh} km/h: kurs GPS śr ${g.mean.toFixed(1)}° / p95 ${g.p95.toFixed(1)}° / max ${g.max.toFixed(1)}°; kurs zastępczy (z pozycji) śr ${c.mean.toFixed(1)}° / p95 ${c.p95.toFixed(1)}° / max ${c.max.toFixed(1)}°`);
    assert.ok(g.n > 100 && g.max <= 15, kmh + ' km/h: kurs GPS ' + g.max.toFixed(1) + '°');
  }
});

test('NAV-02 A: zakręt r = 50 m przy 50 km/h i rozjazd postój → ruszenie (kurs GPS) bez skoków strzałki > 6° na klatkę', () => {
  const m = createMotion(); const v = 50 / 3.6, R = 50, w = v / R; let prev = null, maxStep = 0;
  for (let k = 0; k <= 25; k++) {
    const a = Math.min(Math.PI / 2, w * Math.max(0, k - 5)), p = k <= 5 ? { e: v * k - 5 * v, n: 0 } : { e: R * Math.sin(a), n: R - R * Math.cos(a) };
    m.fix({ ...ll(p.e, p.n), accuracy: 5, speed: v, heading: 90 - a * 180 / Math.PI, timestamp: k * 1000 }, k * 1000);
    for (let t = k * 1000; t < k * 1000 + 1000; t += 16) { const f = m.frame(t); if (f.rotation !== null) { if (prev !== null) maxStep = Math.max(maxStep, Math.abs(f.rotation - prev)); prev = f.rotation; } }
  }
  assert.ok(maxStep <= 6, 'skok strzałki na klatkę ' + maxStep.toFixed(2));
});

// ---------- NAV-02A.1: brak animowania odcinków zerowej długości ----------
// Liczba klatek „aktywnych” (frame().active) przy klatkach co 16 ms — tyle klatek podtrzymałaby pętla w przeglądarce.
function activeFrames(m, from, to) { let n = 0; for (let t = from; t < to; t += 16) if (m.frame(t).active) n++; return n; }
test('NAV-02A.1: kolejne identyczne pomiary — bez odcinka, frame().active = false (pętla stoi)', () => {
  const m = createMotion(); let t = 0;
  for (let i = 0; i < 4; i++, t += 1000) m.fix({ ...ll(i * 10, 0), accuracy: 5, speed: 10, heading: 90, timestamp: t }, t);
  activeFrames(m, t - 1000, t + 1500); // dokończenie ruchu
  let act = 0, anim = 0;
  for (let i = 0; i < 20; i++, t += 1000) {
    const seg = m.fix({ ...ll(30, 0), accuracy: 5, speed: 0, timestamp: t }, t);
    if (seg.animated) anim++; act += activeFrames(m, t, t + 1000);
  }
  report(`NAV-02A.1 identyczne pomiary (20 s): odcinki animowane ${anim}, klatki aktywne ${act}`);
  assert.equal(anim, 0); assert.equal(act, 0);
  assert.equal(m.info().animating, false);
});
test('NAV-02A.1: pozycja zamrożona filtrem 4 m (potwierdzony postój, szum) — bez odcinków i bez aktywnych klatek', () => {
  const m = createMotion(), r = rng(21); let t = 0, act = 0, anim = 0, frozen = 0;
  for (let i = 0; i < 40; i++, t += 1000) {
    const seg = m.fix({ ...ll(gauss(r) * 0.6, gauss(r) * 0.6), accuracy: 5, speed: 0.1, timestamp: t }, t);
    const a = activeFrames(m, t, t + 1000);
    if (i >= 6 && seg.frozen) { frozen++; if (seg.animated) anim++; act += a; }
  }
  report(`NAV-02A.1 zamrożona pozycja: pomiary zamrożone ${frozen}/34, odcinki animowane ${anim}, klatki aktywne ${act}`);
  assert.ok(frozen >= 30); assert.equal(anim, 0); assert.equal(act, 0);
});
test('NAV-02A.1: zmiana kierunku przy nieruchomej pozycji dokończona (wygładzanie niezależne), potem pętla stoi', () => {
  const m = createMotion(); let t = 0;
  for (let i = 0; i < 4; i++, t += 1000) m.fix({ ...ll(i * 10, 0), accuracy: 5, speed: 10, heading: 90, timestamp: t }, t);
  activeFrames(m, t - 1000, t + 1500);
  const seg = m.fix({ ...ll(30, 0), accuracy: 5, speed: 10, heading: 140, timestamp: t }, t);
  assert.equal(seg.animated, false, 'pozycja bez odcinka');
  let f, last = null, n = 0;
  for (let x = t; x < t + 4000; x += 16) { f = m.frame(x); if (f.active) { n++; last = x; } }
  report(`NAV-02A.1 zmiana kursu 90°→140° bez ruchu: kurs końcowy ${f.heading.toFixed(2)}°, klatki aktywne ${n}, koniec po ${last - t} ms`);
  assert.ok(Math.abs(angleDiff(f.heading, 140)) < 0.2, 'kurs dokończony: ' + f.heading);
  assert.ok(n > 10, 'wygładzanie wykonane w klatkach'); assert.equal(f.active, false, 'po ustaleniu kursu pętla stoi');
});
test('NAV-02A.1: wznowienie animacji przy pierwszym rzeczywistym ruchu po postoju', () => {
  const m = createMotion(); let t = 0;
  for (let i = 0; i < 15; i++, t += 1000) m.fix({ ...ll(i * 10, 0), accuracy: 5, speed: 10, heading: 90, timestamp: t }, t);
  for (let i = 0; i < 10; i++, t += 1000) { m.fix({ ...ll(140, 0), accuracy: 5, speed: 0, timestamp: t }, t); activeFrames(m, t, t + 1000); }
  assert.equal(m.frame(t).active, false);
  const seg = m.fix({ ...ll(148, 0), accuracy: 5, speed: 8, heading: 90, timestamp: t }, t);
  assert.equal(seg.animated, true, 'odcinek po ruszeniu'); assert.equal(m.frame(t + 100).active, true, 'pętla wznowiona');
  const p = en(m.frame(t + 2000)); assert.ok(Math.abs(p.e - 148) < 0.01, 'dojazd do pomiaru');
});
test('NAV-02A.1: postój z zatrzymaną animacją — strzałka → kropka po 120 s; utrata GPS przy zatrzymanej animacji → szara, bez klatek', () => {
  const m = createMotion(); let t = 0, act = 0;
  for (let i = 0; i < 15; i++, t += 1000) m.fix({ ...ll(i * 10, 0), accuracy: 5, speed: 10, heading: 90, timestamp: t }, t);
  activeFrames(m, t - 1000, t + 1500);
  const states = [];
  for (let i = 0; i < 130; i++, t += 1000) { m.fix({ ...ll(140, 0), accuracy: 5, speed: 0, timestamp: t }, t); const f = m.frame(t + 1); states.push(f.state); act += activeFrames(m, t + 2, t + 1000); }
  const firstNone = states.indexOf('none');
  report(`NAV-02A.1 postój 130 s z identycznymi pomiarami: strzałka do ${firstNone} s postoju (wymóg: 120 s od zatrzymania po 3 s), klatki aktywne ${act}`);
  assert.ok(states.slice(5, 100).every((x) => x === 'held')); assert.ok(firstNone >= 120 && firstNone <= 126, 'kropka po 120 s: ' + firstNone);
  assert.equal(act, 0);
  m.stale(t, ll(140, 0)); const f = m.frame(t + 5);
  assert.equal(f.state, 'stale'); assert.equal(f.active, false); assert.equal(activeFrames(m, t, t + 2000), 0);
  assert.equal(m.fix({ ...ll(150, 0), accuracy: 5, speed: 0, timestamp: t + 3000 }, t + 3000).snap, true, 'po odzyskaniu przeskok');
});

test('NAV-02 A: raport symulacji zapisany (SIM_OUT)', () => {
  if (process.env.SIM_OUT) fs.writeFileSync(process.env.SIM_OUT, SIM.join('\n') + '\n');
  assert.ok(SIM.length > 10);
});
