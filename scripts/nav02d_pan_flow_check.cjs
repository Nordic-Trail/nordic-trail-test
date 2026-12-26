'use strict';
// NAV-02D: płynność doczytywania mapy przy szybkim przesuwaniu — mapa główna i planer. PRAWDZIWY index.html + planner.html (Chromium), dotyk przez CDP z bezwładnością, konto i kafle podstawione.
// node scripts/nav02d_pan_flow_check.cjs   (LEAFLET_DIR, CHROME_PATH — jak pozostałe kontrole; wymaga pngjs)
// Zmienne: PLACES=główna,planer  DELAYS=0,200,800  ZOOMS=17,18,19  MOVES=…  VIEW=390x844  OUT=plik.json  REPORT=1 (sam pomiar)
//   LEAD='{"leadMs":200,"leadMaxPx":128}' — inne wartości map-lead.js, także bez zmiany plików.
//   VARIANT='{"keep":4,"ring":64,"lead":256,"leadMs":300,"interval":200}' — wariant doczytywania wstrzykiwany do Leaflet BEZ zmiany plików (do porównań).
// Co klatkę, przez całą sekwencję (także między gestami i w czasie bezwładności) z położenia widoku i stanu elementów kafli liczona jest dokładna powierzchnia bez załadowanego kafla.
// Etapy każdego kafla, który wszedł w widok: wejście w widok → żądanie (element <img>) → załadowanie → pełna nieprzezroczystość. Kafel pobrany już raz w danej sesji wraca bez opóźnienia (pamięć podręczna przeglądarki).
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
const { PNG } = require('pngjs');
const list = (k, d) => (process.env[k] || d).split(','), PLACES = list('PLACES', 'główna,planer'), DELAYS = list('DELAYS', '0,200,800').map(Number), ZOOMS = list('ZOOMS', '17,18,19').map(Number);
const VARIANT = process.env.VARIANT ? JSON.parse(process.env.VARIANT) : null, REPORT = process.env.REPORT === '1' || !!VARIANT, SHOTS = '';
const [VW, VH] = (process.env.VIEW || '390x844').split('x').map(Number), KEY = 'nt-account-edit-preview-20261204:nt-nav-orientation-v1', LOOK = 'nt-account-edit-preview-20261204:nt-nav-marker-v1';
const L_ = [[300, 420], [30, 420]], R_ = [[30, 420], [300, 420]], D_ = [[300, 480], [60, 200]];
// [ruchy], prędkość palca px/s
const MOVE = { 'poziomo': [[L_], 1000], 'ukośnie': [[D_], 1000], 'seria 5 poziomo': [[L_, L_, L_, L_, L_], 1000], 'seria 5 ukośnie': [[D_, D_, D_, D_, D_], 1000], 'tam i z powrotem': [[L_, L_, L_, R_, R_, R_], 1000] };
const MOVES = list('MOVES', Object.keys(MOVE).join(','));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function tiles(context) {
  const net = { delay: 0, fresh: 0, cached: 0, seen: new Set() };
  await context.route('https://tile.openstreetmap.org/**', (r) => { const u = r.request().url(), hit = net.seen.has(u); if (hit) net.cached++; else { net.fresh++; net.seen.add(u); } (net.delay && !hit ? sleep(net.delay) : Promise.resolve()).then(() => r.fulfill({ status: 200, contentType: 'image/png', body: TILE })).catch(() => {}); });
  if (VARIANT) await context.addInitScript(INJECT, VARIANT);
  if (process.env.LEAD) await context.route('**/map-lead.js*', (r) => { let code = fs.readFileSync(path.join(__dirname, '../staging-account-edit-preview-20261204/map-lead.js'), 'utf8'); for (const [k, v] of Object.entries(JSON.parse(process.env.LEAD))) code = code.replace(new RegExp(k + ':\\d+'), k + ':' + v); r.fulfill({ status: 200, contentType: 'text/javascript', body: code }); }); // strojenie bez zmiany plików
  return net;
}
const INJECT = (V) => { let lib; Object.defineProperty(window, 'L', { configurable: true, get: () => lib, set(L) { lib = L; const G = L.GridLayer, P = G.prototype; if (V.keep !== undefined) P.options.keepBuffer = V.keep; if (V.fade === false) L.Map.prototype.options.fadeAnimation = false;
  const T = L.TileLayer.prototype, init = T.initialize; T.initialize = function (u, o) { if (V.interval) o = { ...o, updateInterval: V.interval }; return init.call(this, u, o); };
  if (!V.ring && !V.lead) return; const base = P._getTiledPixelBounds, add = P.onAdd; P.onAdd = function (m) { const s = this.__v = { x: 0, y: 0, p: null, t: 0 }; m.on('move', () => { const p = m.containerPointToLayerPoint([0, 0]), t = performance.now(); if (s.p && t > s.t) { const dt = Math.max(t - s.t, 1), dx = p.x - s.p.x, dy = p.y - s.p.y; if (dt > 400 || Math.hypot(dx, dy) > 400) { s.x = s.y = 0; } else { const k = 1 - Math.exp(-dt / 60); s.x += (dx / dt - s.x) * k; s.y += (dy / dt - s.y) * k; } } s.p = p; s.t = t; }); m.on('viewreset zoomstart', () => { s.p = null; s.x = s.y = 0; }); return add.call(this, m); };
  P._getTiledPixelBounds = function (c) { const b = base.call(this, c), s = this.__v, r = V.ring || 0; let x = 0, y = 0; if (V.lead && s && performance.now() - s.t < (V.stick || 400)) { x = s.x * V.leadMs; y = s.y * V.leadMs; const l = Math.hypot(x, y); if (l > V.lead) { x *= V.lead / l; y *= V.lead / l; } } return L.bounds(b.min.subtract([r + Math.max(0, -x), r + Math.max(0, -y)]), b.max.add([r + Math.max(0, x), r + Math.max(0, y)])); };
} }); };
const TILE = (() => { const p = new PNG({ width: 256, height: 256 }); for (let i = 0; i < 65536; i++) { const x = i % 256, y = i >> 8, l = x < 2 || y < 2; p.data.set(l ? [90, 100, 90, 255] : ((x >> 5) + (y >> 5)) % 2 ? [205, 216, 196, 255] : [222, 230, 212, 255], i * 4); } return PNG.sync.write(p); })();
const DEVICE = () => {
  if (!/planner\.html/.test(location.pathname)) return;
  // Symulacja końca dotyku, który nie dotarł do strony (pierwszy nasłuch okna zatrzymuje zdarzenie).
  for (const n of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) window.addEventListener(n, (e) => { if (window.__lose && e.isTrusted) e.stopImmediatePropagation(); }, true);
  const W = new Map(); let id = 0, last = 0; window.__old = [];
  Object.defineProperty(Navigator.prototype, 'geolocation', { configurable: true, get: () => ({ watchPosition(ok, err) { W.set(++id, ok); window.__old.push(ok); return id; }, clearWatch(i) { W.delete(i); }, getCurrentPosition(o, e) { e({ code: 1 }); } }) });
  window.__watch = () => W.size;
  window.__emit = (p) => { const ts = p.age ? Date.now() - p.age : Math.max(Date.now(), last + 1); last = Math.max(last, ts); const pos = { coords: { latitude: p.lat, longitude: p.lon, accuracy: p.acc ?? 5, heading: p.h ?? null, speed: p.v ?? null }, timestamp: ts }; for (const f of p.late ? window.__old : [...W.values()]) f(pos); };
  const ra = window.requestAnimationFrame, ca = window.cancelAnimationFrame; window.__cbs = [];
  window.requestAnimationFrame = function (cb) { if (cb.name === 'navFrame') window.__cbs = [cb]; return ra.call(window, cb); }; window.cancelAnimationFrame = (i) => ca.call(window, i);
  // Liczba nasłuchów keydown okna (sprzątanie po obrocie).
  window.__keys = 0; const add = Window.prototype.addEventListener, rem = Window.prototype.removeEventListener;
  window.addEventListener = function (t, f, o) { if (t === 'keydown') window.__keys++; return add.call(window, t, f, o); }; window.removeEventListener = function (t, f, o) { if (t === 'keydown') window.__keys--; return rem.call(window, t, f, o); };
};
const LAT = 59.2, LON = 17.5, K = Math.cos(LAT * Math.PI / 180), MPD = 111194.93, HDG = Math.atan2(0.03 * K, 0.01) * 180 / Math.PI;
const at = (m, side = 0) => { const a = HDG * Math.PI / 180; return { lat: LAT + (m * Math.cos(a) - side * Math.sin(a)) / MPD, lon: LON + (m * Math.sin(a) + side * Math.cos(a)) / (MPD * K) }; };
const diff = (a, b) => ((a - b) % 360 + 540) % 360 - 180;

