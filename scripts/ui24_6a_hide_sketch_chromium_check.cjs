'use strict';
// UI24-6A: „Przywróć szkic trasy” ukryte w PRAWDZIWYM index.html + planner.html (Chromium), mechanizm zachowany.
// Uruchomienie z katalogu repozytorium:  node scripts/ui24_6a_hide_sketch_chromium_check.cjs
// Wymaga playwright i Leaflet (LEAFLET_DIR) jak scripts/nt_app_harness.cjs. Opcjonalnie CHROME_PATH.
// Sprawdza na Macu i telefonie, na trasie z wyznaczonymi odcinkami (podgląd i edycja):
// sekcja niewidoczna i poza kolejnością klawiatury, brak pustego fragmentu panelu,
// mechanizm #clear-routes nadal działa z poziomu kodu, a „Cofnij” przywraca wyznaczone odcinki.
const assert = require('node:assert/strict');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const TOTAL = 2;
async function check(name, fn) {
  await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 90000))]);
  passed++; console.log('PASS: ' + name);
}
const INSPECT = () => {
  const q = (id) => document.getElementById(id);
  const sec = q('advanced-route'), more = q('sheet-more');
  const shown = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  // Kolejność klawiatury: czy Tab może trafić w podsumowanie sekcji lub przycisk?
  const tabbable = [...document.querySelectorAll('#advanced-route summary, #clear-routes')].filter(shown);
  const moreShown = shown(more);
  const moreHasVisibleCard = !!more && [...more.children].some((c) => shown(c) && c.getBoundingClientRect().height > 1);
  return { hiddenAttr: sec.hidden, shown: shown(sec), tabbable: tabbable.length, moreShown, moreHasVisibleCard };
};

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  for (const view of [{ name: 'Mac 1309×745 (1440 przy 110%)', w: 1309, h: 745 }, { name: 'telefon 327×680 (360 przy 110%)', w: 327, h: 680, mobile: true }]) {
    await check(view.name + ': sekcja ukryta w podglądzie i edycji, mechanizm i Cofnij działają', async () => {
      const { context, page } = await h.newApp({ viewport: { width: view.w, height: view.h }, isMobile: !!view.mobile, hasTouch: !!view.mobile });
      await h.signIn(page, A);
      await page.evaluate((a) => { window.__ntFake.routes[a] = [window.mkRoute('acc-1', 'Konto Gnesta', 59.2)]; }, A.id);
      await h.openPanel(page);
      await page.waitForSelector('#nt-library-layer .lp__more[aria-label="Otwórz Konto Gnesta"]');
      await page.locator('#nt-library-layer .lp__more[aria-label="Otwórz Konto Gnesta"]').click();
      const frame = () => h.plannerFrame(page);
      const until = async (pred, label) => { const end = Date.now() + 20000; let st; while (Date.now() < end) { st = await h.plannerState(page); if (st && pred(st)) return st; await sleep(100); } throw new Error(label + ': ' + JSON.stringify(st)); };
      await until((s) => s.routeId === 'acc-1' && s.preview === true, 'podgląd acc-1');
      assert.equal((await h.plannerState(page)).points, 2);
      const expand = () => frame().evaluate(() => { if (innerWidth <= 800) document.getElementById('planner-sheet').dataset.sheet !== 'expanded' && document.getElementById('sheet-handle').click(); });
      let st = await frame().evaluate(INSPECT);
      assert.equal(st.hiddenAttr, true, 'podgląd: atrybut hidden'); assert.equal(st.shown, false, 'podgląd: niewidoczna'); assert.equal(st.tabbable, 0);
      await frame().evaluate(() => { window.confirm = () => true; const t = document.getElementById('save-toast'); if (t) t.hidden = true; });
      await frame().evaluate(() => document.getElementById('toggle-trip-editor').click());
      await until((s) => s.preview === false && s.editing === true, 'Edytuj');
      await expand(); await sleep(500);
      // Trasa ma wyznaczone odcinki: przed UI24-6A sekcja byłaby tu widoczna.
      const routed = await frame().evaluate(() => [...document.querySelectorAll('#advanced-route')].length === 1 && !document.getElementById('summary-section').hidden);
      assert.ok(routed, 'trasa z wyznaczonymi odcinkami (podsumowanie widoczne)');
      assert.equal(await frame().evaluate(() => document.getElementById('planner-sheet').dataset.accountPreview), 'false', 'tryb edycji (przed UI24-6A sekcja byłaby tu widoczna)');
      st = await frame().evaluate(INSPECT);
      assert.equal(st.hiddenAttr, true, 'edycja: atrybut hidden'); assert.equal(st.shown, false, 'edycja: niewidoczna'); assert.equal(st.tabbable, 0, 'edycja: poza klawiaturą');
      if (st.moreShown) assert.ok(st.moreHasVisibleCard, 'brak pustego fragmentu panelu');
      // Mechanizm pozostaje: wywołanie z kodu zamienia na szkic, „Cofnij” przywraca.
      const routeLine = () => frame().evaluate(() => document.getElementById('route-audit-summary')?.textContent || '');
      await frame().evaluate(() => document.getElementById('clear-routes').click()); await sleep(300);
      assert.match(await routeLine(), /szkic/i, 'po #clear-routes trasa jest szkicem');
      assert.equal((await frame().evaluate(INSPECT)).shown, false, 'po szkicu sekcja nadal ukryta');
      assert.equal(await frame().evaluate(() => document.getElementById('quick-undo').disabled), false, '„Cofnij” aktywne po szkicu');
      await frame().evaluate(() => document.getElementById('quick-undo').click()); await sleep(300);
      assert.doesNotMatch(await routeLine(), /nieobliczona – szkic/i, '„Cofnij” przywraca wyznaczone odcinki');
      st = await frame().evaluate(INSPECT);
      assert.equal(st.shown, false, 'po Cofnij sekcja nadal ukryta');
      await context.close();
    });
  }
  await browser.close();
  const foreign = h.foreign.filter((u) => !/valhalla|openstreetmap|nominatim|overpass/.test(u));
  assert.deepEqual(foreign, [], 'brak nieoczekiwanych zapytań zewnętrznych');
  console.log(`UI24-6A: ${passed}/${TOTAL} PASS`);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
