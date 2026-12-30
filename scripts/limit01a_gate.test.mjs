// LIMIT-01A: valhalla-gate.js — limit, okno, odstęp, pauzy, kolejka kart. Sztuczny zegar, pamięć i blokady; bez sieci.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/', G = require('../' + APP + 'valhalla-gate.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), T0 = 1_800_000_000_000, MIN = 60000, HOUR = 3600000;

// Świat: jeden zegar, jedna pamięć i jeden menedżer blokad, wspólne dla kart.
function world() {
  const w = { now: T0, raw: undefined, copy: undefined, copyBroken: false, timers: [], active: 0, maxActive: 0, sent: [], held: false, queue: [], writes: 0, broken: false, online: true, tabs: [] };
  const settle = async () => { for (let i = 0; i < 400; i++) await Promise.resolve(); };
  w.tick = async (ms) => { const end = w.now + ms; await settle(); for (;;) { const t = w.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t) break; w.timers.splice(w.timers.indexOf(t), 1); w.now = Math.max(w.now, t.at); t.f(); await settle(); } w.now = end; await settle(); };
  let id = 0;
  const next = () => { if (w.held || !w.queue.length) return; w.queue.shift()(); };
  w.tab = (respond = () => ({ status: 200, text: '{}' })) => {
    const tab = { dead: false };
    const env = {
      now: () => w.now, online: () => w.online, setTimeout: (f, ms) => { const t = { id: ++id, at: w.now + Math.max(0, ms), f: () => { if (!tab.dead) f(); } }; w.timers.push(t); return t; }, clearTimeout: (t) => { const i = w.timers.indexOf(t); if (i >= 0) w.timers.splice(i, 1); },
      transact: async (fn) => { await null; if (tab.dead) return new Promise(() => {}); if (w.broken || (w.failEnd > 0 && w.raw?.open && w.failEnd--)) throw Error('pamięć'); const r = fn(w.raw === undefined ? undefined : structuredClone(w.raw)); w.raw = structuredClone(r.state); w.writes++; return r; },
      read: async () => { if (w.broken) throw Error('pamięć'); return w.raw; }, keep: async () => { if (w.broken) throw Error('pamięć'); return { put: (s) => { if (w.broken || w.failLeave) throw Error('pamięć'); w.raw = structuredClone(s); }, close() {} }; }, onLeave: (f) => { tab.leave = f; }, backup: { read: () => { if (w.copyBroken) throw Error('kopia'); return w.copy === undefined ? null : structuredClone(w.copy); }, write: (b) => { if (w.copyBroken) throw Error('kopia'); w.copy = structuredClone(b); }, clear: () => { if (w.copyBroken) throw Error('kopia'); w.copy = undefined; } }, post: () => { for (const t of w.tabs) if (t !== tab && !t.dead) void t.gate.refresh(); },
      locks: { request: (name, { signal }, cb) => new Promise((res, rej) => {
        const start = () => { w.held = true; tab.release = () => { w.held = false; next(); }; Promise.resolve().then(cb).then(res, rej).finally(() => { if (!tab.dead) tab.release(); }); };
        if (!w.held) return start(); w.queue.push(start); signal.addEventListener('abort', () => { const i = w.queue.indexOf(start); if (i >= 0) { w.queue.splice(i, 1); rej(Object.assign(Error('abort'), { name: 'AbortError' })); } }); }) },
      fetch: (url, o) => new Promise((res, rej) => {
        const r = respond(w.sent.length); w.active++; w.maxActive = Math.max(w.maxActive, w.active); const entry = { at: w.now, url, o, tab, state: structuredClone(w.raw) }; w.sent.push(entry);
        let over = false; const end = () => { if (!over) { over = true; w.active--; entry.end = w.now; } }; tab.kill = end;
        o.signal.addEventListener('abort', () => { end(); rej(Object.assign(Error('abort'), { name: 'AbortError' })); });
        const h = r.headers || {}, bodyMs = r.bodyMs || 0;
        env.setTimeout(() => { if (over) return; if (r.net) { end(); return rej(new TypeError('Failed to fetch')); }
          res({ ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: (k) => h[k] ?? null }, text: () => new Promise((y, n) => { o.signal.addEventListener('abort', () => n(Object.assign(Error('abort'), { name: 'AbortError' }))); env.setTimeout(() => { if (over) return n(Error('abort')); end(); r.cut ? n(new TypeError('cut')) : y(r.text ?? ''); }, bodyMs); }) }); }, r.ms ?? 100);
      })
    };
    tab.gate = G.create(env); tab.close = ({ crash = false } = {}) => { if (!crash) tab.leave(); tab.dead = true; tab.kill?.(); if (w.held) tab.release?.(); }; w.tabs.push(tab);
    tab.probe = (x = {}) => tab.send({ probe: true, verify: (t) => { if (t !== '{}') throw Error('zła odpowiedź'); }, ...x });
    tab.send = (x = {}) => { const p = { done: false }; p.promise = tab.gate.send({ url: 'u', body: 'b', timeout: 14000, maxLength: 1000, ...x }).then((v) => { p.done = true; p.value = v; }, (e) => { p.done = true; p.error = e; }); return p; };
    return tab;
  };
  return w;
}
const base = (x = {}) => ({ ...G.fresh(), ...x });

