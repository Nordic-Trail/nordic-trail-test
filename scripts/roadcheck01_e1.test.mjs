// ROADCHECK-01 E1: overpass-gate.js i planner-road-audit.js. Sztuczny zegar, pamięć, blokady i serwer; bez sieci.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/', G = require('../' + APP + 'overpass-gate.js'), A = require('../' + APP + 'planner-road-audit.js'), RA = require('../staging-road-access-audit-20261124/road-access-core.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), T0 = Date.UTC(2026, 11, 30, 12), MIN = 60000, HOUR = 60 * MIN;
const ids = (n, from = 1000) => Array.from({ length: n }, (_, i) => from + i), ok = (list, extra = {}) => JSON.stringify({ osm3s: { timestamp_osm_base: '2026-12-29T00:00:00Z' }, elements: list.map((id) => ({ type: 'way', id, tags: { highway: 'primary' } })), ...extra });
const settle = async () => { for (let i = 0; i < 300; i++) await Promise.resolve(); };

// Świat: zegar, IndexedDB, localStorage i blokady wspólne dla kart. dbDown/copyDown: awaria zapisu.
function world() {
  const w = { now: T0, raw: undefined, copy: null, mark: 0, held: null, sent: [], timers: [], tabs: [], online: true, dbDown: false, copyDown: false, reads: 0 }; let id = 0;
  w.tick = async (ms) => { const end = w.now + ms; await settle(); for (;;) { const t = w.timers.filter((x) => x.at <= end && !x.tab.dead).sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t) break; w.timers.splice(w.timers.indexOf(t), 1); w.now = Math.max(w.now, t.at); t.f(); await settle(); } w.now = end; await settle(); };
  w.tab = (respond = () => ({ text: ok([1]) }), gate = G) => {
    const tab = { dead: false }, stuck = () => new Promise(() => {});
    const env = {
      now: () => w.now, online: () => w.online, setTimeout: (f, ms) => { const t = { id: ++id, at: w.now + ms, f, tab }; w.timers.push(t); return t; }, clearTimeout: (t) => { const i = w.timers.indexOf(t); if (i >= 0) w.timers.splice(i, 1); },
      transact: async (fn) => { await null; if (tab.dead) return stuck(); if (w.dbDown) throw Error('zapis'); const r = fn(w.raw === undefined ? undefined : structuredClone(w.raw)); w.raw = structuredClone(r.state); return r; },
      read: async () => { if (w.dbDown) throw Error('odczyt'); return w.raw; },
      backup: { read: () => { if (w.copyDown) throw Error('kopia'); return structuredClone(w.copy); }, write: (b) => { if (w.copyDown) throw Error('kopia'); w.copy = structuredClone(b); }, clear: () => { if (w.copyDown) throw Error('kopia'); w.copy = null; } },
      mark: { read: () => { if (w.copyDown) throw Error('numer'); return w.mark; }, write: (n) => { if (w.copyDown) throw Error('numer'); w.mark = n; } },
      post: () => { for (const t of w.tabs) if (t !== tab && !t.dead) void t.gate.refresh(); },
      locks: { request: async (name, o, cb) => { assert.equal(name, 'nt-overpass-v1'); assert.equal(o.ifAvailable, true); if (w.held) return cb(null); w.held = tab; try { return await cb({}); } finally { if (w.held === tab && !tab.dead) w.held = null; } } },
      fetch: (url, o) => new Promise((res, rej) => {
        const r = respond(w.sent.length), h = r.headers || { 'Content-Type': 'application/json' }; w.sent.push({ at: w.now, url, o, state: structuredClone(w.raw) });
        o.signal.addEventListener('abort', () => rej(Error('abort')));
        env.setTimeout(() => { if (tab.dead) return; if (r.net) return rej(new TypeError('net')); r.onHeaders?.();
          res({ status: r.status || 200, headers: { get: (k) => h[k] ?? null }, text: () => { w.reads++; w.atBody = { raw: structuredClone(w.raw), copy: structuredClone(w.copy), mark: w.mark }; return new Promise((y, n) => { o.signal.addEventListener('abort', () => n(Error('abort'))); env.setTimeout(() => r.cut ? n(new TypeError('cut')) : y(r.text ?? ''), r.bodyMs ?? 50); }); } }); }, r.ms ?? 100);
      })
    };
    tab.gate = gate.create(env); tab.close = () => { tab.dead = true; if (w.held === tab) w.held = null; };
    tab.send = (x = {}) => { const p = {}; const list = x.ids || [1]; tab.gate.send({ ids: list, verify: (t) => A.parseWays(t, list), ...x }).then((v) => { p.value = v; }, (e) => { p.error = e; }); return p; };
    tab.go = async (x, ms = 1000) => { const p = tab.send(x); await w.tick(ms); return p; };
    tab.ready = async (x) => { let e = null; tab.gate.ready(x).catch((q) => { e = q; }); await w.tick(0); return e?.code || 'ok'; };
    w.tabs.push(tab); return tab;
  };
  return w;
}

