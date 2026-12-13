'use strict';
// Kontrola komponentu B4.3 w prawdziwej przeglądarce Chromium (Playwright).
// Uruchomienie z katalogu repozytorium:
//   node scripts/library_panel_chromium_check.cjs
// Wymaga pakietu playwright (np. `npm install --no-save playwright` i `npx playwright install chromium`).
// Zamiast pobranego Chromium można wskazać zainstalowaną przeglądarkę: CHROME_PATH=/usr/bin/google-chrome
// Skrypt niczego nie zapisuje i nie łączy się z siecią (dane testowe są lokalne).
const path = require('node:path');
const assert = require('node:assert/strict');

let chromium;
try { ({ chromium } = require('playwright')); }
catch (_) {
  try { ({ chromium } = require(path.join(require('node:child_process').execSync('npm root -g').toString().trim(), 'playwright'))); }
  catch (__) { console.error('Brak pakietu playwright. Zainstaluj: npm install --no-save playwright'); process.exit(2); }
}

const ROOT = path.join(__dirname, '..');
const JS = path.join(ROOT, 'library-b4.3', 'library-panel.js');
const CSS = path.join(ROOT, 'library-b4.3', 'library-panel.css');
const DEMO = 'file://' + path.join(ROOT, 'library-b4.3', 'library-panel-demo.html');

const HARNESS = `<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8">
<style>html,body{margin:0;height:100%}#app{position:relative;height:100vh;background:#cde}</style></head>
<body><button id="opener">Biblioteka</button><div id="app"></div></body></html>`;

