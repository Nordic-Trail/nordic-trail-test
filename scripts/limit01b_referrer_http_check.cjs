'use strict';
// LIMIT-01B: co NAPRAWDĘ dostaje serwer. valhalla-gate.js w ramce o adresie ze ścieżką, parametrami i fragmentem; prawdziwy lokalny serwer HTTP.
// node scripts/limit01b_referrer_http_check.cjs   (CHROME_PATH)
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('./nt_app_harness.cjs'), GATE = fs.readFileSync(path.join(__dirname, '../staging-account-edit-preview-20261204/valhalla-gate.js'));
const got = [], api = http.createServer((q, r) => { got.push({ m: q.method, u: q.url, h: q.headers }); const c = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,x-client-id' }; q.resume(); r.writeHead(q.method === 'OPTIONS' ? 204 : 200, c); r.end(q.method === 'OPTIONS' ? '' : '{}'); });
const web = http.createServer((q, r) => { if (q.url.startsWith('/app/gate.js')) { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end(GATE); } r.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sekret=1' });
  r.end(q.url.startsWith('/app/index') ? '<meta name="referrer" content="strict-origin-when-cross-origin"><iframe referrerpolicy="same-origin" src="/app/planner.html?trasa=SEKRET&konto=SEKRET#SEKRET"></iframe>' : '<script src="/app/gate.js"></script>'); });
(async () => {
  await new Promise((r) => api.listen(0, '127.0.0.1', r)); await new Promise((r) => web.listen(0, '127.0.0.1', r)); const A = 'http://127.0.0.1:' + api.address().port, W = 'http://127.0.0.1:' + web.address().port;
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}); let ok = 0; const jobs = [['trasa', '/route'], ['numery dróg i kontrola dróg', '/trace_attributes'], ['próba kontrolna', '/route', true]];
  for (const [name, u, probe] of jobs) { try {
    got.length = 0; const c = await browser.newContext(), p = await c.newPage(); await p.goto(W + '/app/index.html?wejscie=SEKRET#SEKRET'); const f = p.frames()[1]; assert.match(f.url(), /SEKRET/);
    if (probe) await f.evaluate(() => new Promise((y, n) => { const o = indexedDB.open('nt-valhalla-gate', 1), t = Date.now() - 7200000; o.onupgradeneeded = () => o.result.createObjectStore('state'); o.onerror = n; o.onsuccess = () => { const x = o.result.transaction('state', 'readwrite'); x.objectStore('state').put({ v: 1, windowStart: t, used: 1, lastStart: t, lastEnd: t, open: false, pauseUntil: 0, pauseCause: '', unknown: true, probeAt: t + 3600000, probeStep: 0 }, 'v1'); x.oncomplete = () => { o.result.close(); y(); }; }; }));
    const out = await f.evaluate(([url, probe]) => window.NordicValhallaGate.send({ url, body: '{}', timeout: 5000, maxLength: 99, ...(probe ? { probe: true, verify: () => {} } : {}) }).catch((e) => 'BŁĄD ' + e.code), [A + u, probe]); assert.equal(out, '{}');
    assert.deepEqual(got.map((x) => x.m), ['OPTIONS', 'POST']);
    for (const x of got) { assert.equal(x.h.referer, W + '/', x.m); assert.equal(x.h.origin, W); assert.equal(x.h.cookie, undefined); assert.ok(!JSON.stringify([x.u, x.h]).includes('SEKRET')); }
    assert.equal(got[1].h['x-client-id'], 'nordic-trail.github.io'); await c.close(); ok++; console.log('PASS: ' + name + ': Referer = sam adres witryny (OPTIONS i POST), bez ciasteczek');
  } catch (e) { console.log('FAIL: ' + name + '\n  ' + e.stack); } }
  console.log('LIMIT-01B nagłówki HTTP: ' + ok + '/' + jobs.length + (ok === jobs.length ? ' PASS' : ' FAIL')); await browser.close(); api.close(); web.close(); process.exit(ok === jobs.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