test('zapytanie: dokładna treść i opcje; numery posortowane; nic poza numerami dróg', async () => {
  const w = world(), t = w.tab(() => ({ text: ok([3, 5, 20]) })), p = await t.go({ ids: [20, 3, 5] }); assert.equal(p.value.elements.length, 3);
  const { signal, body, ...o } = w.sent[0].o; assert.equal(w.sent[0].url, 'https://ovp.dresel.systems/api/interpreter'); assert.equal(new URLSearchParams(body).get('data'), '[out:json][timeout:25][maxsize:67108864];way(id:3,5,20);out tags;'); assert.equal([...new URLSearchParams(body)].length, 1);
  assert.deepEqual(o, { method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'strict-origin' });
});
test('granica 399 / 400 / 401 dróg; bez dzielenia i bez części', async () => {
  for (const n of [399, 400]) { const w = world(), l = ids(n), p = await w.tab(() => ({ text: ok(l) })).go({ ids: l }); assert.equal(p.value.elements.length, n); assert.equal(w.sent.length, 1); assert.equal(new URLSearchParams(w.sent[0].o.body).get('data').match(/\d{4,}/g).filter((x) => x !== '67108864').length, n); }
  const w = world(), p = await w.tab().go({ ids: ids(401) }); assert.equal(p.error.code, 'query'); assert.equal(w.sent.length, 0); assert.equal(w.raw, undefined, 'limit nietknięty');
});
test('wstrzyknięcie i zła lista: zero zapytań', async () => {
  for (const bad of [[], ['1'], ['1);node(1'], [0], [-1], [1.5], [NaN], [2 ** 53], [1, 1], null, '1', [{}]]) { const w = world(), t = w.tab(); let e; await t.gate.send({ ids: bad, verify: () => 1 }).catch((x) => { e = x; }); assert.equal(e.code, 'query'); assert.equal(w.sent.length, 0); }
});
test('limit 3 na 15 minut od pierwszego, wspólny dla kart; licznik zapisany przed wysłaniem', async () => {
  const w = world(), a = w.tab(), b = w.tab(); for (const t of [a, b, a]) assert.ok((await t.go()).value); assert.deepEqual([w.sent[0].state.used, w.sent[0].state.open], [1, true]);
  let p = await b.go(); assert.equal(p.error.code, 'limit'); assert.match(p.error.message, /limit 3 kontroli dróg\. Spróbuj po \d\d:\d\d/); assert.equal(await a.ready(), 'limit'); assert.equal(w.sent.length, 3);
  w.now = T0 + 15 * MIN - 1; assert.equal(await a.ready(), 'limit'); w.now = T0 + 15 * MIN; p = await a.go(); assert.ok(p.value); assert.equal(w.raw.used, 1);
});
test('dwie karty naraz: jedno zapytanie, druga dostaje „w innej karcie”', async () => {
  const w = world(), a = w.tab(() => ({ text: ok([1]), ms: 500, bodyMs: 3000 })), b = w.tab(), p = a.send(); await w.tick(1000); const q = await b.go({}, 10); assert.equal(q.error.code, 'busy'); assert.equal(await b.ready(), 'busy'); await w.tick(3000); assert.ok(p.value); assert.equal(w.sent.length, 1);
});
test('ready(): nie wysyła i nie zużywa limitu', async () => { const w = world(), t = w.tab(); assert.equal(await t.ready(), 'ok'); assert.equal(w.raw.used, 0); assert.equal(w.sent.length, 0); });
test('status i Retry-After zapisane przed odczytem treści: licznik i kopia', async () => {
  for (const [status, cause] of [[429, 'limit'], [503, 'server'], [504, 'server'], [403, 'refused'], [406, 'refused'], [404, 'refused'], [400, 'query']]) {
    const w = world(), t = w.tab(() => ({ status, headers: { 'Retry-After': '7200' }, cut: true })), p = await t.go(); assert.equal(p.error.code, cause); assert.equal(w.reads, 1);
    for (const x of [w.atBody.raw, w.raw]) { assert.equal(x.open, false); assert.equal(x.pauseUntil, T0 + 100 + 2 * HOUR); assert.equal(x.pauseCause, cause); } assert.equal(w.atBody.copy.until, T0 + 100 + 2 * HOUR);
  }
});
test('przerwy 5 → 15 → 60 → 60; poprawna odpowiedź wraca do 5; dłuższy Retry-After wygrywa, krótszy nie skraca', async () => {
  let r = { status: 503 }; const w = world(), t = w.tab(() => r); for (const m of [5, 15, 60, 60]) { await t.go({ probe: true }); assert.equal(w.raw.pauseUntil, w.sent.at(-1).at + 100 + m * MIN); w.now = w.raw.pauseUntil - 1; assert.equal(await t.ready({ probe: true }), 'pause'); w.now++; }
  r = { text: ok([1]) }; assert.ok((await t.go({ probe: true })).value); assert.equal(w.raw.step, 0);
  for (const [h, m] of [['10', 5], ['1200', 20], [new Date(T0 + 3 * HOUR).toUTCString(), null]]) { const v = world(); await v.tab(() => ({ status: 429, headers: { 'Retry-After': h } })).go(); assert.equal(v.raw.pauseUntil, m ? T0 + 100 + m * MIN : T0 + 3 * HOUR); assert.equal(v.raw.unresolved, false); }
});
test('brak lub nieczytelny Retry-After: stan nierozstrzygnięty; nieczytelny i odmowa co najmniej 60 min', async () => {
  for (const [status, h, m] of [[429, null, 5], [503, null, 5], [429, '-5', 60], [503, '1.5', 60], [429, 'jutro', 60], [403, null, 60], [406, null, 60]]) { const w = world(), t = w.tab(() => ({ status, headers: h ? { 'Retry-After': h } : {} })); await t.go(); assert.equal(w.raw.pauseUntil, T0 + 100 + m * MIN, status + ' ' + h); assert.equal(w.raw.unresolved, true); w.now += 1000 * HOUR; assert.equal(await t.ready(), 'unresolved'); }
});
test('nierozstrzygnięty stan nigdy nie kończy się sam; kończy go potwierdzona próba z poprawną odpowiedzią albo dokładny Retry-After', async () => {
  for (const r of [{ net: true }, { cut: true }, { ms: 99999 }]) {
    let reply = r; const w = world(), t = w.tab(() => reply); assert.equal((await t.go({}, 41000)).error.code, 'unknown'); w.now += 5000 * HOUR; const p = await t.go(); assert.equal(p.error.code, 'unresolved'); assert.equal(w.sent.length, 1);
    reply = { headers: { 'Content-Type': 'application/json' }, text: '{}' }; await t.go({ probe: true }); assert.equal(w.raw.unresolved, true, 'zła treść nie odblokowuje'); w.now += 100 * HOUR;
    reply = { text: ok([1]) }; assert.ok((await t.go({ probe: true })).value); assert.equal(w.raw.unresolved, false); assert.equal(await t.ready(), 'ok');
  }
  let reply = { net: true }; const w = world(), t = w.tab(() => reply); await t.go(); w.now += HOUR; reply = { status: 429, headers: { 'Retry-After': '7200' } }; await t.go({ probe: true }); assert.equal(w.raw.unresolved, false); assert.equal(await t.ready(), 'pause'); w.now += 2 * HOUR; assert.equal(await t.ready(), 'ok');
});
test('OBOWIĄZKOWY: Retry-After 7200 + awaria obu zapisów + zamknięcie karty: po godzinie i później blokada nie kończy się sama', async () => {
  const w = world(), a = w.tab(() => ({ status: 429, headers: { 'Retry-After': '7200' }, onHeaders: () => { w.dbDown = w.copyDown = true; } })), p = await a.go({}, 5000); assert.equal(p.error.code, 'limit');
  const b = w.tab(); w.dbDown = w.copyDown = false; w.dbDown = true; // karta A nadal żyje: trzyma blokadę
  assert.equal(await b.ready(), 'busy'); assert.equal((await a.go({}, 10)).error.code, 'pause', 'karta A pamięta termin'); a.close(); w.dbDown = w.copyDown = false; assert.equal(w.raw.open, true, 'zapis naprawdę utracony'); assert.equal(w.copy, null);
  for (const at of [HOUR, 2 * HOUR, 24 * HOUR, 9000 * HOUR]) { w.now = T0 + at; await b.gate.refresh(); assert.equal(b.gate.view().unresolved, true); assert.equal(await b.ready(), 'unresolved'); assert.equal((await b.go()).error.code, 'unresolved'); } assert.equal(w.sent.length, 1, 'zero dodatkowych zapytań');
});
test('Retry-After 7200 + awaria jednego zapisu + zamknięcie karty: dokładny termin zachowany', async () => {
  for (const one of ['dbDown', 'copyDown']) { const w = world(), a = w.tab(() => ({ status: 429, headers: { 'Retry-After': '7200' }, bodyMs: 9000, onHeaders: () => { w[one] = true; } })); a.send(); await w.tick(3000); a.close(); w[one] = false; const b = w.tab(); w.now = T0 + HOUR; assert.equal(await b.ready(), 'pause', one); w.now = T0 + 2 * HOUR + 99; assert.equal(await b.ready(), 'pause', one); w.now++; assert.equal(await b.ready(), 'ok', one); }
});
test('przejściowa awaria zapisu: karta ponawia tylko zapis i dopiero wtedy oddaje blokadę', async () => {
  for (const r of [{ status: 429, headers: { 'Retry-After': '7200' } }, { text: ok([1]) }]) { const w = world(), a = w.tab(() => ({ ...r, onHeaders: () => { w.dbDown = true; } })), b = w.tab(); await a.go({}, 2000); assert.equal(await b.ready(), 'busy'); w.dbDown = false; await w.tick(6000); assert.equal(w.raw.open, false); assert.equal(await b.ready(), r.status ? 'pause' : 'ok'); assert.equal(w.sent.length, 1); }
});
test('zamknięcie karty: przed nagłówkami i w trakcie treści 200 = nierozstrzygnięte; po nagłówkach odmowy = znany termin', async () => {
  for (const r of [{ ms: 5000 }, { ms: 100, bodyMs: 5000 }]) { const w = world(), a = w.tab(() => ({ text: ok([1]), ...r })); a.send(); await w.tick(1000); a.close(); const b = w.tab(); assert.equal(await b.ready({ probe: true }), 'pause'); assert.equal(w.raw.pauseUntil, T0 + MIN + 5 * MIN); w.now += 100 * HOUR; assert.equal(await b.ready(), 'unresolved'); }
  const w = world(), a = w.tab(() => ({ status: 429, headers: { 'Retry-After': '7200' }, bodyMs: 5000 })); a.send(); await w.tick(1000); a.close(); const b = w.tab(); w.now = T0 + HOUR; assert.equal(await b.ready(), 'pause'); w.now = T0 + 3 * HOUR; assert.equal(await b.ready(), 'ok');
});
test('uszkodzony licznik: 60 min i stan nierozstrzygnięty; pusta baza przy zachowanej kopii nie odblokowuje', async () => {
  for (const bad of [{}, 'x', { ...G.fresh(), used: 99 }, { ...G.fresh(), dodatkowe: 1 }, { ...G.fresh(), pauseUntil: -1 }]) { const w = world(), t = w.tab(); w.raw = bad; assert.equal(await t.ready(), 'pause'); assert.equal(w.raw.pauseUntil, T0 + HOUR); w.now += 50 * HOUR; assert.equal(await t.ready(), 'unresolved'); }
  const w = world(), t = w.tab(() => ({ status: 503 })); await t.go(); w.raw = undefined; assert.equal(await t.ready(), 'pause'); w.raw = undefined; w.now += 50 * HOUR; assert.equal(await t.ready(), 'unresolved'); w.copy = { x: 1 }; assert.equal(await t.ready(), 'unresolved');
});
test('cofnięty zegar: ani limit, ani przerwa się nie odnawiają', async () => {
  const w = world(), t = w.tab(); for (let i = 0; i < 3; i++) await t.go(); w.now = T0 - 10 * HOUR; assert.equal(await t.ready(), 'limit'); w.now += 14 * MIN; assert.equal(await t.ready(), 'limit');
  const v = world(), a = v.tab(() => ({ status: 429, headers: { 'Retry-After': '7200' } })); await a.go(); v.now = T0 - 10 * HOUR; assert.equal(await a.ready(), 'pause'); assert.equal(v.raw.pauseUntil, T0 + 100 + 2 * HOUR);
});
test('zły zegar telefonu nie skraca Retry-After podanego datą', () => { const at = new Date(T0 + 2 * HOUR).toUTCString(); assert.equal(G.retryAfter(at, new Date(T0).toUTCString(), T0 + HOUR), 2 * HOUR); assert.equal(G.retryAfter(null), null); assert.ok(Number.isNaN(G.retryAfter('', null, T0))); });
test('HTTP 200 z błędną treścią = awaria serwera z przerwą; oversize i zły typ też', async () => {
  const J = { 'Content-Type': 'application/json' }; for (const r of [{ text: '<html>' }, { text: 'null' }, { text: ok([1], { remark: 'runtime error' }) }, { text: ok([2]) }, { text: ok([1, 1]) }, { text: '{"elements":[{"type":"node","id":1}]}' }, { text: '{"elements":[{"type":"way","id":1,"tags":{"highway":5}}]}' }, { text: ok([1]), headers: { 'Content-Type': 'text/html' } }, { text: ok([1]), headers: {} }, { text: ' '.repeat(2000001) }]) { const w = world(), p = await w.tab(() => ({ headers: J, ...r })).go(); assert.equal(p.error?.code, 'content', JSON.stringify(r).slice(0, 80)); assert.equal(w.raw.pauseUntil - w.sent[0].at, 5 * MIN + 150); }
  for (const s of [204, 302, 500]) { const w = world(), p = await w.tab(() => ({ status: s })).go(); assert.equal(p.error.code, 'server'); }
});
test('anulowanie i zgoda: przed wysłaniem zero zapytań; po wysłaniu sterowanie wraca od razu, odmowa jest nadal zapisana', async () => {
  let w = world(), t = w.tab(), c = new AbortController(); c.abort(); assert.equal((await t.go({ signal: c.signal })).error.code, 'cancelled'); assert.equal((await t.go({ check: () => 'Przerwano.' })).error.code, 'cancelled'); let n = 0; const p = await t.go({ check: () => n++ > 1 ? 'Przerwano.' : '' }); assert.equal(p.error.counted, true); assert.deepEqual([w.raw.used, w.raw.open, w.raw.pauseUntil], [1, false, 0]); assert.equal(w.sent.length, 0);
  w = world(); t = w.tab(() => ({ status: 429, headers: { 'Retry-After': '7200' }, ms: 3000 })); c = new AbortController(); const q = t.send({ signal: c.signal }); await w.tick(500); c.abort(); await settle(); assert.equal(q.error.code, 'cancelled'); assert.equal(w.now, T0 + 500); await w.tick(4000); assert.equal(w.raw.pauseUntil, T0 + 3000 + 2 * HOUR);
});
test('brak internetu, IndexedDB lub Web Locks: zero zapytań', async () => {
  let w = world(); w.online = false; assert.equal((await w.tab().go()).error.code, 'offline'); assert.equal(w.raw, undefined); w = world(); w.dbDown = true; assert.equal((await w.tab().go()).error.code, 'unavailable'); assert.equal(w.sent.length, 0);
  const g = G.create({ now: () => T0, online: () => true, locks: null, transact: null }); let e; await g.send({ ids: [1], verify: () => 1 }).catch((x) => { e = x; }); assert.equal(e.code, 'unavailable');
});
test('brak automatycznych ponowień: po każdym błędzie 1000 godzin ciszy', async () => { for (const r of [{ status: 503 }, { net: true }, { status: 429, headers: { 'Retry-After': '1' } }]) { const w = world(), t = w.tab(() => r); await t.go(); for (let i = 0; i < 20; i++) await w.tick(50 * HOUR); assert.equal(w.sent.length, 1); } });
test('zapis bez danych trasy: tylko liczby, znaczniki i kod przyczyny', async () => {
  const w = world(), l = ids(5, 987654321); await w.tab(() => ({ status: 503 })).go({ ids: l }); const all = JSON.stringify([w.raw, w.copy]); for (const id of l) assert.ok(!all.includes(String(id))); assert.deepEqual(Object.keys(w.raw).sort(), [...G.FIELDS].sort()); assert.deepEqual(Object.keys(w.copy).sort(), ['attempt', 'cause', 'step', 'unresolved', 'until', 'v']);
});