let passed = 0;
async function check(name, fn) { await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 20000))]); passed++; console.log('PASS: ' + name); }

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const errors = [];
  async function fresh() {
    const page = await browser.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setContent(HARNESS);
    await page.addStyleTag({ path: CSS });
    await page.addScriptTag({ path: JS });
    await page.evaluate(() => {
      // Sterowany loader: każde wywołanie czeka na window.resolveNext(dane) albo window.rejectNext().
      window.calls = 0; window.queue = [];
      window.resolveNext = (v) => window.queue.shift().resolve(v);
      window.rejectNext = () => window.queue.shift().reject(new Error('test'));
      const loader = () => { window.calls++; return new Promise((resolve, reject) => window.queue.push({ resolve, reject })); };
      window.R = (id, name) => ({ id, name, distanceKm: 5, where: 'cloud' });
      window.panel = new LibraryPanel({
        mount: document.getElementById('app'), user: { name: 'Test' },
        loaders: { routes: loader, points: async () => [], community: async () => [] },
        onImportGpx: () => {}
      });
      document.getElementById('opener').onclick = () => window.panel.open();
    });
    return page;
  }
  const focusKey = (page) => page.evaluate(() => {
    const a = document.activeElement;
    return a === document.body ? 'BODY' : (a.dataset.lpFocus || (a === window.panel.root ? 'PANEL' : a.tagName));
  });
  const settle = (page) => page.evaluate(() => new Promise((r) => setTimeout(r, 0)));

  await check('1. clear() czyści listę i nie uruchamia loadera; dane wracają dopiero po refresh()', async () => {
    const page = await fresh();
    await page.click('#opener');
    await page.evaluate(() => window.resolveNext([window.R('a', 'Trasa konta A')]));
    await settle(page);
    assert.equal(await page.locator('.lp__name').count(), 1);
    await page.evaluate(() => { window.panel.refresh(); window.panel.clear(); });
    await page.evaluate(() => window.resolveNext([window.R('a', 'Trasa konta A')])); // spóźniona odpowiedź
    await settle(page);
    assert.equal(await page.evaluate(() => window.calls), 2, 'clear() nie wywołał loadera');
    assert.equal(await page.locator('.lp__name').count(), 0, 'stare trasy nie wróciły');
    assert.equal(await page.getByText('Zaplanuj pierwszą trasę').count(), 0, 'brak fałszywego pustego stanu');
    await page.keyboard.press('Escape'); await page.click('#opener'); await settle(page);
    assert.equal(await page.evaluate(() => window.calls), 2, 'ponowne otwarcie nic nie pobiera');
    await page.evaluate(() => { window.panel.refresh(); window.resolveNext([window.R('b', 'Trasa konta B')]); });
    await settle(page);
    assert.equal(await page.evaluate(() => window.calls), 3);
    assert.deepEqual(await page.locator('.lp__name').allTextContents(), ['Trasa konta B']);
    await page.close();
  });

  await check('2. strzałki, Home i End przenoszą fokus na nową zakładkę; aria-selected i tabindex zgodne', async () => {
    const page = await fresh();
    await page.click('#opener');
    await page.evaluate(() => window.resolveNext([]));
    await page.focus('[data-lp-focus="tab-routes"]');
    for (const [key, id] of [['ArrowRight', 'points'], ['ArrowRight', 'community'], ['ArrowRight', 'routes'], ['ArrowLeft', 'community'], ['Home', 'routes'], ['End', 'community']]) {
      await page.keyboard.press(key);
      await settle(page);
      assert.equal(await focusKey(page), 'tab-' + id, key);
      const state = await page.$$eval('[role=tab]', (tabs) => tabs.map((t) => [t.id, t.getAttribute('aria-selected'), t.getAttribute('tabindex')]));
      for (const [tid, sel, tab] of state) {
        assert.equal(sel, String(tid === 'lp-tab-' + id));
        assert.equal(tab, tid === 'lp-tab-' + id ? '0' : '-1');
      }
    }
    await page.close();
  });

  await check('3. fokus przycisku karty wraca po stabilnym ID; gdy trasy nie ma, zostaje w panelu', async () => {
    const page = await fresh();
    await page.click('#opener');
    await page.evaluate(() => window.resolveNext([window.R('a', 'A'), window.R('b', 'B'), window.R('c', 'C')]));
    await settle(page);
    await page.focus('[data-lp-focus="open-b"]');
    await page.evaluate(() => { window.panel.refresh(); });
    assert.notEqual(await focusKey(page), 'BODY', 'podczas ładowania');
    await page.evaluate(() => window.resolveNext([window.R('x', 'X'), window.R('a', 'A'), window.R('b', 'B')]));
    await settle(page);
    assert.equal(await focusKey(page), 'open-b');
    await page.evaluate(() => { window.panel.refresh(); window.resolveNext([window.R('x', 'X'), window.R('a', 'A')]); });
    await settle(page);
    assert.equal(await focusKey(page), 'open-a', 'sąsiednia karta');
    await page.evaluate(() => { window.panel.refresh(); window.resolveNext([]); });
    await settle(page);
    const k = await focusKey(page);
    assert.notEqual(k, 'BODY');
    assert.ok(await page.evaluate(() => window.panel.root.contains(document.activeElement)), 'fokus w panelu: ' + k);
    await page.close();
  });

  await check('4. null, undefined i nie-tablica pokazują błąd z „Spróbuj ponownie”, [] pokazuje brak tras', async () => {
    for (const bad of ['null', 'undefined', '({})', '"tekst"']) {
      const page = await fresh();
      await page.click('#opener');
      await page.evaluate('window.resolveNext(' + bad + ')');
      await settle(page);
      assert.equal(await page.locator('.lp__empty[role=alert]').count(), 1, bad);
      assert.equal(await page.getByRole('button', { name: 'Spróbuj ponownie' }).count(), 1);
      await page.getByRole('button', { name: 'Spróbuj ponownie' }).click();
      await page.evaluate(() => window.resolveNext([]));
      await settle(page);
      assert.equal(await page.getByText('Zaplanuj pierwszą trasę').count(), 1, 'po ponowieniu [] to brak tras');
      assert.notEqual(await focusKey(page), 'BODY', 'fokus po ponowieniu');
      await page.close();
    }
  });

  await check('5. panel przykrywa mapę (z-index), Escape zamyka i oddaje fokus', async () => {
    const page = await fresh();
    await page.evaluate(() => {
      const leaflet = document.createElement('div');
      leaflet.style.cssText = 'position:absolute;inset:0;z-index:1000';
      leaflet.className = 'fake-leaflet-control';
      document.getElementById('app').prepend(leaflet);
    });
    await page.click('#opener');
    await page.evaluate(() => window.resolveNext([]));
    const hit = await page.evaluate(() => { const r = window.panel.root.getBoundingClientRect(); return document.elementFromPoint(r.left + 40, r.top + 40).closest('.lp') !== null; });
    assert.ok(hit, 'kliknięcie trafia w panel, nie w warstwę mapy');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'opener');
    await page.close();
  });

  await check('6. plik demo działa z aktualnym kodem (bez błędów, lista tras widoczna)', async () => {
    const page = await browser.newPage();
    page.on('pageerror', (e) => errors.push('demo: ' + e.message));
    await page.goto(DEMO);
    await page.waitForSelector('.lp__name');
    assert.ok(await page.locator('.lp__name').count() > 0);
    const src = await page.evaluate(() => [...document.scripts].map((s) => s.textContent).join('\n'));
    assert.match(src, /awaitingRefresh/, 'demo zawiera wersję v2 skryptu');
    assert.match(src, /validItem/, 'demo zawiera wersję v3 skryptu');
    await page.close();
  });

  await check('7. clear() usuwa inicjał i informację o synchronizacji; setUser() ustawia nowe dane', async () => {
    const page = await fresh();
    await page.evaluate(() => window.panel.setUser({ name: 'Marek', syncedAt: Date.now() }));
    await page.click('#opener');
    await page.evaluate(() => window.resolveNext([]));
    assert.equal(await page.textContent('.lp__avatar'), 'M');
    assert.match(await page.textContent('.lp__sync'), /Zsynchronizowano/);
    await page.evaluate(() => window.panel.clear());
    assert.equal(await page.textContent('.lp__avatar'), '?');
    assert.equal(await page.textContent('.lp__sync'), '');
    await page.evaluate(() => window.panel.setUser({ name: 'Ola', syncedAt: Date.now() }));
    assert.equal(await page.textContent('.lp__avatar'), 'O');
    await page.close();
  });

  await check('8. [null] i inne niepoprawne elementy dają komunikat błędu bez błędu JavaScript', async () => {
    for (const bad of ['[null]', '[undefined]', '[42]', '[{name:"bez id"}]', '[{id:"a"}]', '[R("a","OK"), null]']) {
      const page = await fresh();
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      await page.click('#opener');
      await page.evaluate('window.resolveNext(' + bad.replace('R(', 'window.R(') + ')');
      await settle(page);
      assert.equal(await page.locator('.lp__empty[role=alert]').count(), 1, bad);
      assert.equal(await page.getByRole('button', { name: 'Spróbuj ponownie' }).count(), 1, bad);
      assert.deepEqual(pageErrors, [], bad);
      await page.close();
    }
    const page = await fresh();
    await page.click('#opener');
    await page.evaluate(() => window.resolveNext([{ id: 1, name: 'Zła geometria', path: [[1, 'x'], null] }]));
    await settle(page);
    assert.equal(await page.locator('.lp__name').count(), 1);
    assert.equal(await page.locator('polyline').count(), 0);
    await page.close();
  });

  await check('9. focus trap: Tab i Shift+Tab spoza otwartego panelu wracają do panelu', async () => {
    const page = await fresh();
    await page.evaluate(() => { const b = document.createElement('button'); b.id = 'tlo'; b.textContent = 'Tło'; document.body.append(b); });
    await page.click('#opener');
    await page.evaluate(() => window.resolveNext([window.R('a', 'A')]));
    await settle(page);
    const inside = () => page.evaluate(() => window.panel.root.contains(document.activeElement));
    await page.focus('#tlo');
    await page.keyboard.press('Tab');
    assert.ok(await inside(), 'Tab z tła');
    assert.equal(await focusKey(page), 'close');
    await page.focus('#opener');
    await page.keyboard.press('Shift+Tab');
    assert.ok(await inside(), 'Shift+Tab z tła');
    assert.equal(await focusKey(page), 'gpx');
    for (let i = 0; i < 15; i++) { await page.keyboard.press('Tab'); assert.ok(await inside(), 'Tab nr ' + (i + 1)); }
    await page.keyboard.press('Escape');
    await page.focus('#tlo');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'opener', 'zamknięty panel nie przechwytuje Tab');
    await page.close();
  });

  // ---------- Etap 4b ----------
  async function freshSections() {
    const page = await browser.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setContent(HARNESS);
    await page.addStyleTag({ path: CSS });
    await page.addScriptTag({ path: JS });
    await page.evaluate(() => {
      window.calls = 0; window.queue = [];
      window.resolveNext = (v) => window.queue.shift().resolve(v);
      window.panel = new LibraryPanel({
        mount: document.getElementById('app'), user: { name: 'Test' }, mapTone: 'light',
        showFilters: false, showBadges: false,
        sections: [{ id: 'account', title: 'Na koncie', empty: 'Brak tras na koncie.' }, { id: 'device', title: 'Na tym urządzeniu', empty: 'Brak tras w tej przeglądarce.' }],
        loaders: { routes: () => { window.calls++; return new Promise((resolve, reject) => window.queue.push({ resolve, reject })); } }
      });
      document.getElementById('opener').onclick = () => window.panel.open();
    });
    return page;
  }

  await check('10. 4b: sekcje, komunikat, bez paska przy jednej zakładce, brak filtrów, plakietek i Importuj GPX; spóźniony komunikat ignorowany', async () => {
    const page = await freshSections();
    await page.click('#opener');
    await page.evaluate(() => window.resolveNext({ items: [{ id: 'account:1', name: 'Kungsleden', section: 'account', where: 'cloud' }], notices: { device: '1 zapisu w tej przeglądarce nie da się odczytać. Nie został usunięty.' } }));
    await settle(page);
    assert.deepEqual(await page.locator('.lp__section').allTextContents(), ['Na koncie', 'Na tym urządzeniu']);
    assert.equal(await page.locator('.lp__chips').count(), 0);
    assert.equal(await page.locator('.lp__badge').count(), 0);
    assert.equal(await page.locator('.lp__tabs, [role="tab"]').count(), 0, '4b v2: jedna zakładka – bez paska zakładek');
    assert.equal(await page.locator('#lp-list[role="region"][aria-label="Trasy"]').count(), 1);
    assert.equal(await page.getByText('Importuj GPX').count(), 0);
    assert.equal(await page.getByText('Brak tras w tej przeglądarce.').count(), 1);
    assert.equal(await page.locator('.lp__notice[role="status"]').count(), 1);
    assert.ok(await page.locator('.lp__notice').isVisible());
    await page.evaluate(() => { window.panel.refresh(); window.panel.clear(); });
    await page.evaluate(() => window.resolveNext({ items: [{ id: 'account:9', name: 'Stara', section: 'account' }], notices: { device: 'Stary komunikat' } }));
    await settle(page);
    assert.equal(await page.locator('.lp__notice').count(), 0);
    assert.equal(await page.getByText('Stara').count(), 0);
    await page.close();
  });

  await check('11. 4b: Escape zamyka tylko panel i nie dociera do innych nasłuchów dokumentu', async () => {
    const page = await freshSections();
    await page.evaluate(() => {
      window.otherEsc = 0;
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.otherEsc++; });
      document.body.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.otherEsc++; });
    });
    await page.click('#opener');
    await page.evaluate(() => window.resolveNext({ items: [] }));
    await settle(page);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.panel.root.hidden), true);
    assert.equal(await page.evaluate(() => window.otherEsc), 0, 'inne nasłuchy nie dostały Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'opener');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.otherEsc), 2, 'zamknięty panel nie blokuje Escape');
    await page.close();
  });

  assert.deepEqual(errors, [], 'błędy strony: ' + errors.join('; '));
  await browser.close();
  console.log('Chromium: ' + passed + '/11 PASS');
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