test('sześć prób przechodzi, siódma odmówiona bez wysłania; odnowienie po 15 minutach od pierwszej, nie od ostatniej', async () => {
  const w = world(), t = w.tab(); for (let i = 0; i < 6; i++) { const p = t.send(); await w.tick(2000); assert.equal(p.error, undefined); }
  let p = t.send(); await w.tick(10); assert.equal(p.error.code, 'limit'); assert.equal(p.error.counted, false); assert.equal(w.sent.length, 6); assert.match(p.error.message, /limit 6 zapytań\. Odnowienie o \d\d:\d\d/);
  assert.equal(w.raw.windowStart, T0); w.now = T0 + 15 * MIN - 1; p = t.send(); await w.tick(0); assert.equal(p.error.code, 'limit');
  await w.tick(1); p = t.send(); await w.tick(200); assert.equal(p.value, '{}'); assert.deepEqual([w.raw.used, w.raw.windowStart], [1, T0 + 15 * MIN]);
});
test('licznik zapisany przed wysłaniem; blokada do końca treści i zapisu stanu', async () => {
  const w = world(), a = w.tab(() => ({ status: 200, text: 'x', ms: 500, bodyMs: 3000 })), b = w.tab(); const p = a.send(), q = b.send(); await w.tick(400);
  assert.deepEqual([w.sent[0].state.used, w.sent[0].state.open], [1, true]); await w.tick(2900); assert.equal(w.sent.length, 1, 'treść w trakcie: B czeka'); assert.equal(p.done, false);
  await w.tick(3000); assert.equal(p.value, 'x'); assert.equal(w.sent.length, 2); assert.equal(w.sent[1].state.lastEnd, w.sent[0].end, 'B widzi zapisany koniec A'); assert.ok(w.sent[1].at - w.sent[0].end >= 1000); assert.equal(q.value, '{}'); assert.equal(w.maxActive, 1);
});
test('odstęp: 1650 ms od startu i 1000 ms od końca, zależnie co później', async () => {
  for (const [ms, gap] of [[100, 1650], [5000, 6000]]) { const w = world(), t = w.tab(() => ({ status: 200, ms })); t.send(); t.send(); await w.tick(20000); assert.equal(w.sent[1].at - w.sent[0].at, gap); }
});
test('trzy karty naraz: nigdy dwa zapytania, razem najwyżej 6', async () => {
  const w = world(), tabs = [w.tab(() => ({ status: 200, ms: 700 })), w.tab(() => ({ status: 500, ms: 50 })), w.tab()], all = []; for (let i = 0; i < 4; i++) for (const t of tabs) all.push(t.send()); await w.tick(60000);
  assert.equal(w.sent.length, 6, JSON.stringify(all.map((p) => p.error?.code || 'ok'))); assert.equal(w.maxActive, 1); for (let i = 1; i < 6; i++) { assert.ok(w.sent[i].at - w.sent[i - 1].at >= 1650); assert.ok(w.sent[i].at - w.sent[i - 1].end >= 1000); }
  assert.equal(all.filter((p) => p.error?.code === 'limit').length, 6, JSON.stringify(all.map((p) => p.done ? p.error?.code || 'ok' : 'trwa')) + w.held + w.queue.length);
});
// Wersja 4: zamknięcie lub odświeżenie po wysłaniu, a przed poznaniem wyniku = stan nieznany, jak po awarii.
test('karta normalnie zamknięta przed odpowiedzią: próba policzona, stan nieznany bez terminu; po sekundzie, godzinie ani roku nic nie rusza', async () => {
  const w = world(), a = w.tab(() => ({ status: 200, ms: 9000 })), b = w.tab(); a.send(); await w.tick(4000); assert.equal(w.raw.open, true); a.close(); assert.deepEqual([w.raw.open, w.raw.unknown, w.raw.lastEnd, w.raw.used, w.raw.probeAt, w.raw.probeStep], [false, true, T0 + 4000, 1, T0 + 30000 + HOUR, 0]);
  for (const ms of [0, 1200, HOUR, 2 * HOUR, 365 * 24 * HOUR]) { await w.tick(ms); const p = b.send(); await w.tick(0); assert.equal(p.error.code, 'unknown', 'po ' + ms); } assert.equal(w.sent.length, 1);
});
test('zamknięcie przed opóźnioną odpowiedzią 429 z Retry-After 7200: druga karta (w kolejce i nowa) nie wysyła; wyjście tylko próbą kontrolną', async () => {
  const w = world(), a = w.tab(() => ({ status: 429, ms: 3000, headers: { 'Retry-After': '7200' } })), b = w.tab(), p = a.send(); await w.tick(1000); const q = b.send(); await w.tick(500); assert.equal(q.done, false, 'B czeka w kolejce'); a.close(); await w.tick(1500);
  assert.equal(p.done, false); assert.equal(q.error.code, 'unknown'); assert.equal(q.error.counted, false); assert.equal(w.copy, undefined, 'odmowa nie dotarła, więc nie ma jej kopii');
  const c = w.tab(); for (const at of [2500, HOUR, 2 * HOUR - 1, 2 * HOUR + 4000, 25 * HOUR]) { w.now = T0 + at; for (const t of [b, c]) { const r = t.send(); await w.tick(0); assert.equal(r.error.code, 'unknown'); } } assert.equal(w.sent.length, 1);
  const r = c.probe(); await w.tick(500); assert.equal(r.error, undefined); assert.equal(w.raw.unknown, false); assert.equal(w.sent.length, 2);
});
test('zamknięcie daje ten sam stan co awaria, także gdy zapis w pagehide się nie uda', async () => {
  const out = []; for (const o of [{ crash: true }, {}, { failLeave: true }]) { const w = world(), a = w.tab(() => ({ status: 200, ms: 9000 })), b = w.tab(); a.send(); await w.tick(4000); w.failLeave = o.failLeave; a.close({ crash: o.crash }); w.failLeave = false; const p = b.send(); await w.tick(0); assert.equal(p.error.code, 'unknown'); out.push(w.raw); }
  assert.deepEqual(out[1], out[0]); assert.deepEqual(out[2], out[0]);
});
test('odmowa dotarła, treść jeszcze nie: zamknięcie zachowuje znaną pauzę, bez kopii i bez stanu nieznanego', async () => {
  for (const [h, ms] of [[{ 'Retry-After': '7200' }, 2 * HOUR], [{}, 5 * MIN]]) { const w = world(); w.copyBroken = true; const a = w.tab(() => ({ status: 429, bodyMs: 5000, headers: h })), b = w.tab(); a.send(); await w.tick(1000); assert.equal(w.raw.open, true); a.close(); assert.deepEqual([w.raw.unknown, w.raw.open, w.raw.pauseUntil, w.raw.pauseCause], [false, false, T0 + 100 + ms, '429']);
    w.now = T0 + 99 + ms; let p = b.send(); await w.tick(0); assert.equal(p.error.code, 'pause'); await w.tick(1); p = b.send(); await w.tick(500); assert.equal(p.error, undefined); assert.equal(w.sent.length, 2); }
});
test('nagłówki 200 lub 500 dotarły, treść nie: wynik nadal niepoznany, zamknięcie zostawia stan nieznany', async () => {
  for (const status of [200, 500]) { const w = world(), a = w.tab(() => ({ status, bodyMs: 5000 })); a.send(); await w.tick(1000); a.close(); assert.deepEqual([w.raw.unknown, w.raw.open], [true, false], String(status)); }
});
test('strona wraca z pamięci przeglądarki albo planer anuluje w tym samym pagehide: spóźniony zapis nie kasuje stanu nieznanego, blokada wraca', async () => {
  for (const cancel of [false, true]) { const w = world(), a = w.tab(() => ({ status: 200, ms: 9000 })), b = w.tab(), c = new AbortController(), p = a.send({ signal: c.signal }); await w.tick(1000); a.leave(); if (cancel) c.abort(); const left = structuredClone(w.raw); await w.tick(5000); assert.equal(p.error.code, 'cancelled'); assert.equal(left.unknown, true); assert.deepEqual(w.raw, left); assert.equal(w.held, false);
    for (const t of [a, b]) { const q = t.send(); await w.tick(0); assert.equal(q.error.code, 'unknown'); } assert.equal(w.sent.length, 1); }
});
test('przeglądarka przerywa zapytanie tuż przed pagehide: błąd połączenia nie uchodzi za wynik', async () => {
  for (const [ms, unknown] of [[0, true], [900, true], [1100, false]]) { const w = world(), a = w.tab(() => ({ net: true, ms: 500 })), b = w.tab(), p = a.send(); await w.tick(500); assert.equal(p.error.code, 'net', 'planer wie od razu'); assert.equal(w.raw.open, true); await w.tick(ms); a.close(); await w.tick(2 * MIN); const q = b.send(); await w.tick(500); assert.equal(q.error?.code, unknown ? 'unknown' : undefined); assert.equal(w.sent.length, unknown ? 1 : 2); }
});
test('pełna odpowiedź dotarła, zapis się nie udał, pamięć wraca i karta się zamyka: wynik znany, bez stanu nieznanego', async () => {
  const w = world(), a = w.tab(() => { w.failEnd = 2; return { status: 200, text: 'x' }; }), b = w.tab(), p = a.send(); await w.tick(300); assert.equal(p.value, 'x'); assert.equal(w.raw.open, true); a.close(); assert.deepEqual([w.raw.open, w.raw.unknown, w.raw.pauseUntil], [false, false, 0]); const q = b.send(); await w.tick(2500); assert.equal(q.error, undefined); assert.equal(w.sent.length, 2);
});
test('zamknięcie po zapisaniu licznika, a przed wysłaniem: nic nie wychodzi, próba policzona, bez stanu nieznanego', async () => {
  const w = world(), a = w.tab(), b = w.tab(); let left = false; a.gate.onChange(() => { if (w.raw?.open && !left) { left = true; a.leave(); } }); const p = a.send(); await w.tick(500); assert.equal(left, true); assert.equal(p.error.code, 'cancelled'); assert.equal(w.sent.length, 0); assert.deepEqual([w.raw.unknown, w.raw.open, w.raw.used, w.held], [false, false, 1, false]); const q = b.send(); await w.tick(2000); assert.equal(q.error, undefined);
});
test('awaria karty przed odpowiedzią: stan nieznany bez terminu; próba kontrolna najwcześniej po 60 min od najpóźniejszego końca', async () => {
  const w = world(), a = w.tab(() => ({ status: 200, ms: 9000 })), b = w.tab(); a.send(); await w.tick(4000); a.close({ crash: true }); assert.equal(w.raw.open, true); let p = b.send(); await w.tick(5000); assert.deepEqual([p.error.code, p.error.counted, p.error.stop], ['unknown', false, true]); assert.match(p.error.message, /Nie wiadomo, czy serwer tras zakończył/);
  assert.deepEqual([w.sent.length, w.raw.open, w.raw.unknown, w.raw.probeAt, w.raw.probeStep, w.raw.used], [1, false, true, T0 + 30000 + HOUR, 0, 1]);
  for (const d of [1, 7, 365]) { w.now = T0 + d * 24 * HOUR; p = b.send(); await w.tick(0); assert.equal(p.error.code, 'unknown', d + ' dni'); } assert.equal(w.sent.length, 1);
});
// Wersja 5: „Anuluj” zatrzymuje planer, nie zapytanie. Brak odpowiedzi do limitu czasu = stan nieznany.
const late429 = (ms, x = {}) => () => ({ status: 429, ms, headers: { 'Retry-After': '7200' }, ...x });
test('„Anuluj” po wysłaniu, 429 z Retry-After 7200 dociera później: planer wolny od razu, blokada trwa, pełna przerwa liczona od odpowiedzi', async () => {
  const w = world(), a = w.tab(late429(9000)), b = w.tab(), c = new AbortController(), p = a.send({ signal: c.signal }); await w.tick(1000); c.abort(); await w.tick(0); assert.deepEqual([p.error.code, p.error.counted, w.held, w.raw.open, w.active], ['cancelled', true, true, true, 1]);
  const own = [], q = b.send({ onQueue: (x) => own.push(['b', x]) }), r = a.send({ onQueue: (x) => own.push(['a', x]) }); await w.tick(7999); assert.deepEqual([q.done, r.done, w.sent.length], [false, false, 1]); assert.deepEqual(own, [['b', false], ['a', true]]); await w.tick(1);
  const until = T0 + 9000 + 2 * HOUR; assert.deepEqual([q.error.code, r.error.code, w.raw.pauseUntil, w.raw.pauseCause, w.raw.unknown], ['pause', 'pause', until, '429', false]); assert.equal(w.copy.until, until); assert.equal(p.error.code, 'cancelled');
  w.now = until - 1; for (const t of [a, b]) { const s = t.send(); await w.tick(0); assert.equal(s.error.code, 'pause'); } assert.equal(w.sent.length, 1); await w.tick(1); const s = b.send(); await w.tick(500); assert.equal(s.error, undefined, 'dopiero po pełnym czasie'); assert.equal(w.sent.length, 2);
});
for (const cancel of [false, true])
  test('429 z Retry-After 7200 spóźnione ponad limit czasu' + (cancel ? ', po „Anuluj”' : '') + ': stan nieznany bez terminu, nic nie wychodzi', async () => {
    const w = world(), a = w.tab(late429(20000)), b = w.tab(), c = new AbortController(), p = a.send({ signal: c.signal }); await w.tick(1000); if (cancel) c.abort(); const q = b.send(); await w.tick(12999); assert.equal(q.done, false); assert.equal(w.raw.open, true); await w.tick(1); assert.deepEqual([p.error.code, p.error.stop], [cancel ? 'cancelled' : 'timeout', true]); assert.equal(q.error.code, 'unknown'); assert.deepEqual([w.raw.unknown, w.raw.open, w.raw.probeAt, w.held], [true, false, T0 + 30000 + HOUR, false]);
    for (const at of [21000, HOUR, 2 * HOUR + 30000, 25 * HOUR]) { w.now = T0 + at; for (const t of [a, b]) { const s = t.send(); await w.tick(0); assert.equal(s.error.code, 'unknown'); } } assert.equal(w.sent.length, 1);
  });
