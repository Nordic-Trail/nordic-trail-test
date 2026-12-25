'use strict';
// NAV-02C.3: MAPA GŁÓWNA — pokrycie kaflami PODCZAS gestu, przed puszczeniem palca. PRAWDZIWY index.html (Chromium), dotyk przez CDP, konto i kafle podstawione.
// node scripts/nav02c3_main_map_gesture_check.cjs   (LEAFLET_DIR, CHROME_PATH — jak pozostałe kontrole; wymaga pngjs)
// Zmienne: DELAYS=0,200,800 (ms opóźnienia kafla)  ZOOMS=8,13,17  GESTURES=…  VIEW=390x844  OUT=plik.json  REPORT=1 (sam pomiar, np. dla bazy)  SHOTS_DIR=katalog
// Próbka co ok. 50 ms, siatka ok. 20 px z rogami: czy punkt ekranu przykrywa jakikolwiek ZAŁADOWANY kafel. Ocena jak w nav02c2_gesture_check.cjs:
//   (1) przed puszczeniem palca, po zatrzymaniu go na opóźnienie + 700 ms, pokrycie jest pełne; (2) kafle zamówiono przed puszczeniem; (3) przesuwanie: aktualizacje nie częściej niż ok. co 200 ms.
//   Braki w trakcie samego ruchu są raportowane, nie oceniane.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
const { PNG } = require('pngjs');
const list = (k, d) => (process.env[k] || d).split(','), DELAYS = list('DELAYS', '0,200,800').map(Number), ZOOMS = list('ZOOMS', '8,13,17').map(Number);
const GEST = { 'wolno w górę': [[195, 480], [195, 160], 250], 'szybko w górę': [[195, 480], [195, 160], 1000], 'szybko w lewo': [[300, 420], [20, 420], 1000], 'szybko ukośnie': [[300, 470], [60, 200], 1000], 'seria 4 ruchów': [[195, 480], [195, 160], 1000, 4], 'oddalanie': 'out', 'przybliżanie': 'in' };
const NAMES = list('GESTURES', Object.keys(GEST).join(','));
const [VW, VH] = (process.env.VIEW || '390x844').split('x').map(Number), REPORT = process.env.REPORT === '1', SHOTS = process.env.SHOTS_DIR || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TILE = (() => { const p = new PNG({ width: 256, height: 256 }); for (let i = 0; i < 65536; i++) { const x = i % 256, y = i >> 8, l = x < 2 || y < 2; p.data.set(l ? [90, 100, 90, 255] : ((x >> 5) + (y >> 5)) % 2 ? [205, 216, 196, 255] : [222, 230, 212, 255], i * 4); } return PNG.sync.write(p); })();
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined }), h = createHarness(browser);
  // Próbkowanie w stronie: od pierwszego dotyku do puszczenia ostatniego palca. Czasy ruchu i puszczenia z prawdziwych zdarzeń dotyku.
  const WATCH = () => {
    const map = document.getElementById('map'), S = window.__cov = { samples: [], t0: null, tm: null, te: null, req: [], fr: [], upd: [] }; let live = true, lf = null;
    const on = (e) => { const t = performance.now(); if (e.type === 'touchstart' && S.t0 === null) S.t0 = t; if (e.type === 'touchmove') S.tm = t; if (e.type === 'touchend' && e.touches.length === 0) S.te = t; };
    for (const n of ['touchstart', 'touchmove', 'touchend']) window.addEventListener(n, on, { capture: true, passive: true });
    const mo = new MutationObserver((l) => { const t = performance.now(); let n = 0; for (const m of l) for (const x of m.addedNodes) if (x.nodeName === 'IMG' && x.classList.contains('leaflet-tile')) n++; if (n) { for (let i = 0; i < n; i++) S.req.push(t); S.upd.push(t); } }); mo.observe(map.querySelector('.leaflet-tile-pane'), { childList: true, subtree: true });
    const raf = (t) => { if (S.t0 !== null && S.te === null && lf !== null) S.fr.push(t - lf); lf = t; if (live) requestAnimationFrame(raf); }; requestAnimationFrame(raf);
    const q = setInterval(() => {
      if (S.t0 === null || S.te !== null) return; const H = map.getBoundingClientRect(), r = document.querySelector('.nt-map-rotor'), m = r && /rotate\(([-\d.]+)deg/.exec(r.style.transform), a = m ? +m[1] * Math.PI / 180 : 0, c = Math.cos(a), s = Math.sin(a), k = Math.abs(c) + Math.abs(s), T = [];
      for (const i of map.querySelectorAll('img.leaflet-tile-loaded')) { if (+getComputedStyle(i.parentNode).opacity === 0) continue; const b = i.getBoundingClientRect(), h = b.width / k / 2 + .6, x = b.left + b.width / 2, y = b.top + b.height / 2; T.push([x * c + y * s, -x * s + y * c, h]); }
      let miss = 0, N = 0; const nx = Math.ceil(H.width / 20), ny = Math.ceil(H.height / 20); for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) { const x = Math.min(Math.max(H.left + i / nx * H.width, H.left + 1), H.right - 1), y = Math.min(Math.max(H.top + j / ny * H.height, H.top + 1), H.bottom - 1), u = x * c + y * s, v = -x * s + y * c; N++; if (!T.some((t) => Math.abs(u - t[0]) <= t[2] && Math.abs(v - t[1]) <= t[2])) miss++; }
      S.samples.push([performance.now(), miss / N]);
    }, 50);
    window.__covEnd = () => { live = false; clearInterval(q); mo.disconnect(); for (const n of ['touchstart', 'touchmove', 'touchend']) window.removeEventListener(n, on, { capture: true }); return S; };
  };
  const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  const play = async (t, g, hold) => {
    const moves = async (ms, f) => { const t0 = Date.now(); for (;;) { const k = Math.min(1, (Date.now() - t0) / ms); await t.touch('touchMove', f(k)); if (k === 1) return; await sleep(10); } };
    if (typeof g === 'string') { const d = (r) => [[185 - r, 420], [185 + r, 420]], [a, b] = g === 'out' ? [115, 35] : [35, 115]; await t.touch('touchStart', d(a)); await moves(450, (k) => d(a + (b - a) * k)); await sleep(hold); await t.touch('touchEnd', []); return; }
    const [from, to, speed, n = 1] = g, ms = Math.hypot(to[0] - from[0], to[1] - from[1]) / speed * 1000;
    for (let i = 1; i <= n; i++) { await t.touch('touchStart', [from]); await moves(ms, (k) => [lerp(from, to, k)]); if (i < n) { await sleep(60); await t.touch('touchEnd', []); await sleep(60); await t.page.evaluate(() => { window.__cov.te = null; }); } else { await sleep(hold); await t.touch('touchEnd', []); } }
  };
  const rows = []; let shift = 0;
  for (const delay of DELAYS) {
    const { context, page } = await h.newApp({ viewport: { width: VW, height: VH }, isMobile: true, hasTouch: true }), net = { delay: 0 };
    await context.route('https://tile.openstreetmap.org/**', (r) => { (net.delay ? sleep(net.delay) : Promise.resolve()).then(() => r.fulfill({ status: 200, contentType: 'image/png', body: TILE })).catch(() => {}); });
    await h.signIn(page, A); await page.waitForFunction(() => !!window.NTMainViewport); await sleep(800);
    const t = { page }; t.touch = async (type, pts) => { t.cdp = t.cdp || await context.newCDPSession(page); return t.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, id) => ({ x: p[0], y: p[1], id })) }); };
    for (const z of ZOOMS) for (const name of NAMES) {
      net.delay = 0; shift++; await page.evaluate((v) => window.NTMainViewport.apply(v), { lat: 55 + (shift % 12), lon: 12 + shift * 0.35, zoom: z }); await sleep(900); // za każdym razem nowe miejsce
      net.delay = delay; const hold = delay + 700, pts = typeof GEST[name] === 'string' ? [[70, 420], [300, 420], [150, 420], [220, 420]] : [GEST[name][0]];
      const on = await page.evaluate((pts) => pts.map(([x, y]) => { const e = document.elementFromPoint(x, y); return e && e.closest('#map') && !e.closest('.leaflet-control,button,a') ? '' : (e && (e.id || e.className || e.nodeName)) + ' @' + [x, y]; }).filter(Boolean), pts); assert.deepEqual(on, [], 'gest zaczyna się na mapie');
      const v0 = await page.evaluate(() => window.NTMainViewport.read()); await page.evaluate(WATCH);
      const shot = SHOTS && z === 13 && name === 'szybko ukośnie' ? sleep(560).then(() => page.screenshot({ path: path.join(SHOTS, 'palec-na-ekranie-' + delay + 'ms.png') })) : null;
      await play(t, GEST[name], shot ? hold + 600 : hold); await shot; await sleep(120); const S = await page.evaluate(() => window.__covEnd()), v1 = await page.evaluate(() => window.NTMainViewport.read());
      assert.ok(v0.lat !== v1.lat || v0.lon !== v1.lon, 'mapa zareagowała na gest'); if (typeof GEST[name] === 'string') assert.ok(name === 'oddalanie' ? v1.zoom < v0.zoom : v1.zoom > v0.zoom, name);
      const move = S.samples.filter((x) => x[0] <= S.tm), rest = S.samples.filter((x) => x[0] > S.tm), miss = S.samples.filter((x) => x[1] > 0), last = S.samples.at(-1), full = rest.find((x, i) => rest.slice(i).every((y) => y[1] === 0)); S.fr.sort((a, b) => a - b);
      let run = 0, gap = 0, st = null; for (const x of S.samples) { if (x[1] > 0) { st ??= x[0]; gap = Math.max(gap, x[0] - st); } else st = null; }
      const upd = S.upd.filter((x) => x >= S.t0 && x < S.te).sort((a, b) => a - b), row = { opóźnienie: delay, zoom: z, gest: name, próbki: S.samples.length, 'największy brak w ruchu, % ekranu': +(100 * Math.max(0, ...move.map((x) => x[1]))).toFixed(1), 'próbki z brakiem %': +(100 * miss.length / S.samples.length).toFixed(1), 'najdłuższy brak ms': Math.round(gap), 'pełna mapa po zatrzymaniu palca ms': full ? Math.max(0, Math.round(full[0] - S.tm)) : null, 'brak tuż przed puszczeniem, % ekranu': +(100 * last[1]).toFixed(1), 'kafle zamówione przed puszczeniem': S.req.filter((x) => x >= S.t0 && x < S.te).length, 'kafle po puszczeniu': S.req.filter((x) => x >= S.te).length, 'aktualizacje w geście': upd.length, 'najkrótszy odstęp ms': upd.length > 1 ? Math.round(Math.min(...upd.slice(1).map((x, i) => x - upd[i]))) : null, 'klatka p95 ms': +(S.fr[Math.floor(S.fr.length * .95)] || 0).toFixed(1) };
      rows.push(row); console.log(JSON.stringify(row)); await sleep(delay + 300);
    }
    await context.close();
  }
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(rows, null, 1));
  const bad = rows.filter((r) => r['brak tuż przed puszczeniem, % ekranu'] > 0 || (r['największy brak w ruchu, % ekranu'] > 0 && !r['kafle zamówione przed puszczeniem']) || (/^(wolno|szybko)/.test(r.gest) && r['najkrótszy odstęp ms'] !== null && r['najkrótszy odstęp ms'] < 180));
  console.log((REPORT ? 'POMIAR: ' : bad.length ? 'FAIL: ' : 'PASS: ') + 'mapa główna, pełna mapa przed puszczeniem palca: ' + (rows.length - bad.length) + '/' + rows.length + ' gestów · błędy JS: ' + JSON.stringify(h.errors));
  await browser.close(); process.exit(!REPORT && (bad.length || h.errors.length) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