// ---------- QUERY_VERSION (korekta po audycie) ----------
// Ten sam plik bramki z innym numerem szablonu: tak wygląda nowsza lub starsza karta aplikacji.
function gateVersion(n) { const src = read(APP + 'overpass-gate.js'), m = { exports: {} }; assert.equal(src.split('const QUERY_VERSION=' + G.QUERY_VERSION + ';').length, 2); new Function('module', src.replace('const QUERY_VERSION=' + G.QUERY_VERSION + ';', 'const QUERY_VERSION=' + n + ';'))(m); assert.equal(m.exports.QUERY_VERSION, n); return m.exports; }
const G2 = gateVersion(2), bad = () => ({ status: 400 });

test('szablon przypięty do numeru: zmiana treści bez podniesienia QUERY_VERSION = błąd', () => { assert.deepEqual([G.QUERY_VERSION, G.query([2, 1])], [1, '[out:json][timeout:25][maxsize:67108864];way(id:1,2);out tags;']); });
test('400 blokuje cały szablon: inne drogi, inne karty, odświeżenie, czas i potwierdzenie nie pomagają; zapisany jest tylko numer', async () => {
  const w = world(), a = w.tab(bad), b = w.tab(); const p = await a.go({ ids: [987654321] }); assert.match(p.error.message, /nie przyjął zapytania.*wymaga aktualizacji aplikacji/); assert.equal(w.mark, 1); assert.equal(w.raw.rejected, 1); assert.ok(!JSON.stringify([w.raw, w.copy, w.mark]).includes('987654321'));
  for (const at of [0, HOUR, 9000 * HOUR]) { w.now = T0 + 1000 + at; for (const t of [a, b, w.tab()]) for (const probe of [false, true]) { assert.equal((await t.go({ ids: [55], probe }, 10)).error.code, 'rejected'); assert.equal(await t.ready({ probe }), 'rejected'); } await b.gate.refresh(); assert.equal(b.gate.view().rejected, true); } assert.equal(w.sent.length, 1);
});
test('numer zapisany przed odczytem treści 400; przetrwa awarię jednego z zapisów i zamknięcie karty', async () => {
  let w = world(); await w.tab(() => ({ status: 400, cut: true })).go(); assert.deepEqual([w.atBody.raw.rejected, w.atBody.mark], [1, 1]);
  for (const one of ['dbDown', 'copyDown']) { w = world(); const a = w.tab(() => ({ status: 400, bodyMs: 9000, onHeaders: () => { w[one] = true; } })); a.send(); await w.tick(3000); a.close(); w[one] = false; w.now += 100 * HOUR; assert.equal(await w.tab().ready({ probe: true }), 'rejected', one); }
});
test('zmiana QUERY_VERSION niczego nie zeruje: licznik, przerwa, Retry-After, stan nierozstrzygnięty, stopień przerwy', async () => {
  let w = world(); const a = w.tab(); for (let i = 0; i < 3; i++) await a.go(); let n = w.tab(undefined, G2); assert.equal(await n.ready(), 'limit'); assert.equal(w.raw.used, 3);
  for (const status of [400, 429]) { w = world(); await w.tab(() => ({ status, headers: { 'Retry-After': '7200' } })).go(); n = w.tab(undefined, G2); w.now = T0 + 2 * HOUR; assert.equal(await n.ready({ probe: true }), 'pause'); assert.equal(w.raw.pauseUntil, T0 + 100 + 2 * HOUR); w.now += 100; assert.equal(await n.ready(), 'ok'); }
  w = world(); await w.tab(bad).go(); n = w.tab(() => ({ status: 503 }), G2); assert.equal(await n.ready({ probe: true }), 'pause'); w.now += 500 * HOUR; assert.equal(await n.ready(), 'unresolved'); assert.equal(await n.ready({ probe: true }), 'ok'); await n.go({ probe: true }); assert.equal(w.raw.pauseUntil, w.sent[1].at + 100 + 15 * MIN, 'kolejny stopień, nie od początku');
});
test('dwie wersje naraz: starsza nie obniża numeru, nie wysyła i nie psuje stanu nowszej; nowsza działa dalej', async () => {
  const w = world(), old = w.tab(bad), neu = w.tab(() => ({ text: ok([1]) }), G2); await old.go(); w.now += HOUR; assert.ok((await neu.go({ probe: true })).value); assert.deepEqual([w.raw.rejected, w.mark, w.raw.unresolved], [1, 1, false]);
  const before = structuredClone(w.raw); assert.equal((await old.go({ probe: true })).error.code, 'rejected'); await old.gate.refresh(); assert.deepEqual(w.raw, before); assert.ok((await neu.go()).value); assert.equal(w.sent.length, 3);
});
test('cofnięcie wersji: po odrzuceniu szablonu 2 karta z wersją 1 też nie wysyła, a numer nie maleje', async () => {
  const w = world(); await w.tab(bad, G2).go(); assert.equal(w.mark, 2); w.now += 100 * HOUR; const old = w.tab(bad); for (const probe of [false, true]) assert.equal((await old.go({ probe })).error.code, 'rejected'); assert.deepEqual([w.raw.rejected, w.mark, w.sent.length], [2, 2, 1]); assert.equal(await w.tab(undefined, gateVersion(3)).ready({ probe: true }), 'ok'); assert.equal(w.raw.rejected, 2);
});
test('cofnięcie wersji: licznik i osobna kopia numeru chronią niezależnie od siebie', async () => {
  for (const lost of ['mark', 'raw']) { const w = world(); await w.tab(bad, G2).go(); w.now += 100 * HOUR; if (lost === 'mark') w.mark = 0; else { w.raw = undefined; w.copy = null; } const old = w.tab(); assert.equal((await old.go({ probe: true })).error?.code, 'rejected', 'utracono: ' + lost); assert.equal(w.sent.length, 1); }
});
test('starsza karta w trakcie zapytania, gdy nowsza próbuje: jedna wysyłka; jej późny wynik nie kasuje blokady', async () => {
  for (const [r, code] of [[{ text: ok([1]) }, 'ok'], [{ status: 400 }, 'unresolved']]) { const w = world(), old = w.tab(() => ({ ...r, ms: 5000 })), neu = w.tab(undefined, G2); old.send(); await w.tick(1000); assert.equal((await neu.go({}, 10)).error.code, 'busy'); w.mark = 1; await w.tick(9000); w.now += 100 * HOUR; assert.equal(await neu.ready(), code); assert.deepEqual([w.raw.rejected, w.mark], [1, 1]); assert.equal(await old.ready({ probe: true }), 'rejected'); }
});
test('spóźniony zapis starszej karty na nowszy stan: zawsze wygrywa ostrzejsze ograniczenie', async () => {
  const w = world(), old = w.tab(() => ({ text: ok([1]), ms: 3000 })); old.send(); await w.tick(1000); w.raw = { ...G.fresh(), windowStart: w.now, used: 3, lastStart: w.now, pauseUntil: T0 + 2 * HOUR, pauseCause: 'limit', step: 2, unresolved: true, rejected: 2 }; await w.tick(5000);
  assert.deepEqual([w.raw.used, w.raw.pauseUntil, w.raw.step, w.raw.unresolved, w.raw.rejected, w.mark], [3, T0 + 2 * HOUR, 2, true, 2, 2]);
});
test('aplikacja sprzed QUERY_VERSION: jej zapis nie zeruje licznika ani przerwy, a nadpisanie nie usuwa numeru', async () => {
  const legacy = (x) => { const { rejected, ...s } = { ...G.fresh(), ...x }; return s; }; let w = world(); w.raw = legacy({ windowStart: T0, used: 2, lastStart: T0, pauseUntil: T0 + 2 * HOUR, pauseCause: 'limit', step: 1, unresolved: true }); assert.equal(await w.tab().ready({ probe: true }), 'pause'); assert.deepEqual([w.raw.used, w.raw.pauseUntil, w.raw.step, w.raw.unresolved], [2, T0 + 2 * HOUR, 1, true]);
  w = world(); await w.tab(bad).go(); w.raw = legacy({}); w.copy = null; w.now += 100 * HOUR; assert.equal(await w.tab().ready({ probe: true }), 'rejected');
});
test('uszkodzony numer: nie odblokowuje znanego odrzucenia i nie blokuje bez dowodu', async () => {
  for (const m of [NaN, -1, 1.5, 'x', null, 2e9]) { let w = world(); await w.tab(bad).go(); w.mark = m; w.now += 100 * HOUR; assert.equal(await w.tab().ready({ probe: true }), 'rejected'); assert.equal(w.mark, 1); w = world(); w.mark = m; assert.equal(await w.tab().ready(), 'ok', String(m)); }
  const w = world(); w.raw = { ...G.fresh(), used: 99, rejected: 1 }; assert.equal(await w.tab().ready({ probe: true }), 'rejected', 'numer odzyskany z uszkodzonego licznika');
});
test('poprawna odpowiedź HTTP 200 z Retry-After 7200: wynik zwrócony, blokada 2 godziny we wszystkich kartach, potem normalnie', async () => {
  const w = world(), a = w.tab((i) => ({ text: ok([1]), headers: { 'Content-Type': 'application/json', ...(i ? {} : { 'Retry-After': '7200' }) } })), b = w.tab(), p = await a.go(); assert.equal(p.value.elements.length, 1); assert.equal(p.error, undefined); assert.ok(w.atBody.raw.pauseUntil >= T0 + 2 * HOUR); assert.deepEqual([w.raw.pauseUntil, w.raw.step, w.raw.unresolved], [T0 + 100 + 2 * HOUR, 0, false]);
  for (const at of [301000, HOUR, 2 * HOUR + 99]) { w.now = T0 + at; for (const t of [a, b]) assert.match((await t.go({ probe: true }, 0)).error.message, /poprosił o przerwę\. Spróbuj po/); } assert.equal(w.sent.length, 1); w.now = T0 + 2 * HOUR + 100; assert.ok((await a.go()).value);
  const v = world(), t = v.tab(() => ({ text: ok([1]), headers: { 'Content-Type': 'application/json', 'Retry-After': 'jutro' } })); assert.ok((await t.go()).value); assert.equal(v.raw.pauseUntil, T0 + 100 + HOUR); v.now += 50 * HOUR; assert.equal(await t.ready(), 'unresolved');
});