test('„Anuluj”, a potem zamknięcie lub awaria karty: przed odpowiedzią stan nieznany, po odebranej odmowie dokładna przerwa', async () => {
  for (const crash of [false, true]) { const w = world(), a = w.tab(late429(9000)), b = w.tab(), c = new AbortController(); a.send({ signal: c.signal }); await w.tick(1000); c.abort(); await w.tick(2000); const q = b.send(); await w.tick(0); a.close({ crash }); await w.tick(10000); assert.equal(q.error.code, 'unknown'); assert.deepEqual([w.raw.unknown, w.raw.open, w.copy], [true, false, undefined]); w.now = T0 + 3 * HOUR; const r = b.send(); await w.tick(0); assert.equal(r.error.code, 'unknown'); assert.equal(w.sent.length, 1); }
  const w = world(); w.copyBroken = true; const a = w.tab(late429(3000, { bodyMs: 5000 })), b = w.tab(), c = new AbortController(); a.send({ signal: c.signal }); await w.tick(1000); c.abort(); await w.tick(3000); a.close(); assert.deepEqual([w.raw.unknown, w.raw.open, w.raw.pauseUntil], [false, false, T0 + 3000 + 2 * HOUR]); const q = b.send(); await w.tick(0); assert.equal(q.error.code, 'pause');
});
test('odmowa dotarła, a jej treść nie do limitu czasu: dokładna przerwa, także po „Anuluj”', async () => {
  for (const cancel of [false, true]) { const w = world(), a = w.tab(late429(1000, { bodyMs: 60000 })), c = new AbortController(), p = a.send({ signal: c.signal }); await w.tick(500); if (cancel) c.abort(); await w.tick(13500); assert.equal(p.error.code, cancel ? 'cancelled' : 'http'); assert.deepEqual([w.raw.unknown, w.raw.open, w.raw.pauseUntil, w.held], [false, false, T0 + 1000 + 2 * HOUR, false]); }
});
test('„Anuluj” i inne wyniki w tle: 200 nie blokuje, błąd połączenia daje 60 s; planer nie dostaje spóźnionego wyniku', async () => {
  for (const [r, code] of [[{ status: 200, ms: 3000 }, undefined], [{ net: true, ms: 3000 }, 'pause']]) { const w = world(), a = w.tab((n) => (n ? { status: 200 } : r)), c = new AbortController(), p = a.send({ signal: c.signal }); await w.tick(500); c.abort(); await w.tick(5000); assert.deepEqual([p.error.code, p.value, w.raw.open, w.raw.unknown], ['cancelled', undefined, false, false]); const q = a.send(); await w.tick(500); assert.equal(q.error?.code, code); if (code) assert.equal(w.raw.pauseUntil, T0 + 3000 + MIN); }
});
test('„Anuluj” dokładnie w chwili wysyłania (onSend): nic nie wychodzi, bez stanu nieznanego', async () => { const w = world(), a = w.tab(), c = new AbortController(), p = a.send({ signal: c.signal, onSend: () => c.abort() }); await w.tick(500); assert.deepEqual([p.error.code, w.sent.length, w.raw.open, w.raw.unknown, w.held], ['cancelled', 0, false, false, false]); });
// Zgłoszenie z audytu: 429 + Retry-After: 3600, dwa nieudane zapisy końca, pamięć wraca, wysyła druga karta.
const lost = async (w, o = {}) => { w.copyBroken = !o.copy; const a = w.tab(() => { w.failEnd = o.fails ?? 2; return { status: 429, headers: { 'Retry-After': '3600' } }; }), b = w.tab(), p = a.send(); await w.tick(500); assert.equal(p.error.code, 'http'); assert.deepEqual([w.raw.open, w.raw.pauseUntil, w.failEnd], [true, 0, o.left ?? 0], 'pauza nie jest zapisana'); return { a, b, end: w.sent[0].end }; };
test('429 + Retry-After 3600, dwa nieudane zapisy, pamięć wraca, karta A działa: B czeka na blokadzie, A dokańcza zapis z pełną pauzą', async () => {
  const w = world(), { a, b, end } = await lost(w); assert.equal(w.held, true, 'A nie oddała blokady'); const p = b.send(); await w.tick(400); assert.equal(p.done, false); await w.tick(3000); assert.equal(p.error.code, 'pause'); assert.equal(w.sent.length, 1);
  assert.deepEqual([w.raw.open, w.raw.pauseUntil, w.raw.pauseCause, w.held], [false, end + HOUR, '429', false]); w.now = end + HOUR - 1; for (const t of [a, b]) { const q = t.send(); await w.tick(0); assert.equal(q.error.code, 'pause'); } assert.equal(w.sent.length, 1); await w.tick(1); const q = b.send(); await w.tick(500); assert.equal(w.sent.length, 2);
});
test('jak wyżej, ale pamięć karty A nie wraca: B nigdy nie wysyła, dopóki A działa; A też nie', async () => {
  const w = world(), { a, b } = await lost(w, { fails: 1e9, left: 1e9 - 2 }); for (let i = 0; i < 20; i++) { const p = b.send(), q = a.send(); await w.tick(400000); assert.equal(p.error.code, 'busy'); assert.ok(['pause', 'unavailable'].includes(q.error.code)); } assert.ok(w.now - T0 > 2 * HOUR); assert.equal(w.sent.length, 1); assert.equal(w.raw.open, true);
  assert.match(a.gate.describe(), /Nie udało się zapisać wyniku/); w.failEnd = 0; await w.tick(31000); assert.equal(w.raw.open, false); const p = b.send(); await w.tick(500); assert.equal(p.error, undefined, 'po zapisie i upływie pauzy działa');
});
for (const [name, o] of [['zamknięta, zapis przy zamykaniu udany', {}], ['zamknięta, zapis przy zamykaniu nieudany', { failLeave: true }], ['zakończona awarią', { crash: true }], ['zakończona awarią, kopia działa', { crash: true, copy: true }]])
  test('jak wyżej, karta A ' + name + ': odzyskanie pamięci nie odblokowuje B', async () => {
    const w = world(), { a, b, end } = await lost(w, { fails: 1e9, left: 1e9 - 2, copy: o.copy }); await w.tick(100); w.failLeave = o.failLeave; a.close({ crash: o.crash }); w.failEnd = 0; w.failLeave = false; w.copyBroken = false;
    const known = !o.failLeave && (!o.crash || o.copy), c = w.tab(); for (const t of [b, c]) { const p = t.send(); await w.tick(5000); assert.equal(p.error.code, known ? 'pause' : 'unknown'); assert.equal(p.error.counted, false); } assert.equal(w.raw.unknown, !known); if (known) assert.deepEqual([w.raw.pauseUntil, w.raw.pauseCause], [end + HOUR, '429']);
    w.now = end + HOUR - 1; let p = b.send(); await w.tick(0); assert.ok(p.error); assert.equal(w.sent.length, 1); await w.tick(1); p = b.send(); await w.tick(500); assert.equal(w.sent.length, known ? 2 : 1, 'po godzinie rusza tylko przerwa o znanym czasie');
  });
