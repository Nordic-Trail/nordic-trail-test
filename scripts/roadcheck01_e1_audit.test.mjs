// ROADCHECK-01 E1, korekta po audycie: P1 (Retry-After przy HTTP 200) i P2 (HTTP 400 między kartami).
// Na paczce a5903947… testy P1 i P2 celowo ZAWODZĄ: potwierdzają błędy. Po korekcie muszą przejść. Bez sieci.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/', G = require('../' + APP + 'overpass-gate.js'), A = require('../' + APP + 'planner-road-audit.js');
const T0 = Date.UTC(2026, 11, 30, 12), MIN = 60000, HOUR = 60 * MIN;
const ok = (list, extra = {}) => JSON.stringify({ osm3s: { timestamp_osm_base: '2026-12-29T00:00:00Z' }, elements: list.map((id) => ({ type: 'way', id, tags: { highway: 'primary' } })), ...extra });
const settle = async () => { for (let i = 0; i < 300; i++) await Promise.resolve(); };

// Świat: zegar, IndexedDB, localStorage i blokady wspólne dla kart. dbDown/copyDown: awaria zapisu.
function world() {
  const w = { now: T0, raw: undefined, copy: null, held: null, sent: [], timers: [], tabs: [], online: true, dbDown: false, copyDown: false, reads: 0 }; let id = 0;
  w.tick = async (ms) => { const end = w.now + ms; await settle(); for (;;) { const t = w.timers.filter((x) => x.at <= end && !x.tab.dead).sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t) break; w.timers.splice(w.timers.indexOf(t), 1); w.now = Math.max(w.now, t.at); t.f(); await settle(); } w.now = end; await settle(); };
  w.tab = (respond = () => ({ text: ok([1]) })) => {
    const tab = { dead: false }, stuck = () => new Promise(() => {});
    const env = {
      now: () => w.now, online: () => w.online, setTimeout: (f, ms) => { const t = { id: ++id, at: w.now + ms, f, tab }; w.timers.push(t); return t; }, clearTimeout: (t) => { const i = w.timers.indexOf(t); if (i >= 0) w.timers.splice(i, 1); },
      transact: async (fn) => { await null; if (tab.dead) return stuck(); if (w.dbDown) throw Error('zapis'); const r = fn(w.raw === undefined ? undefined : structuredClone(w.raw)); w.raw = structuredClone(r.state); return r; },
      read: async () => { if (w.dbDown) throw Error('odczyt'); return w.raw; },
      backup: { read: () => { if (w.copyDown) throw Error('kopia'); return structuredClone(w.copy); }, write: (b) => { if (w.copyDown) throw Error('kopia'); w.copy = structuredClone(b); }, clear: () => { if (w.copyDown) throw Error('kopia'); w.copy = null; } },
      post: () => { for (const t of w.tabs) if (t !== tab && !t.dead) void t.gate.refresh(); },
      locks: { request: async (name, o, cb) => { assert.equal(name, 'nt-overpass-v1'); assert.equal(o.ifAvailable, true); if (w.held) return cb(null); w.held = tab; try { return await cb({}); } finally { if (w.held === tab && !tab.dead) w.held = null; } } },
      fetch: (url, o) => new Promise((res, rej) => {
        const r = respond(w.sent.length), h = r.headers || { 'Content-Type': 'application/json' }; w.sent.push({ at: w.now, url, o, state: structuredClone(w.raw) });
        o.signal.addEventListener('abort', () => rej(Error('abort')));
        env.setTimeout(() => { if (tab.dead) return; if (r.net) return rej(new TypeError('net')); r.onHeaders?.();
          res({ status: r.status || 200, headers: { get: (k) => h[k] ?? null }, text: () => { w.reads++; w.atBody = { raw: structuredClone(w.raw), copy: structuredClone(w.copy) }; return new Promise((y, n) => { o.signal.addEventListener('abort', () => n(Error('abort'))); env.setTimeout(() => r.cut ? n(new TypeError('cut')) : y(r.text ?? ''), r.bodyMs ?? 50); }); } }); }, r.ms ?? 100);
      })
    };
    tab.gate = G.create(env); tab.close = () => { tab.dead = true; if (w.held === tab) w.held = null; };
    tab.send = (x = {}) => { const p = {}; const list = x.ids || [1]; tab.gate.send({ ids: list, verify: (t) => A.parseWays(t, list), ...x }).then((v) => { p.value = v; }, (e) => { p.error = e; }); return p; };
    tab.go = async (x, ms = 1000) => { const p = tab.send(x); await w.tick(ms); return p; };
    tab.ready = async (x) => { let e = null; tab.gate.ready(x).catch((q) => { e = q; }); await w.tick(0); return e?.code || 'ok'; };
    w.tabs.push(tab); return tab;
  };
  return w;
}

