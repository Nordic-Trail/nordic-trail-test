'use strict';
// ROADREF-01: numery dróg i zjazdów na trasie. PRAWDZIWY index.html + planner.html (Chromium). GPS, konto, serwer tras i kafle podstawione.
// node scripts/roadref01_chromium_check.cjs   (LEAFLET_DIR, CHROME_PATH, SHOTS_DIR, TILE_DIR, ONLY; wymaga playwright, leaflet, pngjs)
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
const { PNG } = require('pngjs');
const SHOTS = process.env.SHOTS_DIR || '', TILES = process.env.TILE_DIR || '', ONLY = process.env.ONLY || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, total = 0;
async function check(name, fn) {
  if (ONLY && !name.includes(ONLY)) return; total++;
  try { await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 120000))]); passed++; console.log('PASS: ' + name); }
  catch (e) { console.log('FAIL: ' + name + '\n  ' + (e && e.stack || e)); }
}
const TILE = (() => { const p = new PNG({ width: 256, height: 256 }); for (let i = 0; i < 65536; i++) p.data.set([173, 209, 158, 255], i * 4); return PNG.sync.write(p); })();
const DEVICE = () => {
  if (!/planner\.html/.test(location.pathname)) return;
  const W = new Map(); let id = 0;
  Object.defineProperty(Navigator.prototype, 'geolocation', { configurable: true, get: () => ({ watchPosition(ok) { W.set(++id, ok); return id; }, clearWatch(i) { W.delete(i); }, getCurrentPosition(o, e) { e({ code: 1 }); } }) });
  window.__emit = (p) => { const pos = { coords: { latitude: p.lat, longitude: p.lon, accuracy: p.acc ?? 5, heading: p.h ?? null, speed: p.v ?? null }, timestamp: Date.now() - (p.age || 0) }; for (const f of W.values()) f(pos); };
};
const LOOK = 'nt-account-edit-preview-20261204:nt-nav-marker-v1';