// Retry-After: 7200, nieudany zapis i awaria karty.
const lost2h = async (w, copy) => { w.copyBroken = !copy; const a = w.tab(() => { w.failEnd = 1e9; return { status: 429, headers: { 'Retry-After': '7200' } }; }), p = a.send(); await w.tick(500); assert.equal(p.error.code, 'http'); a.close({ crash: true }); w.failEnd = 0; w.copyBroken = false; return w.sent[0].end; };
test('429 + Retry-After 7200, nieudany zapis, awaria karty, kopia działa: dokładna przerwa, dopiero po niej wysyłanie', async () => {
  const w = world(), b = w.tab(), end = await lost2h(w, true); for (const at of [1000, HOUR, HOUR + 31000, 2 * HOUR - 1]) { w.now = end + at; const p = b.send(); await w.tick(0); assert.deepEqual([p.error.code, p.error.until], ['pause', end + 2 * HOUR]); assert.equal(w.sent.length, 1); }
  assert.deepEqual([w.raw.unknown, w.raw.pauseUntil], [false, end + 2 * HOUR]); await w.tick(1); const p = b.send(); await w.tick(500); assert.equal(p.error, undefined); assert.equal(w.sent.length, 2); assert.equal(w.copy, undefined, 'kopia posprzątana po przerwie');
});
test('429 + Retry-After 7200, nieudany zapis i awaria karty, bez kopii: upływ godziny ani dowolny czas nie odblokowuje wysyłania', async () => {
  const w = world(), b = w.tab(), end = await lost2h(w, false);
  for (const at of [1000, HOUR - 1, HOUR + 31000, 2 * HOUR - 1, 2 * HOUR + 1000, 25 * HOUR, 1000 * HOUR]) { w.now = end + at; const q = b.send(); await w.tick(0); assert.equal(q.error?.code, 'unknown', 'po ' + at / HOUR + ' h'); assert.equal(w.sent.length, 1); }
  await w.tick(3 * HOUR); assert.equal(w.sent.length, 1, 'nic nie wychodzi samo');
});
// ---------- próba kontrolna ----------
const unknown = (x = {}) => base({ windowStart: T0 - 2 * HOUR, used: 1, lastStart: T0 - 2 * HOUR, lastEnd: T0 - 2 * HOUR, unknown: true, probeAt: T0, probeStep: 0, ...x });
test('próba kontrolna: przed czasem i w trakcie znanej przerwy odrzucona; bez stanu nieznanego niepotrzebna', async () => {
  const w = world(), t = w.tab(); w.raw = unknown({ probeAt: T0 + 1000 }); let p = t.probe(); await w.tick(0); assert.equal(p.error.code, 'unknown'); w.raw = unknown({ pauseUntil: T0 + HOUR, pauseCause: '429' }); p = t.probe(); await w.tick(0); assert.equal(p.error.code, 'unknown'); assert.equal(p.error.until, T0 + HOUR); w.raw = undefined; p = t.probe(); await w.tick(0); assert.deepEqual([p.error.code, p.error.counted], ['resolved', false]); assert.equal(w.sent.length, 0);
});
test('próba kontrolna udana: w trakcie stan nadal nieznany, po zapisie odblokowany; zużywa limit', async () => {
  const w = world(), t = w.tab(); w.raw = unknown(); const p = t.probe(); await w.tick(50); assert.deepEqual([w.raw.unknown, w.raw.open, w.raw.used], [true, true, 1]); await w.tick(200); assert.equal(p.value, '{}'); assert.deepEqual([w.raw.unknown, w.raw.probeAt, w.raw.probeStep, w.raw.open], [false, 0, 0, false]); const q = t.send(); await w.tick(3000); assert.equal(q.error, undefined); assert.equal(w.sent.length, 2);
});
for (const [name, r, code] of [['HTTP 500', { status: 500 }, 'http'], ['HTTP 400', { status: 400 }, 'http'], ['429 bez Retry-After', { status: 429 }, 'http'], ['429 z błędnym Retry-After', { status: 429, headers: { 'Retry-After': 'x' } }, 'http'], ['błąd połączenia', { net: true }, 'net'], ['limit czasu', { status: 200, ms: 99999 }, 'timeout'], ['HTTP 200 z błędną treścią', { status: 200, text: '<html>' }, 'invalid']])
  test('próba kontrolna nierozstrzygnięta (' + name + '): stan nadal nieznany, kolejna po 2, 4, 8, potem co 24 h', async () => {
    const w = world(), t = w.tab(() => r); w.raw = unknown(); for (const h of [2, 4, 8, 24, 24]) { const n = w.sent.length, p = t.probe(); await w.tick(15000); assert.equal(p.error.code, code); assert.equal(w.sent.length, n + 1); assert.deepEqual([w.raw.unknown, w.raw.probeAt], [true, w.sent.at(-1).end + h * HOUR]); w.now = w.raw.probeAt - 1; for (const f of ['send', 'probe']) { const q = t[f](); await w.tick(0); assert.equal(q.error.code, 'unknown'); } assert.equal(w.sent.length, n + 1); await w.tick(1); }
  });
