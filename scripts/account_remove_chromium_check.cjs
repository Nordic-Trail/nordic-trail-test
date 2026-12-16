'use strict';
// UI24-2: „Usuń z konta” w PRAWDZIWYM index.html + planner.html + panelu B4.3 (Chromium).
// Uruchomienie z katalogu repozytorium:
//   node scripts/account_remove_chromium_check.cjs
// Wymaga playwright i lokalnej kopii Leaflet 1.9.4 (LEAFLET_DIR). Środowisko: scripts/nt_app_harness.cjs.
// DELETE, UPDATE i INSERT działają wyłącznie w makiecie (S.allowDelete, S.allowUpdate, S.allowInsert).
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, createHarness, A, B, ROOT } = require('./nt_app_harness.cjs');

const ARCHIVE_KEY = 'nt-account-edit-preview-20261204:nt-integrated-preview-named-trips-20261123-v1';
let passed = 0;
const TOTAL = 10;
async function check(name, fn) {
  await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 60000))]);
  passed++; console.log('PASS: ' + name);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  const { newApp, signIn, switchDirect, openPanel, plannerFrame, plannerState, errors, foreign } = h;
  const L = '#nt-library-layer ';
  const deletes = page => page.evaluate(()=>window.__ntFake.deletes.length);
  const accountIds = page => page.evaluate(a=>window.__ntFake.routes[a].map(r=>r.id),A.id);
  async function reopen(page){
    await openPanel(page);
    await page.waitForSelector(L+'[aria-labelledby="lp-section-account"] .lp__card');
  }
  const { context, page } = await newApp();
  await signIn(page, A);
  await page.evaluate(async ({ a, key }) => {
    const clone = (v) => JSON.parse(JSON.stringify(v));
    const k1 = window.mkRoute('acc-1', 'Kungsleden', 59.2), k3 = window.mkRoute('acc-3', 'Gotland', 59.26);
    const k3local = clone(k3); k3local.name = 'Gotland (zmiany lokalne)';
    const oland = window.mkRoute('t-loc', 'Öland', 59.3), copy = await window.NTRouteIntegrity.copyFor(oland);
    window.__copyId = copy.id;
    window.__ntFake.routes[a] = [k1, window.mkRoute('acc-2', 'Tyresta', 59.23), k3, copy.item,
      window.mkRoute('acc-5', 'Sarek', 59.32), window.mkRoute('acc-6', 'Abisko', 59.35), window.mkRoute('acc-7', 'Kebnekaise', 59.38)];
    localStorage.setItem(key, JSON.stringify({ version: 1, activeId: 'acc-1', items: [clone(k1), k3local, oland] }));
    window.__ntFake.allowDelete = true; window.__ntFake.allowUpdate = true; window.__ntFake.allowInsert = true;
    window.storageCalls.length = 0;
  }, { a: A.id, key: ARCHIVE_KEY });
  const archiveBefore = await page.evaluate((k) => localStorage.getItem(k), ARCHIVE_KEY);
  await reopen(page);

  const card=page.locator(L+'.lp__more[aria-label="Otwórz Kungsleden"]').first();
  await check('1. Account cards only open, local save retained',async()=>{
    assert.equal(await page.locator(L+'[aria-labelledby="lp-section-account"] .lp__action').count(),0);
    assert.ok(await page.locator(L+'[aria-labelledby="lp-section-device"] .lp__action').count());
    assert.equal(await card.textContent(),'');
    assert.ok(await card.evaluate(b=>b.offsetWidth>=b.parentElement.clientWidth-2 && b.offsetHeight>=b.parentElement.clientHeight-2));
  });
  let f;
  await check('2. Open by tapping thumbnail',async()=>{
    await card.click({position:{x:23,y:22}});
    await page.waitForFunction(()=>!document.getElementById('nt-integrated-route-overlay').hidden);
    f=plannerFrame(page);
    await f.waitForSelector('#quick-remove-account:not([hidden]):not([disabled])',{state:'attached'});
    if(await f.locator('#sheet-handle').isVisible()) await f.locator('#sheet-handle').click();
    assert.equal(await deletes(page),0);
  });
  await check('3. Cancel map removal',async()=>{
    await f.locator('#quick-delete-route').click();
    assert.match(await f.locator('#removal-info').innerText(),/pozostanie zapisana/);
    await f.locator('#route-removal [value="cancel"]').click();
    assert.equal(await deletes(page),0);
  });
  await check('4. Cancel account removal',async()=>{
    await f.locator('#quick-remove-account').click();
    await f.waitForSelector('#route-removal[open]');
    assert.match(await f.locator('#removal-info').innerText(),/wszystkich urządzeniach/);
    await page.keyboard.press('Escape');
    await f.waitForSelector('#route-removal',{state:'hidden'});
    assert.equal(await deletes(page),0);
  });
  await check('5. Clear map only',async()=>{
    await f.locator('#quick-delete-route').click();
    await f.locator('#removal-yes').click();
    await f.waitForSelector('#quick-remove-account[hidden]',{state:'attached'});
    assert.equal(await deletes(page),0);
    assert.ok((await accountIds(page)).includes('acc-1'));
  });
  await check('6. Reopen route and change revision during confirmation',async()=>{
    await page.locator('#nt-close-planner-btn').click();
    await reopen(page);
    await card.click();
    await f.waitForSelector('#quick-remove-account:not([hidden]):not([disabled])',{state:'attached'});
    if(await f.locator('#sheet-handle').isVisible()) await f.locator('#sheet-handle').click();
    await f.locator('#quick-remove-account').click();
    await f.waitForSelector('#route-removal[open]');
    await page.evaluate(a=>window.__ntFake.bump(a,'acc-1'),A.id);
    await f.locator('#removal-yes').click();
    await f.waitForSelector('#quick-remove-account:not([disabled])',{state:'attached'});
    assert.ok((await accountIds(page)).includes('acc-1'));
  });
  await check('7. Confirm deletion of another route',async()=>{
    await page.locator('#nt-close-planner-btn').click();
    await reopen(page);
    await page.locator(L+'.lp__more[aria-label="Otwórz Tyresta"]').click();
    await f.waitForSelector('#quick-remove-account:not([hidden]):not([disabled])',{state:'attached'});
    if(await f.locator('#sheet-handle').isVisible()) await f.locator('#sheet-handle').click();
    const before=await deletes(page);
    await f.locator('#quick-remove-account').click();
    await f.locator('#removal-yes').click();
    await f.waitForSelector('#quick-remove-account[hidden]',{state:'attached'});
    assert.equal(await deletes(page),before+1);
    assert.ok(!(await accountIds(page)).includes('acc-2'));
  });
  await check('8. Local archive unchanged',async()=>{
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),ARCHIVE_KEY),archiveBefore);
  });

  await check('9. demo B4.3: „Usuń z konta” z etykietą zależną od karty działa z osadzonym kodem, bez błędów', async () => {
    const demo = await browser.newPage();
    const errs = []; demo.on('pageerror', (e) => errs.push(e.message));
    await demo.goto('file://' + path.join(ROOT, 'library-b4.3', 'library-panel-demo.html'));
    await demo.waitForSelector('.lp__action[aria-label="Usuń z konta: Trasa testowa B"]');
    await demo.locator('.lp__action[aria-label="Usuń z konta: Trasa testowa B"]').click();
    assert.equal(await demo.locator('.lp__action[aria-disabled="true"]').textContent(), 'Usuwanie…');
    await demo.waitForFunction(() => ![...document.querySelectorAll('.lp__name')].some((n) => n.textContent === 'Trasa testowa B'));
    assert.match(await demo.locator('.lp__notice--action').textContent(), /usunięta z listy/);
    assert.deepEqual(errs, []);
    await demo.close();
  });

  await check('10. bez błędów JavaScript i bez połączeń z prawdziwym Supabase', async () => {
    assert.deepEqual(errors, [], 'błędy strony: ' + errors.join('; '));
    assert.ok(!foreign.some((u) => /supabase\.co/.test(u)));
  });

  await context.close();
  await browser.close();
  console.log('Chromium (UI24-2): ' + passed + '/' + TOTAL + ' PASS');
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