const GEOMETRY = () => null;
(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  async function setup({ w = 390, hh = 844, mobile = true, modes = ['drive'], pref = null, init = null, pts = null, look = null, dpr = 1, tile = null } = {}) {
    const { context, page } = await h.newApp({ viewport: { width: w, height: hh }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: dpr });
    await context.addInitScript(DEVICE); if (init) await context.addInitScript(init);
    if (look) await context.addInitScript(([k, v]) => { try { if (!sessionStorage.getItem('nt-test-look')) { sessionStorage.setItem('nt-test-look', '1'); localStorage.setItem(k, v); } } catch (_) {} }, [LOOK, look]);
    const net = await tiles(context);
    await h.signIn(page, A);
    await page.evaluate(([o, modes, pref, KEY, pts]) => {
      if (pref) localStorage.setItem(KEY, pref);
      const base = window.mkRoute('acc-1', 'Trasa', 59.2), M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip;
      let t = M.renameTrip(M.emptyTrip(), 'Trasa'); const P = pts || (modes.length === 1 ? [[59.2, 17.5], [59.22, 17.56]] : [[59.2, 17.5], [59.21, 17.53], [59.22, 17.56]]);
      P.forEach((p, i) => { t = M.add(t, { lat: p[0], lon: p[1], name: 'P' + i, kind: i === 0 ? 'start' : i === P.length - 1 ? 'finish' : 'stop', mode: i ? modes[i - 1] : 'none' }); });
      const routes = {}; for (const s of R.displaySegments(t, {})) routes[s.key] = { key: s.key, mode: s.mode, status: 'routed', legalAccess: 'unverified', points: [s.from, { lat: (s.from.lat + s.to.lat) / 2, lon: (s.from.lon + s.to.lon) / 2 }, s.to], km: 4 };
      window.__ntFake.routes[o] = [{ ...base, data: I.pack(t, routes) }];
    }, [A.id, modes, pref, KEY, pts]);
    await h.openPanel(page); const sel = '#nt-library-layer .lp__more[aria-label="Otwórz Trasa"]'; await page.waitForSelector(sel); await page.locator(sel).first().click();
    const f = () => h.plannerFrame(page); const end = Date.now() + 20000; while (Date.now() < end) { const s = await h.plannerState(page); if (s && s.routeId === 'acc-1' && s.preview) break; await sleep(80); }
    await f().evaluate(() => { window.confirm = () => true; });
    const t = { context, page, f, net, m: 0, gps: null };
    t.start = async () => { await f().evaluate(() => document.getElementById('nt-nav-start').click()); await sleep(200); };
    t.st = () => f().evaluate(() => window.NTPlannerNavState());
    t.emit = (p) => f().evaluate((x) => window.__emit(x), p);
    t.go = async (n, { h: hd = HDG, v = 14, side = 0, ...x } = {}) => { for (let i = 0; i < n; i++) { t.m += Math.max(v, 0); const p = at(t.m, side); t.gps = p; await t.emit({ ...p, h: hd, v, ...x }); await sleep(1000); } };
    t.compass = () => page.evaluate(() => { const n = document.querySelector('.nt-integrated-route-head .nt-north'), b = document.getElementById('nt-compass-btn'), i = document.getElementById('nt-compass-tip'), r = b.getBoundingClientRect(); return { deg: parseFloat(n.style.getPropertyValue('--nt-bearing')) || 0, hidden: b.hidden, label: b.getAttribute('aria-label'), tip: i.hidden ? '' : i.textContent, w: r.width, h: r.height }; });
    t.tap = async () => { await page.locator('#nt-compass-btn').click(); };
    t.geo = async (b, gps = t.gps) => f().evaluate(GEOMETRY, { gps, b: b ?? ((await t.st()).turn || { bearing: 0 }).bearing });
    t.clean = () => f().evaluate(() => { const m = document.getElementById('map'), p = m.querySelector('.leaflet-map-pane'); return { rotor: !!document.querySelector('.nt-map-rotor'), direct: p.parentNode === m, nav: document.documentElement.dataset.ntNav || '', watch: window.__watch(), keys: window.__keys, turn: window.NTPlannerNavState().turn, bound: window.NTPlannerNavState().bound, loop: window.NTPlannerNavState().loop }; });
    t.touch = async (type, pts) => { t.cdp = t.cdp || await context.newCDPSession(page); return t.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, id) => ({ x: p[0], y: p[1], id })) }); };
    t.drag = async (dx, dy) => { await t.touch('touchStart', [[180, 420]]); for (let i = 1; i <= 10; i++) { await t.touch('touchMove', [[180 + dx * i / 10, 420 + dy * i / 10]]); await sleep(20); } await sleep(150); await t.touch('touchEnd', []); await sleep(350); };
    t.shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, n + '.png') }); };
    return t;
  }



  // Pomiar w stronie. Położenie widoku z publicznego odczytu mapy; stan kafli z DOM (dodanie i usunięcie <img>, klasa leaflet-tile-loaded, opacity).
  const WATCH = (view) => {
    const map = document.getElementById('map'), H = map.getBoundingClientRect(), S = window.__flow = { fr: [], t0: null, tm: null, te: null, down: 0, tiles: {}, removed: 0, again: 0, maxDom: 0, z: window[view].read().zoom }, live = new Map(); let on = true, last = null;
    const names = new WeakMap(), key = (i) => { if (names.has(i)) return names.get(i); const q = i.src.match(/(\d+)\/(\d+)\/(\d+)\.png/); if (!q) return null; const k = +q[1] === S.z ? q[2] + '_' + q[3] : null; names.set(i, k); return k; }; // Leaflet zmienia src tuż przed usunięciem kafla
    const ev = (e) => { const t = performance.now(); if (e.type === 'touchstart') { S.t0 ??= t; S.down = e.touches.length; } if (e.type === 'touchmove') S.tm = t; if (e.type === 'touchend') { S.te = t; S.down = e.touches.length; } }; for (const n of ['touchstart', 'touchmove', 'touchend']) window.addEventListener(n, ev, { capture: true, passive: true });
    const add = (i, t) => { const k = key(i); if (!k) return; live.set(k, i); const x = S.tiles[k] ??= {}; if (x.gone) { S.again++; x.gone = false; } x.req ??= t; if (i.classList.contains('leaflet-tile-loaded')) x.load ??= t; };
    for (const i of map.querySelectorAll('img.leaflet-tile')) { add(i, -1); const x = S.tiles[key(i)]; if (x) { x.old = true; } }
    const mo = new MutationObserver((l) => { const t = performance.now(); for (const m of l) { for (const n of m.addedNodes) if (n.nodeName === 'IMG') add(n, t); for (const n of m.removedNodes) if (n.nodeName === 'IMG') { const k = key(n); if (k && live.get(k) === n) { live.delete(k); S.removed++; S.tiles[k].gone = true; } } if (m.type === 'attributes' && m.target.nodeName === 'IMG' && m.target.classList.contains('leaflet-tile-loaded')) { const k = key(m.target); if (k) S.tiles[k].load ??= t; } } });
    mo.observe(map.querySelector('.leaflet-tile-pane'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    const loop = () => {
      const t = performance.now(), v = window[view].read(), n = 256 * 2 ** S.z, s = Math.sin(v.lat * Math.PI / 180), x0 = (v.lon + 180) / 360 * n - H.width / 2, y0 = (.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - H.height / 2, x1 = x0 + H.width, y1 = y0 + H.height; S.x0 = Math.min(S.x0 ?? x0, x0); S.x1 = Math.max(S.x1 ?? x0, x0); let miss = 0, dim = 0, veil = 0;
      for (let x = Math.floor(x0 / 256); x * 256 < x1 - .5; x++) for (let y = Math.floor(y0 / 256); y * 256 < y1 - .5; y++) { const a = Math.max(0, Math.min(x1, x * 256 + 256) - Math.max(x0, x * 256)) * Math.max(0, Math.min(y1, y * 256 + 256) - Math.max(y0, y * 256)), k = x + '_' + y, i = live.get(k), q = S.tiles[k] ??= {}; if (a > 1) q.vis ??= t; const ok = i && i.classList.contains('leaflet-tile-loaded'), o = ok ? (i.style.opacity === '' ? 1 : +i.style.opacity) : 0; veil += a * (1 - o); if (!ok) miss += a; else if (o < .5) dim += a; if (ok && o >= .99) q.full ??= t; }
      const area = H.width * H.height; S.fr.push([t, miss / area, dim / area, last === null ? 0 : t - last, veil / area]); last = t; S.maxDom = Math.max(S.maxDom, map.querySelectorAll('img.leaflet-tile').length); if (on) requestAnimationFrame(loop); }; requestAnimationFrame(loop);
    // Kontrola metody: środek jednego kafla z DOM zgodny z wyliczeniem.
    { const [k, i] = [...live][0], [x, y] = k.split('_').map(Number), b = i.getBoundingClientRect(), v = window[view].read(), n = 256 * 2 ** S.z, s = Math.sin(v.lat * Math.PI / 180); S.err = Math.hypot(b.left - H.left - (x * 256 - ((v.lon + 180) / 360 * n - H.width / 2)), b.top - H.top - (y * 256 - ((.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - H.height / 2))); }
    window.__flowEnd = () => { on = false; mo.disconnect(); for (const n of ['touchstart', 'touchmove', 'touchend']) window.removeEventListener(n, ev, { capture: true }); S.endDom = map.querySelectorAll('img.leaflet-tile').length; return S; };
  };
  const pct = (a, p) => { if (!a.length) return null; a = [...a].sort((x, y) => x - y); return Math.round(a[Math.min(a.length - 1, Math.floor(a.length * p))]); };
  const rows = []; let shift = 0;
  for (const place of PLACES) for (const delay of DELAYS) {
    const main = place === 'główna', view = main ? 'NTMainViewport' : 'NTPlannerViewport'; let t;
    if (main) { const { context, page } = await h.newApp({ viewport: { width: VW, height: VH }, isMobile: true, hasTouch: true }), net = await tiles(context); await h.signIn(page, A); await page.waitForFunction(() => !!window.NTMainViewport); await sleep(800); t = { context, page, net, f: () => page }; t.touch = async (type, pts) => { t.cdp = t.cdp || await context.newCDPSession(page); return t.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, id) => ({ x: p[0], y: p[1], id })) }); }; }
    else t = await setup({ w: VW, hh: VH });
    for (const z of ZOOMS) for (const name of MOVES) {
      t.net.delay = 0; shift++; await t.f().evaluate(([v, p]) => window[v].apply(p), [view, { lat: 59.21 + (shift % 40) * 0.03, lon: 14 + shift * 0.05, zoom: z }]); await sleep(1500);
      const from = MOVE[name][0].map((m) => m[0]); assert.ok(await t.f().evaluate(([pts, main]) => { const F = main ? { left: 0, top: 0 } : window.frameElement.getBoundingClientRect(); return pts.every(([x, y]) => { const e = document.elementFromPoint(x - F.left, y - F.top); return e && e.closest('#map') && !e.closest('.leaflet-control,button,a'); }); }, [from, main]), 'gest zaczyna się na mapie');
      t.net.delay = delay; const f0 = t.net.fresh, k0 = t.net.cached; await t.f().evaluate(WATCH, view); const [parts, speed] = MOVE[name];
      for (let i = 0; i < parts.length; i++) { const [a, b] = parts[i], ms = Math.hypot(b[0] - a[0], b[1] - a[1]) / speed * 1000, s0 = Date.now(); await t.touch('touchStart', [a]); for (;;) { const k = Math.min(1, (Date.now() - s0) / ms); await t.touch('touchMove', [[a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]]); if (k === 1) break; await sleep(8); } if (i === parts.length - 1) await sleep(delay + 700); await t.touch('touchEnd', []); if (i < parts.length - 1) await sleep(90); }
      await sleep(delay + 500); const S = await t.f().evaluate(() => window.__flowEnd()), c1 = await t.f().evaluate((v) => window[v].read(), view); assert.ok(S.x1 - S.x0 > 150, 'mapa się przesunęła'); assert.equal(c1.zoom, z); assert.ok(S.err < 1.5, 'zgodność geometrii ' + S.err);
      const fr = S.fr.filter((x) => x[0] >= S.t0); let st = null, gap = 0, sum = 0, eye = 0; for (const x of fr) { sum += x[1] * x[3]; eye += x[4] * x[3]; if (x[1] > .0005) { st ??= x[0]; gap = Math.max(gap, x[0] - st); } else st = null; }
      const rest = fr.filter((x) => x[0] >= S.tm), fi = rest.findIndex((x, i) => rest.slice(i).every((y) => y[1] <= .0005)), N = Object.values(S.tiles).filter((x) => x.vis !== undefined && !x.old && x.req !== undefined && x.load !== undefined && x.vis >= S.t0), seen = Object.values(S.tiles).filter((x) => !x.old && x.req > 0);
      const row = { mapa: place, opóźnienie: delay, zoom: z, ruch: name, 'największy brak, % ekranu': +(100 * Math.max(...fr.map((x) => x[1]))).toFixed(1), 'najdłuższy ciągły brak ms': Math.round(gap), 'suma braku (% ekranu × s)': +(sum / 10).toFixed(1), 'suma braku widoczna dla oka, z rozjaśnianiem': +(eye / 10).toFixed(1), 'pełna mapa po zatrzymaniu palca ms': fi < 0 ? null : Math.max(0, Math.round(rest[fi][0] - S.tm)),
        'wejście w widok → żądanie ms (mediana, p95)': [pct(N.map((x) => x.req - x.vis), .5), pct(N.map((x) => x.req - x.vis), .95)], 'żądanie → załadowanie ms': [pct(N.map((x) => x.load - x.req), .5), pct(N.map((x) => x.load - x.req), .95)], 'załadowanie → pełna widoczność ms': [pct(N.filter((x) => x.full && x.full >= x.vis).map((x) => x.full - Math.max(x.load, x.vis)), .5), pct(N.filter((x) => x.full).map((x) => x.full - Math.max(x.load, x.vis)), .95)],
        'nowe pobrania': t.net.fresh - f0, 'ponowne z pamięci przeglądarki': t.net.cached - k0, 'kafle nigdy niewidoczne': seen.filter((x) => x.vis === undefined).length, 'usunięte kafle': S.removed, 'usunięte i zamówione ponownie': S.again, 'najwięcej kafli w DOM': S.maxDom, 'pamięć obrazów MB (szac.)': +(S.maxDom * .25).toFixed(1), 'klatka p95 ms': pct(fr.map((x) => x[3]), .95) };
      rows.push(row); console.log(JSON.stringify(row));
    }
    await t.context.close();
  }
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(rows, null, 1));
  const bad = rows.filter((r) => r['pełna mapa po zatrzymaniu palca ms'] === null || r['pełna mapa po zatrzymaniu palca ms'] > r.opóźnienie + 450);
  console.log((REPORT ? 'POMIAR: ' : bad.length ? 'FAIL: ' : 'PASS: ') + 'mapa uzupełniona przy trzymanym palcu do opóźnienia + 450 ms: ' + (rows.length - bad.length) + '/' + rows.length + ' · błędy JS: ' + JSON.stringify(h.errors));
  await browser.close(); process.exit(!REPORT && (bad.length || h.errors.length) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