test('próba kontrolna: odmowa z dokładnym Retry-After zastępuje stan nieznany dokładną przerwą', async () => {
  const w = world(), t = w.tab(() => ({ status: 429, headers: { 'Retry-After': '7200' } })); w.raw = unknown(); const p = t.probe(); await w.tick(500); assert.equal(p.error.code, 'http'); const end = w.sent[0].end; assert.deepEqual([w.raw.unknown, w.raw.pauseUntil], [false, end + 2 * HOUR]); w.now = end + 2 * HOUR - 1; let q = t.send(); await w.tick(0); assert.equal(q.error.code, 'pause'); await w.tick(1); q = t.send(); await w.tick(500); assert.equal(w.sent.length, 2);
});
test('awaria karty podczas próby kontrolnej: stan nadal nieznany, następna po 2 h; także gdy odpowiedź przyszła, a zapis się nie udał', async () => {
  for (const late of [false, true]) { const w = world(), a = w.tab(() => { if (late) w.failEnd = 1e9; return { status: 200, ms: late ? 100 : 9000 }; }), b = w.tab(); w.raw = unknown(); const p = a.probe(); await w.tick(1000); assert.equal(p.done, late); a.close({ crash: true }); w.failEnd = 0; assert.deepEqual([w.raw.unknown, w.raw.open], [true, true]);
    const q = b.send(); await w.tick(100); assert.equal(q.error.code, 'unknown'); assert.deepEqual([w.raw.unknown, w.raw.open, w.raw.probeStep], [true, false, 1]); assert.ok(w.raw.probeAt >= w.sent[0].at + 2 * HOUR); w.now = w.raw.probeAt; const r = b.probe(); await w.tick(500); assert.equal(r.error, undefined); assert.equal(w.raw.unknown, false); assert.equal(w.sent.length, 2); }
});
test('awaria podczas próby kontrolnej po odmowie 7200 s: kopia zachowuje dokładny czas, bez kopii stan nieznany', async () => {
  for (const copy of [true, false]) { const w = world(); w.copyBroken = !copy; const a = w.tab(() => { w.failEnd = 1e9; return { status: 429, headers: { 'Retry-After': '7200' } }; }), b = w.tab(); w.raw = unknown(); a.probe(); await w.tick(500); a.close({ crash: true }); w.failEnd = 0; w.copyBroken = false; w.now = w.sent[0].end + 2 * HOUR - 1; let q = b.send(); await w.tick(0); assert.equal(q.error.code, copy ? 'pause' : 'unknown'); await w.tick(40000); q = b.send(); await w.tick(500); assert.equal(w.sent.length, copy ? 2 : 1); }
});
test('normalne zamknięcie karty podczas próby kontrolnej nie odblokowuje', async () => { const w = world(), a = w.tab(() => ({ status: 200, ms: 9000 })), b = w.tab(); w.raw = unknown(); a.probe(); await w.tick(1000); a.close(); assert.deepEqual([w.raw.unknown, w.raw.open, w.raw.probeStep], [true, false, 1]); const q = b.send(); await w.tick(0); assert.equal(q.error.code, 'unknown'); assert.equal(w.sent.length, 1); });
test('dwie karty klikają próbę naraz: wychodzi dokładnie jedna, niezależnie od jej wyniku', async () => {
  for (const [r, second] of [[{ status: 200, text: '{}', ms: 800 }, 'resolved'], [{ status: 500, ms: 800 }, 'unknown'], [{ status: 429, ms: 800, headers: { 'Retry-After': '7200' } }, 'resolved']]) { const w = world(), a = w.tab(() => r), b = w.tab(() => r); w.raw = unknown(); const p = a.probe(), q = b.probe(); await w.tick(10000); assert.equal(w.sent.length, 1); assert.equal(w.maxActive, 1); assert.deepEqual([p.done, q.error.code, q.error.counted], [true, second, false]); }
});
test('próba kontrolna anulowana przed wysłaniem lub przy wyczerpanym limicie: nic nie wychodzi, termin bez zmian', async () => {
  const w = world(), t = w.tab(); w.raw = unknown(); let p = t.probe({ check: () => 'Zgoda została wycofana.' }); await w.tick(100); assert.equal(p.error.code, 'cancelled'); assert.deepEqual([w.sent.length, w.raw.probeAt], [0, T0]); w.raw = unknown({ used: 6, windowStart: T0 - 1000 }); p = t.probe(); await w.tick(100); assert.equal(p.error.code, 'limit'); assert.deepEqual([w.sent.length, w.raw.unknown, w.raw.probeStep, w.raw.probeAt], [0, true, 0, T0]);
});
test('kopia przerwy: tylko wydłuża; uszkodzona jest pomijana i niczego nie odblokowuje', () => {
  const b = { v: 1, attempt: T0, until: T0 + HOUR, cause: '429', exact: true }; assert.equal(G.decide(undefined, T0 + 5000, { backup: b }).action, 'pause', 'także po utracie głównego zapisu'); assert.equal(G.decide(base({ used: 1, windowStart: T0, pauseUntil: T0 + 5 * HOUR, pauseCause: '429' }), T0 + 5000, { backup: b }).until, T0 + 5 * HOUR);
  const open = base({ used: 1, windowStart: T0, lastStart: T0, open: true }); assert.equal(G.decide(open, T0 + 5000, { backup: { ...b, attempt: T0 - 1 } }).action, 'unknown', 'kopia innej próby nie wyjaśnia tej'); for (const x of [null, 'x', {}, { ...b, v: 2 }, { ...b, until: NaN }, { ...b, trasa: 1 }, { ...b, cause: 'x' }]) assert.equal(G.decide(open, T0 + 5000, { backup: x }).action, 'unknown');
  assert.equal(G.decide(unknown(), T0, { backup: { ...b, until: T0 - 1 } }).action, 'unknown', 'miniona kopia nie kończy stanu nieznanego');
});
test('kopia zapisana natychmiast po statusie, przed odczytaniem treści odmowy', async () => { const w = world(), t = w.tab(() => ({ status: 429, bodyMs: 5000, headers: { 'Retry-After': '7200' } })); t.send(); await w.tick(200); assert.equal(w.raw.open, true); assert.deepEqual(w.copy, { v: 1, attempt: T0, until: T0 + 100 + 2 * HOUR, cause: '429', exact: true }); });
test('nieudany zapis końca po poprawnej odpowiedzi: planer dostaje wynik od razu, blokada czeka na zapis', async () => {
  const w = world(), a = w.tab(() => { w.failEnd = 2; return { status: 200, text: 'x' }; }), b = w.tab(), p = a.send(); await w.tick(200); assert.equal(p.value, 'x'); assert.equal(w.held, true); let q = a.send(); await w.tick(0); assert.deepEqual([q.error.code, q.error.counted], ['unavailable', false]); assert.match(q.error.message, /wstrzymane do czasu zapisu/);
  q = b.send(); await w.tick(5000); assert.equal(q.error, undefined); assert.equal(w.sent.length, 2); assert.equal(w.raw.used, 2); assert.equal(w.maxActive, 1);
});
test('stan nieznany: znana dłuższa przerwa zostaje, próba nadal policzona, termin nie rośnie przy sprawdzaniu, limit i pamięć go nie kasują', () => {
  const o = base({ windowStart: T0, used: 3, lastStart: T0, open: true }), d = G.decide(o, T0 + 5000); assert.deepEqual([d.action, d.until, d.state.used, d.state.open], ['unknown', T0 + 30000 + HOUR, 3, false]); assert.equal(G.decide(d.state, T0 + 60000).until, d.until);
  assert.equal(G.decide({ ...o, pauseUntil: T0 + 9 * HOUR, pauseCause: '429' }, T0 + 5000).until, T0 + 9 * HOUR); assert.equal(G.decide(o, T0 + 99 * HOUR).action, 'unknown'); assert.equal(G.decide({ ...o, used: 6 }, T0 + 16 * MIN).action, 'unknown'); assert.equal(G.decide(d.state, T0 - 9 * HOUR).action, 'unknown', 'zegar'); assert.ok(G.valid(d.state));
});
test('429, 403 i 503 bez Retry-After: wspólna pauza 5 min; inne kody bez pauzy', async () => {
  for (const status of [429, 403, 503]) { const w = world(), a = w.tab(() => ({ status })), b = w.tab(); const p = a.send(), q = b.send(); await w.tick(5000);
    assert.deepEqual([p.error.code, p.error.stop, p.error.counted], ['http', true, true]); assert.match(p.error.message, new RegExp('HTTP ' + status)); assert.equal(q.error.code, 'pause', 'karta w kolejce zatrzymana przed wysłaniem'); assert.equal(q.error.counted, false); assert.equal(w.sent.length, 1); assert.equal(w.raw.pauseUntil, w.sent[0].end + 5 * MIN); assert.equal(w.raw.pauseCause, String(status));
    await w.tick(5 * MIN); const r = b.send(); await w.tick(500); assert.equal(r.error, undefined); }
  for (const status of [400, 404, 500, 502]) { const w = world(), t = w.tab(() => ({ status })), p = t.send(); await w.tick(500); assert.deepEqual([p.error.stop, p.error.counted, w.raw.pauseUntil], [false, true, 0], String(status)); }
});
test('Retry-After: poprawna wartość nigdy nie jest skracana, także ponad dobę i ponad okno limitu', async () => {
  for (const [value, ms] of [['7200', 2 * 60 * MIN], ['172800', 48 * 60 * MIN], ['31536000', 31536000000], [new Date(T0 + 3 * 86400000).toUTCString(), 3 * 86400000], ['300', 300000], ['61', 61000], ['10', MIN], ['0', MIN]]) {
    const p = G.pauseFor(429, value, null, T0); assert.equal(p.until - T0, ms, value); assert.equal(p.exact, true); assert.ok(p.until - T0 >= (/^\d+$/.test(value) ? Number(value) * 1000 : 0));
  }
  const w = world(), t = w.tab(() => ({ status: 429, headers: { 'Retry-After': '172800' } })); t.send(); await w.tick(1000); const until = w.sent[0].end + 172800000; assert.equal(w.raw.pauseUntil, until);
  w.now = until - 1; let p = t.send(); await w.tick(0); assert.equal(p.error.code, 'pause'); assert.equal(w.sent.length, 1); await w.tick(1); p = t.send(); await w.tick(500); assert.equal(w.sent.length, 2, 'dopiero po pełnym czasie');
});
test('Retry-After jako data: zegar telefonu spieszący się nie skraca pauzy, gdy czytelny jest nagłówek Date', () => {
  const server = T0 - 10 * MIN, h = new Date(server + 20 * MIN).toUTCString(); assert.equal(G.retryAfter(h, new Date(server).toUTCString(), T0), 20 * MIN); assert.equal(G.retryAfter(h, null, T0), 10 * MIN);
});
test('Retry-After niepoprawny: pauza domyślna 5 min', () => { for (const v of [null, undefined, '', 'jutro', '-5', '1.5', '10s', '2026-12-28', 'Mon, 99 Foo 2026 00:00:00 GMT', {}]) assert.deepEqual(G.pauseFor(429, v, null, T0), { cause: '429', until: T0 + 5 * MIN, exact: false }, String(v)); });
test('nowa krótsza pauza nie skraca istniejącej; ogromna wartość nie psuje zapisu', () => {
  const s = G.finish(base({ used: 1, windowStart: T0, pauseUntil: T0 + 3600000, pauseCause: '429' }), T0, { pause: { cause: 'net', until: T0 + 60000, exact: false } }); assert.deepEqual([s.pauseUntil, s.pauseCause], [T0 + 3600000, '429']);
  const big = G.finish(base({ used: 1, windowStart: T0 }), T0, { pause: G.pauseFor(429, '9'.repeat(400), null, T0) }); assert.ok(G.valid(big)); assert.equal(G.decide(big, T0 + 1e12).action, 'pause');
});
test('odnowienie okna nie kasuje pauzy', () => assert.equal(G.decide(base({ used: 6, windowStart: T0, pauseUntil: T0 + 3600000, pauseCause: '429' }), T0 + 20 * MIN).action, 'pause'));
test('błąd połączenia, także w połowie treści: policzony, pauza 60 s; bez internetu brak pauzy', async () => {
  for (const r of [{ net: true }, { status: 200, cut: true }]) { const w = world(), t = w.tab(() => r), p = t.send(); await w.tick(500); assert.equal(p.done, true); assert.equal(w.raw.open, true, 'zapis czeka sekundę'); assert.match(t.gate.describe(), /przerwa po błędzie połączenia/); await w.tick(1000); assert.deepEqual([p.error.code, p.error.counted, p.error.stop, w.raw.used, w.raw.pauseCause], ['net', true, true, 1, 'net']); assert.equal(w.raw.pauseUntil, w.sent[0].end + MIN); }
  const w = world(), t = w.tab(() => { w.online = false; return { net: true }; }), p = t.send(); await w.tick(500); assert.match(t.gate.describe(), /Zapisywanie wyniku/); await w.tick(1000); assert.deepEqual([p.error.code, w.raw.pauseUntil, w.raw.open], ['net', 0, false]);
});
test('limit czasu obejmuje treść odpowiedzi: próba policzona, stan nieznany, blokada zwolniona', async () => {
  const w = world(), t = w.tab(() => ({ status: 200, ms: 100, bodyMs: 60000 })), p = t.send(); await w.tick(14000); assert.deepEqual([p.error.code, p.error.counted, p.error.stop, w.held, w.raw.open, w.raw.unknown, w.raw.probeAt, w.raw.pauseUntil], ['timeout', true, true, false, false, true, T0 + 30000 + HOUR, 0]);
});
test('anulowanie: w kolejce i w odstępie bez zużycia, w trakcie policzone, a blokada trwa do odpowiedzi', async () => {
  let w = world(), a = w.tab(() => ({ status: 200, ms: 5000 })), b = w.tab(), c = new AbortController(); a.send(); await w.tick(100); let p = b.send({ signal: c.signal }); await w.tick(100); c.abort(); await w.tick(0); assert.deepEqual([p.error.code, p.error.counted, w.raw.used], ['cancelled', false, 1]); await w.tick(9000); assert.equal(w.sent.length, 1);
  w = world(); a = w.tab(); c = new AbortController(); a.send(); await w.tick(200); p = a.send({ signal: c.signal }); await w.tick(300); c.abort(); await w.tick(0); assert.deepEqual([p.error.code, p.error.counted, w.raw.used, w.held], ['cancelled', false, 1, false]);
  w = world(); a = w.tab(() => ({ status: 200, ms: 5000 })); c = new AbortController(); p = a.send({ signal: c.signal }); await w.tick(1000); c.abort(); await w.tick(0); assert.deepEqual([p.error.code, p.error.counted, w.raw.used, w.raw.open, w.held], ['cancelled', true, 1, true, true]); await w.tick(4000); assert.deepEqual([w.raw.open, w.raw.unknown, w.raw.pauseUntil, w.raw.lastEnd, w.held], [false, false, 0, T0 + 5000, false]);
});
test('check() działa tuż przed wysłaniem: zmiana warunków w kolejce lub odstępie = brak zapytania', async () => {
  const w = world(), a = w.tab(() => ({ status: 200, ms: 3000 })), b = w.tab(); let why = ''; a.send(); await w.tick(10); const p = b.send({ check: () => why }); await w.tick(500); why = 'Zgoda została wycofana.'; await w.tick(9000); assert.deepEqual([p.error.code, p.error.message, w.sent.length, w.raw.used], ['cancelled', why, 1, 1]);
});
test('kolejka: komunikat po chwili, rezygnacja po 30 s bez zużycia limitu', async () => {
  const w = world(), a = w.tab(() => ({ status: 200, ms: 90000 })), b = w.tab(); let q = 0; a.send({ timeout: 100000 }); await w.tick(10); const p = b.send({ onQueue: () => q++ }); await w.tick(500); assert.equal(q, 1); await w.tick(29000); assert.equal(p.done, false); await w.tick(600); assert.deepEqual([p.error.code, p.error.counted, w.raw.used, w.sent.length], ['busy', false, 1, 1]);
});
test('brak pamięci, blokad lub internetu: zero zapytań', async () => {
  let w = world(), t = w.tab(); w.broken = true; let p = t.send(); await w.tick(100); assert.deepEqual([p.error.code, w.sent.length, w.held], ['unavailable', 0, false]); assert.match(t.gate.describe(), /niedostępne/); assert.equal(t.gate.view().left, 0);
  w.broken = false; p = t.send(); await w.tick(200); assert.equal(p.error, undefined, 'po odzyskaniu pamięci działa');
  w = world(); t = w.tab(); w.online = false; p = t.send(); await w.tick(100); assert.deepEqual([p.error.code, w.sent.length, w.raw], ['offline', 0, undefined]);
  for (const env of [{ locks: null, transact: async () => {} }, { locks: {}, transact: null }]) { let sent = 0; const g = G.create({ now: () => T0, online: () => true, setTimeout, clearTimeout, fetch: () => { sent++; }, read: async () => undefined, ...env }); await assert.rejects(g.send({ url: 'u', body: '' }), (e) => e.code === 'unavailable'); assert.equal(sent, 0); }
});
test('uszkodzony lub nieznany zapis mógł zawierać przerwę: limit wykorzystany i stan nieznany bez terminu', () => {
  for (const x of ['x', 5, {}, { v: 2 }, base({ used: 7 }), base({ used: -1 }), base({ used: 1.5 }), base({ lastStart: NaN }), base({ pauseCause: 'inna' }), base({ open: 1 }), { ...base(), trasa: 'x' }]) { const d = G.decide(x, T0); assert.equal(d.action, 'unknown', JSON.stringify(x)); assert.deepEqual([d.until, d.state.used], [T0 + HOUR, 6]); assert.equal(G.decide(d.state, T0 + 99 * HOUR).action, 'unknown'); assert.equal(G.decide(d.state, T0 + HOUR, { probe: true }).action, 'send'); }
});
test('zegar cofnięty: bez odnowienia limitu; zegar w przód: odnowienie', () => {
  const s = base({ windowStart: T0, used: 6, lastStart: T0 + 9000, lastEnd: T0 + 9100 }), d = G.decide(s, T0 - 3600000); assert.deepEqual([d.action, d.state.used, d.until], ['limit', 6, T0 - 3600000 + 15 * MIN]);
  const e = G.decide({ ...s, used: 2 }, T0 - 3600000); assert.deepEqual([e.action, e.wait], ['wait', 1650]); assert.equal(G.decide(s, T0 + 16 * MIN).action, 'send');
});
test('stan innej karty odświeża licznik; napisy z godziną i przyczyną', async () => {
  const w = world(), a = w.tab(() => ({ status: 429, headers: { 'Retry-After': '600' } })), b = w.tab(); let n = 0; b.gate.onChange(() => n++); assert.equal(b.gate.describe(), 'Pozostałe zapytania testowe: 6 z 6.'); a.send(); await w.tick(1000); assert.ok(n > 0);
  assert.deepEqual([b.gate.view().left, b.gate.view().used], [0, 1]); assert.match(b.gate.describe(), /Serwer tras odmówił.*Przerwa do \d\d:\d\d/); await w.tick(601000); assert.match(b.gate.describe(), /5 z 6\. Odnowienie o/); await w.tick(5 * MIN); assert.match(b.gate.describe(), /6 z 6/, 'odświeżenie samo, bez zapytań'); assert.equal(w.sent.length, 1);
});
test('zapis: zamknięta lista pól, tylko liczby i kod przyczyny; treść i adres zapytania nie trafiają do pamięci', async () => {
  const w = world(), t = w.tab(); t.send({ url: 'https://x/59.21,17.89', body: '{"lat":59.21,"konto":"a@b.se"}' }); await w.tick(500); assert.deepEqual(Object.keys(w.raw), [...G.FIELDS]); assert.doesNotMatch(JSON.stringify(w.raw), /59\.21|17\.89|a@b|https|lat/);
  assert.deepEqual(Object.entries(w.raw).map(([k, v]) => [k, typeof v]), [['v', 'number'], ['windowStart', 'number'], ['used', 'number'], ['lastStart', 'number'], ['lastEnd', 'number'], ['open', 'boolean'], ['pauseUntil', 'number'], ['pauseCause', 'string'], ['unknown', 'boolean'], ['probeAt', 'number'], ['probeStep', 'number']]);
});
test('wysyłane nagłówki i opcje: od LIMIT-01B adres witryny (strict-origin), reszta bez zmian', async () => {
  const w = world(), t = w.tab(); t.send(); await w.tick(500); const { signal, ...o } = w.sent[0].o; assert.deepEqual(o, { method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'nordic-trail.github.io' }, body: 'b', credentials: 'omit', cache: 'no-store', referrerPolicy: 'strict-origin' });
});
test('integracja: pięć operacji tylko przez bramkę, bez własnych liczników i ponowień; kopie docs/ identyczne', () => {
  const p = read(APP + 'planner.html'), code = read(APP + 'valhalla-gate.js').replace(/\/\*[^]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.equal((p.match(/valhalla1\.openstreetmap\.de/g) || []).length, 2, 'dwa stałe adresy'); assert.equal((p.match(/gateSend\(ROUTER/g) || []).length, 1); assert.equal((p.match(/gateSend\(TRACE_URL/g) || []).length, 2); assert.equal((p.match(/await requestRoute\(/g) || []).length, 4);
  assert.equal((p.match(/\bROUTER\b/g) || []).length, 2); assert.equal((p.match(/\bTRACE_URL\b/g) || []).length, 3); assert.equal((p.match(/GATE\.send\(/g) || []).length, 1);
  for (const x of ['calls++', 'lastRequestTime', 'MIN_INTERVAL', 'MAX_CALLS']) assert.ok(!p.includes(x), x);
  assert.deepEqual([...new Set([...p.matchAll(/[^a-zA-Z.]fetch\(([^,)]+)/g)].map((m) => m[1]))].sort(), ["'../staging-app/data/tumba-lida.json'"], 'pozostałe fetch: tylko lokalna paczka (Overpass: overpass-gate.js)');
  assert.equal(code.split('env.fetch(').length - 1, 1); assert.equal(code.split("localStorage").length - 1, 4, 'tylko kopia przerwy'); assert.equal(code.split('Storage.setItem(').length - 1, 1); assert.equal((p.match(/probe:true/g) || []).length, 1, 'próba kontrolna tylko w checkServer()'); assert.equal((p.match(/checkServer\(/g) || []).length, 2, 'uruchamiana wyłącznie przyciskiem');
  for (const x of ['steal', 'sessionStorage', 'XMLHttpRequest', 'innerHTML', 'console.']) assert.ok(!code.includes(x), x);
  assert.deepEqual([G.LIMIT, G.WINDOW, G.START_GAP, G.END_GAP, G.QUEUE, ...G.PROBE_AFTER], [6, 900000, 1650, 1000, 30000, HOUR, 2 * HOUR, 4 * HOUR, 8 * HOUR, 24 * HOUR]);
  assert.ok(p.includes('Limit zapytań do serwera tras: 6 na 15 minut')); for (const f of ['planner.html', 'index.html', 'valhalla-gate.js']) assert.equal(read(APP + f), read('docs/' + APP + f), f);
});