const S = require('../staging-account-edit-preview-20261204/road-signs.js'), R = require('../staging-trips/routing-core.js');
const real = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/roadref01_e4_147_259.json'), 'utf8'));
const points = R.decodePolyline6(real.trip.legs[0].shape), signs = S.fromValhalla(real, points.length);
const LABELS = () => [...document.querySelectorAll('.nt-road-sign-box')].map((n) => { const r = n.getBoundingClientRect(); return { t: n.textContent, c: [...n.children].map((b) => b.className).join(), x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; });
const hits = (l) => l.some((a, i) => l.slice(i + 1).some((b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2));

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  // Otwiera zapisaną trasę z konta. pts — punkty geometrii odcinka; extra — dodatkowe pola odcinka.
  async function open(points, { w = 390, hh = 844, mobile = true, look = null, extra = {}, mode = 'drive', init = null, dpr = 1 } = {}) {
    const { context, page } = await h.newApp({ viewport: { width: w, height: hh }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: dpr });
    await context.addInitScript(DEVICE); if (init) await context.addInitScript(init);
    if (look) await context.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (_) {} }, [LOOK, JSON.stringify(look)]);
    await context.route('https://tile.openstreetmap.org/**', (r) => { const m = r.request().url().match(/(\d+)\/(\d+)\/(\d+)\.png/).slice(1).join('_'), f = TILES && path.join(TILES, m + '.png'); r.fulfill({ status: 200, contentType: 'image/png', body: f && fs.existsSync(f) ? fs.readFileSync(f) : TILE }); });
    await h.signIn(page, A);
    await page.evaluate(([o, pts, extra, mode]) => {
      const M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip; let t = M.renameTrip(M.emptyTrip(), 'Trasa');
      t = M.add(t, { ...pts[0], name: 'Start', kind: 'start', mode: 'none' }); t = M.add(t, { ...pts[pts.length - 1], name: 'Cel', kind: 'finish', mode });
      const routes = {}; for (const s of R.displaySegments(t, {})) routes[s.key] = { key: s.key, mode, status: 'routed', legalAccess: 'unverified', points: pts, km: 2.6, ...extra };
      window.__ntFake.routes[o] = [{ ...window.mkRoute('acc-1', 'Trasa', 59.2), data: I.pack(t, routes) }];
    }, [A.id, points, extra, mode]);
    await h.openPanel(page); const sel = '#nt-library-layer .lp__more[aria-label="Otwórz Trasa"]'; await page.waitForSelector(sel); await page.locator(sel).first().click();
    const f = () => h.plannerFrame(page); const until = async (fn, label) => { const end = Date.now() + 20000; while (Date.now() < end) { if (await fn()) return; await sleep(80); } throw new Error('nie doczekano: ' + label); };
    await until(async () => { const s = await h.plannerState(page); return s && s.routeId === 'acc-1' && s.preview; }, 'podgląd');
    await f().evaluate(() => { window.confirm = () => true; });
    const start = async () => { await f().evaluate(() => document.getElementById('nt-nav-start').click()); await sleep(200); };
    // Jazda od punktu a do b (indeksy geometrii) w n pomiarach co 1 s.
    const drive = async (a, b, n, x = {}) => { const g = Math.atan2((points[b].lon - points[a].lon) * Math.cos(points[a].lat * Math.PI / 180), points[b].lat - points[a].lat) * 180 / Math.PI;
      for (let i = 0; i < n; i++) { const t = (x.at ?? 0) + i * (x.step ?? 0.02); await f().evaluate((p) => window.__emit(p), { lat: points[a].lat + (points[b].lat - points[a].lat) * t, lon: points[a].lon + (points[b].lon - points[a].lon) * t, h: (g + 360) % 360, v: 14, ...x.fix }); await sleep(1000); } };
    return { context, page, f, until, start, drive, shot: (n) => SHOTS && page.screenshot({ path: path.join(SHOTS, n + '.png') }) };
  }

  await check('podgląd trasy: numery w trzech kolorach, bez nakładania, pod punktami trasy i nad linią, bez reakcji na dotyk', async () => {
    const t = await open(points, { extra: { signs } }); await sleep(500); const l = await t.f().evaluate(LABELS); await t.shot('numery_podglad'); assert.ok(l.length > 0); assert.equal(hits(l), false);
    const kinds = Object.fromEntries(l.map((x) => [x.t, x.c])); for (const k in kinds) assert.equal(kinds[k], { E4E20: 'is-e,is-e', 147: 'is-exit', 259: 'is-road' }[k], k);
    const p = await t.f().evaluate(() => { const n = document.querySelector('.leaflet-ntRoadSigns-pane'), s = getComputedStyle(n); return [s.zIndex, s.pointerEvents, getComputedStyle(n.querySelector('b')).pointerEvents]; }); assert.deepEqual(p, ['450', 'none', 'none']); await t.context.close();
  });
  await check('nawigacja: zjazd 147 i 259, tabliczki poziome na obróconej mapie i na swoim miejscu na linii', async () => {
    const t = await open(points, { extra: { signs }, look: { symbol: 'car', color: 'blue' }, dpr: 2 }); await t.start(); await t.drive(11, 12, 5, { at: 0.3, step: 0.05 }); await sleep(600);
    const l = await t.f().evaluate(LABELS), turn = await t.f().evaluate(() => window.NTPlannerNavState().turn); await t.shot('numery_nawigacja'); assert.ok(l.some((x) => x.t === '147'), JSON.stringify(l)); assert.equal(hits(l), false);
    assert.ok(Math.abs(turn.bearing) > 20, 'mapa obrócona ' + turn.bearing); for (const x of l) assert.ok(Math.abs(x.h - 22) < 0.6, 'pionowo: ' + JSON.stringify(x));
    const d = await t.f().evaluate(() => [...document.querySelectorAll('.nt-road-sign-box')].map((n) => { const r = n.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; let best = 1e9; for (const p of document.querySelectorAll('.leaflet-overlay-pane path')) { const m = p.getScreenCTM(), len = p.getTotalLength(); for (let i = 0; i <= 3000; i++) { const u = p.getPointAtLength(len * i / 3000).matrixTransform(m); best = Math.min(best, Math.hypot(u.x - x, u.y - y)); } } const M = document.getElementById('map').getBoundingClientRect(); return x > 0 && y > 0 && x < M.right && y < M.bottom ? best : 0; }));
    assert.ok(Math.max(...d) < 3, 'odległość od linii ' + d); await t.context.close();
  });
  await check('przesuwanie nie zmienia miejsc tabliczek; zoom przelicza układ', async () => {
    const t = await open(points, { extra: { signs }, w: 1280, hh: 800, mobile: false }); await sleep(400); const a = await t.f().evaluate(LABELS); const box = await t.f().locator('#map').boundingBox(), cx = box.x + 300, cy = box.y + 400;
    await t.page.mouse.move(cx, cy); await t.page.mouse.down(); await t.page.mouse.move(cx + 40, cy + 30, { steps: 6 }); await sleep(250); await t.page.mouse.up(); await sleep(500);
    const b = await t.f().evaluate(LABELS); const m = a.map((x) => b.find((y) => y.t === x.t && Math.hypot(y.x - x.x - 40, y.y - x.y - 30) < 6)); assert.ok(a.length && m.every(Boolean), JSON.stringify([a, b]));
    await t.f().locator('.leaflet-control-zoom-in').click(); await sleep(700); const c = await t.f().evaluate(LABELS); assert.equal(hits(c), false); await t.shot('numery_mac'); await t.context.close();
  });
  await check('wyłączona „Trasa samochodem” ukrywa numery; włączenie przywraca', async () => {
    const t = await open(points, { extra: { signs } }); await sleep(300); const n = (await t.f().evaluate(LABELS)).length; const flip = () => t.f().evaluate(() => { const c = document.getElementById('nt-plan-layer-drive'); c.checked = !c.checked; c.dispatchEvent(new Event('change')); });
    await flip(); assert.equal((await t.f().evaluate(LABELS)).length, 0); await flip(); assert.equal((await t.f().evaluate(LABELS)).length, n); await t.context.close();
  });
  await check('stara trasa: bez numerów; przeliczenie dodaje numery; Cofnij usuwa; „Zapisz” utrwala', async () => {
    const t = await open(points); await sleep(300); assert.equal((await t.f().evaluate(LABELS)).length, 0); let sent = 0;
    await t.context.route('https://valhalla1.openstreetmap.de/**', (r) => { const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }; if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers }); sent++; r.fulfill({ status: 200, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ ...real, trip: { ...real.trip, summary: { length: 2.6, time: 180 } } }) }); });
    const click = (id) => t.f().evaluate((x) => document.getElementById(x).click(), id), saved = () => t.page.evaluate((o) => window.__ntFake.routes[o][0].data.routes, A.id), one = async () => Object.values(await saved())[0];
    await t.page.evaluate(() => { for (const f of [window, document.getElementById('nt-integrated-route-iframe').contentWindow]) f.localStorage.setItem('nt-account-edit-preview-20261204:nt-staging-routing-consent-v1', 'granted'); }); await t.f().evaluate(() => { document.getElementById('route-consent').checked = true; });
    await click('toggle-trip-editor'); await t.until(async () => (await h.plannerState(t.page)).editing, 'edycja'); await click('compute-routes'); await t.until(async () => (await t.f().evaluate(LABELS)).length > 0, 'numery');
    assert.equal(sent, 1); assert.match(await t.f().evaluate(() => document.getElementById('auto-route-status').textContent), /Przebieg bez zmian. Dodano numery dróg — wybierz Zapisz/); assert.ok(!(await one()).signs, 'konto bez zmian do Zapisz');
    await click('quick-undo'); await sleep(200); assert.equal((await t.f().evaluate(LABELS)).length, 0); await click('quick-redo'); await sleep(200); assert.ok((await t.f().evaluate(LABELS)).length > 0);
    await t.page.evaluate(() => { window.__ntFake.allowUpdate = true; }); await t.f().evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Zapisz/.test(b.textContent.trim()) && !b.disabled && b.getClientRects().length && !b.closest('dialog')).click());
    await t.until(async () => (await one()).signs, 'zapis'); assert.deepEqual((await one()).signs, signs); assert.equal((await one()).points.length, points.length); await t.until(async () => !(await h.plannerState(t.page)).dirty, 'brak niezapisanych zmian'); await t.context.close();
  });
  await check('odcinek pieszy bez numerów; brak lub awaria road-signs.js nie blokuje planera', async () => {
    let t = await open(points, { extra: { signs }, mode: 'walk' }); await sleep(300); assert.equal((await t.f().evaluate(LABELS)).length, 0); await t.context.close();
    t = await open(points, { extra: { signs }, init: () => Object.defineProperty(window, 'NordicRoadSigns', { get: () => undefined, set() {} }) }); await t.start(); await t.drive(2, 3, 2); assert.ok(await t.f().evaluate(() => document.querySelectorAll('.leaflet-overlay-pane path').length > 0)); await t.context.close();
    t = await open(points, { extra: { signs }, init: () => { let v; Object.defineProperty(window, 'NordicRoadSigns', { get: () => v, set(x) { v = { ...x, createLayer: () => ({ set() { throw Error('test'); }, draw() { throw Error('test'); }, clear() {} }) }; } }); } }); assert.ok(await t.f().evaluate(() => document.querySelectorAll('.leaflet-overlay-pane path').length > 0)); await t.context.close();
  });

  assert.deepEqual(h.errors, [], 'błędy JS');
  console.log('ROADREF-01: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · błędy JS: ' + JSON.stringify(h.errors));
  await browser.close(); process.exit(passed === total ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