// ---------- planner-road-audit.js ----------
const line = (n) => Array.from({ length: n }, (_, i) => ({ lat: 59 + i / 1e4, lon: 17 + i / 1e4 })), R = require('../staging-trips/routing-core.js');
const trace = (pts, way) => ({ shape: A.encode(pts, R), edges: pts.slice(1).map((_, i) => ({ begin_shape_index: i, end_shape_index: i + 1, way_id: way(i) })) });
test('odcinek: dawny limit 80 dróg usunięty; powtórzenia usuwane przed limitem 400', () => {
  for (const n of [80, 81, 399, 400, 401]) assert.equal(A.traceIds(trace(line(n + 1), (i) => 1 + i), line(n + 1), R).length, n); assert.equal(A.traceIds(trace(line(900), (i) => 1 + i % 7), line(900), R).length, 7);
  assert.equal(A.unique([ids(300), ids(300), ids(200, 1200)]).length, 400); assert.throws(() => A.traceIds({ ...trace(line(5), (i) => i + 1), edges: trace(line(5), (i) => i + 1).edges.slice(1) }, line(5), R));
});
test('brakująca droga = niesprawdzona, nigdy pozytywna; reguły oceny bez zmian', () => {
  const d = A.parseWays(JSON.stringify({ elements: [{ type: 'way', id: 1, tags: { highway: 'primary' } }, { type: 'way', id: 2 }, { type: 'way', id: 3, tags: { highway: 'track', access: 'private' } }] }), [1, 2, 3, 4]); assert.equal(d.date, '');
  assert.deepEqual(A.evaluate([1, 2, 3, 4], d, RA).map((x) => x.status), ['candidate', 'missing', 'exclude', 'missing']); assert.equal(A.parseWays(ok([1]), [1]).date, '29.12.2026');
});