const J = 'application/json', BAD = [
  ['niepoprawny JSON', { text: '{"elements":[' }], ['remark', { text: ok([1], { remark: 'runtime error' }) }], ['zły Content-Type', { text: ok([1]), type: 'text/html' }],
  ['przekroczony rozmiar', { text: ' '.repeat(2000001) }], ['przerwany odczyt', { cut: true }], ['limit czasu w trakcie treści', { bodyMs: 99999 }]];
const reply = (x, retry) => ({ ...x, headers: { 'Content-Type': x.type || J, ...(retry === null ? {} : { 'Retry-After': retry }) } });

for (const [name, x] of BAD) {
  test('P1 HTTP 200, ' + name + ', Retry-After 7200: przerwa 2 godziny', async () => {
    const w = world(), t = w.tab((i) => i ? { text: ok([1]) } : reply(x, '7200')); await t.go({}, 45000); assert.ok(w.raw.pauseUntil >= T0 + 2 * HOUR, 'przerwa tylko ' + Math.round((w.raw.pauseUntil - T0) / 1000) + ' s');
    for (const at of [401000, HOUR, 2 * HOUR]) { w.now = T0 + at; await t.go({ probe: true }); assert.equal(w.sent.length, 1, 'ponowna wysyłka po ' + at / 1000 + ' s'); }
  });
  test('P1 HTTP 200, ' + name + ', nieczytelny Retry-After: 60 minut i stan nierozstrzygnięty', async () => {
    const w = world(), t = w.tab(() => reply(x, 'jutro')); await t.go({}, 45000); assert.ok(w.raw.pauseUntil >= T0 + HOUR, 'przerwa tylko ' + Math.round((w.raw.pauseUntil - T0) / 1000) + ' s'); w.now = T0 + 900 * HOUR; assert.equal(await t.ready(), 'unresolved');
  });
}
test('P1 HTTP 200 z Retry-After: termin zapisany w liczniku i kopii przed odczytem treści', async () => { const w = world(); await w.tab(() => reply({ cut: true }, '7200')).go(); assert.ok(w.atBody.raw.pauseUntil >= T0 + 2 * HOUR, 'licznik'); assert.ok(w.atBody.copy?.until >= T0 + 2 * HOUR, 'kopia'); });
test('P1 karta zamknięta w trakcie treści 200, Retry-After 7200: druga karta zna termin', async () => { const w = world(), a = w.tab(() => reply({ text: ok([1]), bodyMs: 9000 }, '7200')), b = w.tab(); a.send(); await w.tick(1000); a.close(); w.now = T0 + HOUR; assert.equal(await b.ready({ probe: true }), 'pause'); });

test('P2 HTTP 400: druga karta nie wysyła odrzuconego zapytania po przerwie', async () => { const w = world(), a = w.tab(() => ({ status: 400 })), b = w.tab(() => ({ status: 400 })); await a.go({ ids: [987654321] }); w.now += 100 * HOUR; await b.go({ ids: [987654321], probe: true }); assert.equal(w.sent.length, 1); });
test('P2 HTTP 400: także po odświeżeniu strony i zamknięciu pierwszej karty', async () => { const w = world(), a = w.tab(() => ({ status: 400 })); await a.go({ ids: [987654321] }); a.close(); w.now += 100 * HOUR; const b = w.tab(() => ({ status: 400 })); await b.go({ ids: [987654321], probe: true }); assert.equal(w.sent.length, 1); });
test('P2 HTTP 400: bramka nie przechowuje treści zapytania w pamięci', async () => {
  const kept = [], add = Set.prototype.add; Set.prototype.add = function (v) { if (typeof v === 'string' && v.includes('987654321')) kept.push(v); return add.call(this, v); };
  try { const w = world(); await w.tab(() => ({ status: 400 })).go({ ids: [987654321] }); assert.ok(!JSON.stringify([w.raw, w.copy]).includes('987654321')); } finally { Set.prototype.add = add; } assert.deepEqual(kept, []);
});

test('KONTROLA (ma przechodzić przed i po): bez Retry-After błędna treść nadal daje 5 minut; 504 z 7200 daje 2 godziny', async () => {
  let w = world(); await w.tab(() => reply({ text: '{' }, null)).go(); assert.equal(w.raw.pauseUntil, T0 + 150 + 5 * MIN); w = world(); await w.tab(() => ({ status: 504, headers: { 'Retry-After': '7200' } })).go(); assert.equal(w.raw.pauseUntil, T0 + 100 + 2 * HOUR);
});
