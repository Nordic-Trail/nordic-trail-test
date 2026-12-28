'use strict';
// LIMIT-01A v4: valhalla-gate.js w prawdziwych kartach Chromium i z PRAWDZIWYM lokalnym serwerem HTTP (bez przechwytywania zapytań przez Playwright).
// Serwer sam potwierdza, że odebrał zapytanie. Karta A znika przed odpowiedzią 429 z Retry-After: 7200 albo w połowie jej treści. Nic nie wychodzi do sieci.
// node scripts/limit01a_pagehide_http_check.cjs   (CHROME_PATH)
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('./nt_app_harness.cjs'), GATE = fs.readFileSync(path.join(__dirname, '../staging-account-edit-preview-20261204/valhalla-gate.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), HOUR = 3600000;
let hits = 0, mode = 'headers';
const server = http.createServer((q, r) => {
  if (q.url === '/gate.js') { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end(GATE); }
  if (q.url === '/route') { hits++; const head = () => r.writeHead(429, { 'Retry-After': '7200', 'content-type': 'text/plain' }); q.resume(); if (mode === 'body') { head(); r.write('a'.repeat(2048)); return setTimeout(() => r.end('b'), 2500); } return setTimeout(() => { head(); r.end('x'); }, 2500); }
  r.writeHead(200, { 'content-type': 'text/html' }); r.end(q.url === '/top' ? '<iframe src="/in"></iframe>' : '<script src="/gate.js"></script>');
});
const shut = { zamknięta: (p) => p.close(), 'zamknięta z beforeunload': (p) => p.close({ runBeforeUnload: true }), odświeżona: (p) => p.reload(), 'inna strona': (p) => p.goto('about:blank'), wstecz: (p) => p.goBack(), 'ramka usunięta': (p) => p.evaluate(() => document.querySelector('iframe').remove()) };
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + server.address().port, browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}); let ok = 0, all = 0;
  const send = (f) => f.evaluate(() => window.NordicValhallaGate.send({ url: '/route', body: '{}', timeout: 14000, maxLength: 9999 }).then(() => 'ok', (e) => e.code)), raw = (f) => f.evaluate(() => new Promise((y) => { const o = indexedDB.open('nt-valhalla-gate', 1); o.onsuccess = () => { const g = o.result.transaction('state').objectStore('state').get('v1'); g.onsuccess = () => { o.result.close(); y(g.result); }; }; }));
  for (mode of ['headers', 'body']) for (const how of Object.keys(shut)) {
    all++; const name = 'karta A ' + how + (mode === 'body' ? ', status 429 dotarł: pauza 7200 s zachowana' : ' przed odpowiedzią: stan nieznany');
    try {
      hits = 0; const c = await browser.newContext(), b = await c.newPage(), a = await c.newPage(); await b.goto(origin + '/in'); await a.goto(origin + '/in'); await a.goto(origin + '/top'); const f = a.frames()[1], t = Date.now();
      if (mode === 'body') await f.evaluate(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('nt-valhalla')) throw Error('bez kopii'); return set.call(this, k, v); }; });
      void send(f).catch(() => {}); while (!hits) await sleep(20); await sleep(300); await shut[how](a); await sleep(300);
      for (let i = 0; i < 2; i++) { assert.equal(await send(b), mode === 'body' ? 'pause' : 'unknown'); const s = await raw(b); assert.deepEqual([s.open, s.unknown, s.used], [false, mode !== 'body', 1]); if (mode === 'body') assert.ok(s.pauseUntil >= t + 2 * HOUR); else assert.ok(s.probeAt >= t + HOUR && !s.pauseUntil); if (!i) await sleep(2500); }
      assert.equal(hits, 1, 'serwer dostał dokładnie jedno zapytanie'); await c.close(); ok++; console.log('PASS: ' + name);
    } catch (e) { console.log('FAIL: ' + name + '\n  ' + e.stack); }
  }
  // Wersja 5: anulowanie i limit czasu. Serwer odpowiada 429 (Retry-After: 7200) po 2,5 s.
  mode = 'headers';
  for (const [name, o, want] of [['„Anuluj”, odmowa dociera później: pełna pauza', { cancel: true }, 'pause'], ['„Anuluj” i zamknięcie karty: stan nieznany', { cancel: true, close: true }, 'unknown'], ['limit czasu przed odpowiedzią: stan nieznany', { timeout: 1500 }, 'unknown'], ['„Anuluj” i limit czasu: stan nieznany', { cancel: true, timeout: 1500 }, 'unknown']]) {
    all++; try {
      hits = 0; const c = await browser.newContext(), b = await c.newPage(), a = await c.newPage(); await b.goto(origin + '/in'); await a.goto(origin + '/in'); const t = Date.now();
      const first = a.evaluate(([timeout]) => { const c = window.__c = new AbortController(); return window.NordicValhallaGate.send({ url: '/route', body: '{}', timeout, maxLength: 9999, signal: c.signal }).then(() => 'ok', (e) => { window.__at = performance.now(); return e.code; }); }, [o.timeout || 14000]).catch(() => 'zamknięta'); while (!hits) await sleep(20); await sleep(200); const q = send(b);
      if (o.cancel) assert.ok(await a.evaluate(async () => { const t = performance.now(); window.__c.abort(); await new Promise((r) => setTimeout(r, 0)); return window.__at - t; }) < 100, 'planer zwolniony od razu'); if (o.close) await a.close(); else assert.equal(await first, o.cancel ? 'cancelled' : 'timeout');
      assert.equal(await q, want); await sleep(Math.max(0, t + 3500 - Date.now())); assert.equal(await send(b), want); const s = await raw(b); assert.deepEqual([s.open, s.unknown, s.used], [false, want === 'unknown', 1]); if (want === 'pause') assert.ok(s.pauseUntil >= t + 2500 + 2 * HOUR); assert.equal(hits, 1); await c.close(); ok++; console.log('PASS: ' + name);
    } catch (e) { console.log('FAIL: ' + name + '\n  ' + e.stack); }
  }
  console.log('LIMIT-01A pagehide HTTP: ' + ok + '/' + all + (ok === all ? ' PASS' : ' FAIL')); await browser.close(); server.closeAllConnections(); server.close(); process.exit(ok === all ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