// ---------- zakres i kod ----------
const planner = read(APP + 'planner.html'), code = read(APP + 'overpass-gate.js').replace(/\/\*[^]*?\*\//g, '').replace(/\/\/ [^\n]*/g, '');
test('bramka Valhalli nietknięta (SHA-256 z f6ea2bf); brak API OSM; jeden serwer Overpass; jedno miejsce wysyłania', () => {
  assert.equal(createHash('sha256').update(readFileSync(new URL('../' + APP + 'valhalla-gate.js', import.meta.url))).digest('hex'), 'b8c81c508ec7d99fd677b134f8da6db69c08d8bce04480b9659f4071827a5259');
  for (const f of ['planner.html', 'index.html', 'overpass-gate.js', 'planner-road-audit.js']) { assert.ok(!read(APP + f).includes('api.openstreetmap.org'), f); assert.equal(read(APP + f), read('docs/' + APP + f), f); }
  assert.deepEqual(code.match(/https?:\/\/[^'"]+/g), ['https://ovp.dresel.systems/api/interpreter']); assert.equal(code.split('env.fetch(').length, 2); assert.equal(planner.split('OVERPASS.send(').length, 2); assert.equal(planner.split('/api/interpreter').length, 1);
  for (const x of ['innerHTML', 'sessionStorage', 'console.', 'steal', 'XMLHttpRequest', 'eval(']) assert.ok(!code.includes(x), x);
});
test('E2 nie jest wdrożone; opisany wyłącznik; teksty mówią o obu odbiorcach, 14 dniach, pośredniku i odtwarzaniu trasy', () => {
  assert.ok(!/barrier/.test(code) && !/barrier/.test(read(APP + 'planner-road-audit.js'))); assert.ok(planner.includes('const ROAD_CHECK_ON=true')); const q = planner.slice(planner.indexOf('function roadCheckQuestion'), planner.indexOf('async function runRoadCheck'));
  for (const x of ['Valhalla/FOSSGIS', 'dresel.systems', '14 dni', 'pośrednika', 'odtworzyć przybliżony przebieg', 'Na planowanie trasy zostanie']) assert.ok(q.includes(x), x); const run = planner.slice(planner.indexOf('async function runRoadCheck'), planner.indexOf("el('road-check-run').addEventListener")); assert.ok(run.indexOf('OVERPASS.ready(') < run.indexOf('gateSend(')); assert.ok(!/localStorage|sessionStorage|indexedDB/.test(run));
});
