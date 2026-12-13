'use strict';
// Kontrola modułu danych biblioteki (etap 4a) w prawdziwej przeglądarce Chromium (Playwright).
// Uruchomienie z katalogu repozytorium:
//   node scripts/library_adapter_chromium_check.cjs
// Wymaga pakietu playwright; można wskazać przeglądarkę: CHROME_PATH=/usr/bin/google-chrome
// Ładuje te same skrypty modelu tras co planer i prawdziwy localStorage przeglądarki. Bez sieci i bez Supabase.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');

let chromium;
try { ({ chromium } = require('playwright')); }
catch (_) {
  try { ({ chromium } = require(path.join(require('node:child_process').execSync('npm root -g').toString().trim(), 'playwright'))); }
  catch (__) { console.error('Brak pakietu playwright. Zainstaluj: npm install --no-save playwright'); process.exit(2); }
}

const ROOT = path.join(__dirname, '..');
const SCRIPTS = ['staging-trips/route-model.js', 'staging-trips/routing-core.js', 'staging-trips-integrated/integration-model.js',
  'staging-account-edit-preview-20261204/library-adapter.js'];

let passed = 0;
async function check(name, fn) {
  await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 20000))]);
  passed++; console.log('PASS: ' + name);
}

(async () => {
  // Tymczasowa strona w katalogu systemowym (repozytorium pozostaje bez zmian).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nt-4a-'));
  const page = path.join(dir, 'index.html');
  fs.writeFileSync(page, '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>' +
    SCRIPTS.map((s) => '<script src="' + 'file://' + path.join(ROOT, s) + '"></script>').join('') + '</body></html>');
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  const tab = await browser.newPage();
  tab.on('pageerror', (e) => errors.push(e.message));
  await tab.goto('file://' + page);

  await check('moduł ładuje się w przeglądarce razem z modelem tras planera', async () => {
    const ok = await tab.evaluate(() => !!(window.NTLibraryData && window.NordicIntegratedTrip && window.NordicRoutingCore && window.NordicTripModel));
    assert.ok(ok);
  });

  await check('odczyt prawdziwego localStorage (także starszy klucz), bez żadnego zapisu', async () => {
    const res = await tab.evaluate(async () => {
      const M = window.NordicTripModel, R = window.NordicRoutingCore, I = window.NordicIntegratedTrip, D = window.NTLibraryData;
      localStorage.clear();
      let t = M.renameTrip(M.emptyTrip(), 'Trasa testowa');
      t = M.add(t, { lat: 59.10, lon: 17.50, name: 'Start', kind: 'start', mode: 'none' });
      t = M.add(t, { lat: 59.12, lon: 17.56, name: 'Parking', kind: 'parking', mode: 'drive' });
      const routes = {};
      for (const s of R.displaySegments(t, {})) routes[s.key] = { key: s.key, mode: s.mode, status: 'routed', legalAccess: 'unverified', points: [s.from, { lat: 59.115, lon: 17.53 }, s.to], km: 4.2 };
      const full = { id: 't-full', name: 'Pełna', data: I.pack(t, routes), manualGaps: [] };
      const draft = { id: 't-draft', name: 'Szkic', data: I.pack(t, {}), manualGaps: [] };
      localStorage.setItem(D.ARCHIVE_KEYS[6], JSON.stringify({ version: 1, activeId: null, items: [full, draft] }));
      const snapshot = JSON.stringify(Object.entries(localStorage));
      const calls = [];
      const orig = { set: Storage.prototype.setItem, remove: Storage.prototype.removeItem, clear: Storage.prototype.clear };
      Storage.prototype.setItem = function (k) { calls.push('set:' + k); return orig.set.apply(this, arguments); };
      Storage.prototype.removeItem = function (k) { calls.push('remove:' + k); return orig.remove.apply(this, arguments); };
      Storage.prototype.clear = function () { calls.push('clear'); return orig.clear.apply(this, arguments); };
      const lib = D.createLibraryData({ unpack: I.unpack, displaySegments: R.displaySegments });
      const owner = '11111111-1111-4111-8111-111111111111';
      const out = await lib.load({ library: { list: async () => [full] }, session: () => ({ owner, generation: 1 }), storage: localStorage });
      Object.assign(Storage.prototype, { setItem: orig.set, removeItem: orig.remove, clear: orig.clear });
      return { out, calls, same: snapshot === JSON.stringify(Object.entries(localStorage)) };
    });
    assert.deepEqual(res.calls, [], 'brak zapisów');
    assert.ok(res.same, 'localStorage bez zmian');
    assert.deepEqual(res.out.device.map((x) => x.name), ['Pełna', 'Szkic']);
    assert.equal(res.out.device[0].distanceKm, 4.2);
    assert.ok(res.out.device[0].path.length >= 2);
    assert.equal(res.out.device[1].distanceKm, undefined, 'szkic bez dystansu');
    assert.equal(res.out.device[1].path, undefined, 'szkic bez miniatury');
    assert.deepEqual(res.out.device.map((x) => x.accountCopy), ['same', 'none']);
    assert.deepEqual(res.out.account.map((x) => x.id), ['account:t-full']);
  });

  await check('dane z modułu wyświetlają się w panelu B4.3 bez błędów', async () => {
    await tab.addStyleTag({ path: path.join(ROOT, 'library-b4.3', 'library-panel.css') });
    await tab.addScriptTag({ path: path.join(ROOT, 'library-b4.3', 'library-panel.js') });
    const names = await tab.evaluate(async () => {
      const R = window.NordicRoutingCore, I = window.NordicIntegratedTrip, D = window.NTLibraryData;
      const lib = D.createLibraryData({ unpack: I.unpack, displaySegments: R.displaySegments });
      const data = await lib.load({ library: null, session: () => ({ owner: null, generation: 1 }), storage: localStorage });
      const mount = document.createElement('div'); mount.style.cssText = 'position:relative;height:600px'; document.body.append(mount);
      const panel = new window.LibraryPanel({ mount, loaders: { routes: async () => data.device } });
      await panel.open();
      return { names: [...mount.querySelectorAll('.lp__name')].map((n) => n.textContent), lines: mount.querySelectorAll('polyline').length };
    });
    assert.deepEqual(names.names, ['Pełna', 'Szkic']);
    assert.equal(names.lines, 1, 'miniatura tylko dla trasy w pełni wyznaczonej');
    await tab.evaluate(() => localStorage.clear());
  });

  await check('v2: 150 000 punktów bez RangeError; nieprawidłowe wpisy zliczone; A → B → A odrzucone', async () => {
    const res = await tab.evaluate(async () => {
      const R = window.NordicRoutingCore, I = window.NordicIntegratedTrip, D = window.NTLibraryData;
      const many = Array.from({ length: 150000 }, (_, i) => ({ lat: 59 + Math.sin(i / 2000) * 0.05, lon: 17 + i * 0.000002 }));
      let big;
      try { big = D.thumbnail(many).length; } catch (e) { big = e.name; }
      localStorage.setItem(D.ARCHIVE_KEYS[0], JSON.stringify({ version: 1, activeId: null, items: [{ id: 't-ok', name: 'Dobra', data: {}, manualGaps: [] }, null, { id: '', name: 'x' }] }));
      const lib = D.createLibraryData({ unpack: I.unpack, displaySegments: R.displaySegments });
      const local = await lib.load({ library: null, session: () => ({ owner: null, generation: 1 }), storage: localStorage });
      const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
      let current = { owner: A, generation: 1 };
      let code = null;
      try {
        await lib.load({ library: { list: async () => { current = { owner: B, generation: 2 }; current = { owner: A, generation: 3 }; return []; } }, session: () => current, storage: localStorage });
      } catch (e) { code = e.code; }
      localStorage.clear();
      return { big, invalid: local.deviceInvalid, names: local.device.map((x) => x.name), code };
    });
    assert.ok(Number.isInteger(res.big) && res.big <= 64, 'miniatura: ' + res.big);
    assert.equal(res.invalid, 2);
    assert.deepEqual(res.names, ['Dobra']);
    assert.equal(res.code, 'ACCOUNT_CHANGED');
  });

  assert.deepEqual(errors, [], 'błędy strony: ' + errors.join('; '));
  await browser.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('Chromium (4a): ' + passed + '/4 PASS');
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
