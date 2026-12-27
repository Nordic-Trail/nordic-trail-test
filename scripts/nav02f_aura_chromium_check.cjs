'use strict';
// NAV-02F: aura pod znacznikiem i okrąg dokładności GPS. PRAWDZIWY index.html + planner.html (Chromium). GPS, konto, serwer tras i kafle podstawione.
// node scripts/nav02f_aura_chromium_check.cjs   (LEAFLET_DIR, CHROME_PATH, SHOTS_DIR, TILE_DIR, ONLY; wymaga playwright, leaflet, pngjs)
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

const P = [{ lat: 59.2, lon: 17.5 }, { lat: 59.21, lon: 17.53 }, { lat: 59.22, lon: 17.56 }];
const STATE = () => {
  const q = (s) => document.querySelector(s), C = (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, parseFloat(getComputedStyle(e).width)]; }; // szerokość bez wpływu obrotu mapy
  const a = q('.nt-nav-aura'), c = q('.nt-nav-position-accuracy'), z = (n) => q('.leaflet-' + n + '-pane') ? +getComputedStyle(q('.leaflet-' + n + '-pane')).zIndex : null;
  return { aura: a && C(a), symbol: a && a.dataset.symbol, border: a && getComputedStyle(a).borderTopWidth, events: a && getComputedStyle(a).pointerEvents,
    acc: c && [c.getBBox().width, c.getAttribute('stroke'), c.getAttribute('stroke-width')], arrow: q('.nt-nav-arrow') && C(q('.nt-nav-arrow')), dot: !!q('.nt-nav-position-live:not(.nt-nav-arrow)'), grey: !!q('.nt-nav-position-stale'), panes: [z('ntNavAura'), z('overlay'), z('ntNavPosition')], count: document.querySelectorAll('.nt-nav-aura').length };
};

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

  for (const [name, look, size] of [['strzałka', null, 86.4], ['samochód', { symbol: 'car', color: 'red' }, 100.8]]) await check(name + ': aura na środku znacznika, stała wielkość; okrąg GPS rośnie niezależnie', async () => {
    const t = await open(P, { look }); await t.start(); await t.drive(0, 1, 4, { fix: { acc: 10 } }); const a = await t.f().evaluate(STATE); await t.shot('aura_' + name + '_10m');
    await t.drive(0, 1, 2, { at: 0.08, fix: { acc: 45 } }); const b = await t.f().evaluate(STATE); await t.shot('aura_' + name + '_45m');
    for (const s of [a, b]) { assert.ok(Math.abs(s.aura[2] - size) < 0.6, 'wielkość ' + s.aura[2]); assert.ok(Math.hypot(s.aura[0] - s.arrow[0], s.aura[1] - s.arrow[1]) < 1, 'środek'); assert.equal(s.border, '0px'); assert.equal(s.events, 'none'); assert.deepEqual(s.acc.slice(1), ['#2f80ed', '1.5']); assert.equal(s.count, 1); }
    assert.ok(b.acc[0] > a.acc[0] * 4, 'okrąg ' + a.acc[0] + ' → ' + b.acc[0]); assert.deepEqual(a.panes, [300, 400, 640]); await t.context.close();
  });
  await check('pozycja nieaktualna: szara kropka bez aury i bez okręgu; świeży pomiar przywraca oba', async () => {
    const t = await open(P); await t.start(); await t.drive(0, 1, 3); await t.until(async () => (await t.f().evaluate(STATE)).grey, 'szara kropka'); const s = await t.f().evaluate(STATE);
    assert.deepEqual([s.aura, s.acc, s.arrow], [null, null, null]); await t.shot('aura_nieaktualna'); await t.drive(0, 1, 3, { at: 0.2 }); const b = await t.f().evaluate(STATE); assert.ok(b.aura && b.acc && !b.grey); await t.context.close();
  });
  await check('koniec nawigacji sprząta aurę; druga nawigacja ma jedną', async () => {
    const t = await open(P); await t.start(); await t.drive(0, 1, 2); await t.f().evaluate(() => document.getElementById('nt-nav-end').click()); await sleep(400); assert.equal((await t.f().evaluate(STATE)).count, 0);
    await t.start(); await t.drive(0, 1, 3); assert.equal((await t.f().evaluate(STATE)).count, 1); await t.context.close();
  });

  assert.deepEqual(h.errors, [], 'błędy JS');
  console.log('NAV-02F: ' + passed + '/' + total + (passed === total ? ' PASS' : ' FAIL') + ' · błędy JS: ' + JSON.stringify(h.errors));
  await browser.close(); process.exit(passed === total ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
