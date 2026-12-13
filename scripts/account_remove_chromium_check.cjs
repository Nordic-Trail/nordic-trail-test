'use strict';
// Etap 5: „Usuń z konta” w PRAWDZIWYM index.html + planner.html + panelu B4.3 (Chromium).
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
  const removeBtn = (page, name) => page.locator(L + '.lp__action[aria-label="Usuń z konta: ' + name + '"]');
  const notice = (page) => page.evaluate(() => { const n = document.querySelector('#nt-library-layer .lp__notice--action'); return n ? { text: n.textContent, role: n.getAttribute('role') } : null; });
  const sectionNames = (page, id) => page.evaluate((sec) => [...document.querySelectorAll('#nt-library-layer [aria-labelledby="lp-section-' + sec + '"] .lp__name')].map((n) => n.textContent), id);
  const accountIds = (page, owner) => page.evaluate((o) => (window.__ntFake.routes[o] || []).map((i) => i.id), owner);
  const deletes = (page) => page.evaluate(() => window.__ntFake.deletes.length);
  const waitNotice = (page, text) => page.waitForFunction((t) => { const n = document.querySelector('#nt-library-layer .lp__notice--action'); return !!n && n.textContent === t; }, text, { timeout: 10000 })
    .catch(async () => { throw new Error('komunikat: ' + JSON.stringify(await notice(page))); });
  // Odpowiedź na pytanie ustawia test; efekt uboczny to nazwana funkcja (CSP aplikacji blokuje eval – i dobrze).
  const setConfirm = (page, answer, effect) => page.evaluate(({ answer, effect, a }) => {
    const effects = {
      bumpTyresta() { window.__ntFake.routes[a].find((i) => i.id === 'acc-2').name = 'Tyresta (inne urządzenie)'; window.__ntFake.bump(a, 'acc-2'); },
      dropAbisko() { window.__ntFake.routes[a] = window.__ntFake.routes[a].filter((i) => i.id !== 'acc-6'); },
      holdUser() { window.__ntFake.holdUser = true; }
    };
    window.__asked = window.__asked || [];
    window.confirm = (m) => { window.__asked.push(m); if (effect) effects[effect](); return answer; };
  }, { answer, effect: effect || null, a: A.id });
  const lastAsked = (page) => page.evaluate(() => (window.__asked || []).at(-1));
  async function reopen(page) {
    await page.evaluate(() => { if (!document.getElementById('nt-library-layer').hidden) document.querySelector('#nt-library-layer .lp__close').click(); });
    await openPanel(page);
    await page.waitForSelector(L + '[aria-labelledby="lp-section-account"] .lp__card');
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

  await check('1. „Usuń z konta” tylko na kartach „Na koncie”; karty lokalne bez zmian (Zapisz na koncie / Zapisana na koncie)', async () => {
    const acc = await sectionNames(page, 'account');
    assert.equal(await page.locator(L + '[aria-labelledby="lp-section-account"] .lp__action').count(), acc.length);
    assert.equal(await page.locator(L + '[aria-labelledby="lp-section-device"] .lp__action[aria-label^="Usuń z konta"]').count(), 0);
    const dev = await page.evaluate(() => [...document.querySelectorAll('#nt-library-layer [aria-labelledby="lp-section-device"] .lp__card')].map((c) => (c.querySelector('.lp__action') || c.querySelector('.lp__done')).textContent));
    assert.deepEqual(dev, ['Zapisana na koncie', 'Zapisz na koncie', 'Zapisana na koncie']);
  });

  await check('2. usunięcie trasy z identyczną kopią lokalną: pytanie, DELETE z revision, komunikat, karta lokalna wraca do „Zapisz na koncie”, localStorage bez zmian', async () => {
    await setConfirm(page, true);
    const rev = await page.evaluate((a) => window.__ntFake.rev(a, 'acc-1'), A.id);
    await removeBtn(page, 'Kungsleden').click();
    await waitNotice(page, 'Usunięto trasę z konta.');
    assert.match(await lastAsked(page), /^Usunąć trasę „Kungsleden” z konta\?\n\nIdentyczna trasa jest zapisana w tej przeglądarce i pozostanie bez zmian\.$/);
    const d = await page.evaluate(() => window.__ntFake.deletes.at(-1));
    assert.equal(d.owner, A.id); assert.equal(d.id, 'acc-1'); assert.equal(d.revision, rev);
    assert.ok(!(await accountIds(page, A.id)).includes('acc-1'));
    await page.waitForFunction(() => ![...document.querySelectorAll('#nt-library-layer [aria-labelledby="lp-section-account"] .lp__name')].some((n) => n.textContent === 'Kungsleden'));
    await page.waitForSelector(L + '.lp__action[aria-label="Zapisz na koncie: Kungsleden"]');
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), ARCHIVE_KEY), archiveBefore, 'archiwum (z activeId) bajt w bajt bez zmian');
    assert.deepEqual(await page.evaluate(() => window.storageCalls.filter((c) => c.startsWith('set:') || c.startsWith('remove:') || c === 'clear')), []);
    const focus = await page.evaluate(() => { const a = document.activeElement; return { inPanel: document.getElementById('nt-library-layer').contains(a), body: a === document.body }; });
    assert.equal(focus.inPanel, true); assert.equal(focus.body, false);
  });

  await check('3. „Anuluj”: nic się nie zmienia; bez kopii lokalnej pytanie ostrzega o nieodwracalnym usunięciu', async () => {
    await setConfirm(page, false);
    const n = await deletes(page);
    await removeBtn(page, 'Tyresta').click();
    await waitNotice(page, 'Niczego nie usunięto.');
    assert.match(await lastAsked(page), /Nie potwierdzono kopii tej trasy w tej przeglądarce\. Usunięcia nie można cofnąć\.$/);
    assert.equal(await deletes(page), n);
    assert.ok((await sectionNames(page, 'account')).includes('Tyresta'));
  });

  await check('4. pytanie rozróżnia inną wersję lokalną (ostrzeżenie) i kopię K2 (potwierdzona kopia „Öland”)', async () => {
    await setConfirm(page, false);
    await removeBtn(page, 'Gotland').click();
    await waitNotice(page, 'Niczego nie usunięto.');
    assert.match(await lastAsked(page), /W tej przeglądarce jest tylko inna wersja tej trasy\. Wersji z konta nie będzie można odzyskać\.$/);
    await removeBtn(page, 'Öland (kopia)').click();
    await page.waitForFunction(() => window.__asked.length >= 4);
    assert.match(await lastAsked(page), /Ta wersja jest zapisana w tej przeglądarce jako „Öland” i pozostanie bez zmian\.$/);
  });

  await check('5. konflikt: trasa zmieniona lub usunięta na innym urządzeniu po odczycie – nic nie usunięte, komunikat, lista odświeżona', async () => {
    await setConfirm(page, true, 'bumpTyresta');
    await removeBtn(page, 'Tyresta').click();
    await waitNotice(page, 'Trasa na koncie zmieniła się albo została już usunięta (np. na innym urządzeniu). Ta operacja niczego nie usunęła.');
    assert.equal((await notice(page)).role, 'alert');
    assert.ok((await accountIds(page, A.id)).includes('acc-2'));
    await page.waitForFunction(() => [...document.querySelectorAll('#nt-library-layer .lp__name')].some((n) => n.textContent === 'Tyresta (inne urządzenie)'));
    // Usunięta w innym miejscu w trakcie pytania.
    await setConfirm(page, true, 'dropAbisko');
    await removeBtn(page, 'Abisko').click();
    await waitNotice(page, 'Trasa na koncie zmieniła się albo została już usunięta (np. na innym urządzeniu). Ta operacja niczego nie usunęła.');
    await page.waitForFunction(() => ![...document.querySelectorAll('#nt-library-layer .lp__name')].some((n) => n.textContent === 'Abisko'));
  });

  await check('6. zmiana sesji PRZED DELETE: A → B → A przy getUser() tuż przed usunięciem – DELETE nie zostaje wysłany, brak komunikatu', async () => {
    // Pytanie włącza wstrzymanie następnego getUser(), czyli weryfikacji konta przed DELETE.
    await setConfirm(page, true, 'holdUser');
    const n = await deletes(page);
    await removeBtn(page, 'Kebnekaise').click();
    await page.waitForFunction(() => window.__ntFake.userHolds.length === 1);
    await switchDirect(page, B); await switchDirect(page, A);
    await page.evaluate(() => window.__ntFake.releaseUser());
    await sleep(700);
    assert.equal(await deletes(page), n, 'bez DELETE');
    assert.ok((await accountIds(page, A.id)).includes('acc-7'));
    assert.equal(await notice(page), null);
  });

  await check('7. zmiana sesji PO wysłaniu DELETE (A → B): usunięte na koncie A, interfejs sesji B bez zmian i bez komunikatu', async () => {
    await reopen(page);
    await setConfirm(page, true);
    await page.evaluate(() => { window.__ntFake.holdDelete = true; });
    const n = await deletes(page);
    await removeBtn(page, 'Kebnekaise').click();
    await page.waitForFunction((x) => window.__ntFake.deletes.length === x + 1 && window.__ntFake.deleteHolds.length === 1, n);
    await switchDirect(page, B);
    await sleep(400);
    const snap = () => page.evaluate(() => ({ layer: document.getElementById('nt-library-layer').innerHTML }));
    const before = await snap();
    await page.evaluate(() => { window.__ntFake.holdDelete = false; window.__ntFake.releaseDelete(); });
    await sleep(700);
    assert.deepEqual(await snap(), before, 'spóźniona odpowiedź nie zmienia panelu w sesji B');
    assert.equal(await notice(page), null);
    assert.ok(!(await accountIds(page, A.id)).includes('acc-7'), 'usunięcie dotyczy konta z chwili kliknięcia');
    assert.deepEqual(await accountIds(page, B.id), []);
    await switchDirect(page, A);
  });

  await check('8. trasa usunięta z konta, gdy jest otwarta w planerze do edycji (planer bez zmian): zapis kończy się oknem konfliktu, trasa nie wraca po cichu', async () => {
    await reopen(page);
    await page.locator(L + '.lp__more[aria-label="Otwórz Sarek"]').click();
    let st = null; const end = Date.now() + 15000;
    while (Date.now() < end) { st = await plannerState(page); if (st && st.routeId === 'acc-5' && st.preview) break; await sleep(100); }
    const f = plannerFrame(page);
    await f.locator('#toggle-trip-editor').click();
    await page.waitForFunction(() => { try { return document.getElementById('nt-integrated-route-iframe').contentWindow.NTPlannerRouteState().editing === true; } catch (_) { return false; } });
    // Usunięcie warunkowe z revision (jak w module etapu 5), wykonane w trakcie edycji – np. z innego urządzenia.
    await page.evaluate((a) => { const S = window.__ntFake; S.routes[a] = S.routes[a].filter((i) => i.id !== 'acc-5'); }, A.id);
    const ins = await page.evaluate(() => window.__ntFake.inserts.length);
    await f.evaluate(() => { document.getElementById('save-route-name').value = 'Sarek po zmianach'; document.getElementById('save-route-form').requestSubmit(); });
    await f.waitForFunction(() => document.getElementById('account-conflict-dialog').open);
    assert.ok(!(await accountIds(page, A.id)).includes('acc-5'), 'trasa nie została odtworzona');
    assert.equal(await page.evaluate(() => window.__ntFake.inserts.length), ins, 'bez INSERT bez wyboru „Zapisz jako kopię”');
    await f.evaluate(() => document.getElementById('account-conflict-cancel').click());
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
  console.log('Chromium (etap 5): ' + passed + '/' + TOTAL + ' PASS');
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
