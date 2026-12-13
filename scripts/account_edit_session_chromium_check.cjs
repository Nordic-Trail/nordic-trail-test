'use strict';
// Etap 4e: zapis edytowanej trasy z konta (UPDATE z revision, „Zapisz jako kopię”) a zmiana sesji,
// w PRAWDZIWYM index.html + planner.html (Chromium). Uruchomienie z katalogu repozytorium:
//   node scripts/account_edit_session_chromium_check.cjs
// Wymaga playwright i lokalnej kopii Leaflet 1.9.4 (LEAFLET_DIR). Środowisko: scripts/nt_app_harness.cjs.
// UPDATE i INSERT działają wyłącznie w makiecie (S.allowUpdate, S.allowInsert).
// Rozróżniamy zmianę sesji PRZED wysłaniem operacji (wstrzymane getUser) i PO jej wysłaniu (wstrzymana odpowiedź).
const assert = require('node:assert/strict');
const { chromium, createHarness, A, B } = require('./nt_app_harness.cjs');

let passed = 0;
const TOTAL = 8;
async function check(name, fn) {
  await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 60000))]);
  passed++; console.log('PASS: ' + name);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);
  const { newApp, signIn, switchDirect, openPanel, plannerFrame, plannerState, errors, foreign } = h;
  const { context, page } = await newApp();
  await signIn(page, A);
  await page.evaluate((a) => {
    window.__ntFake.routes[a] = ['acc-1', 'acc-2', 'acc-3', 'acc-4', 'acc-5', 'acc-6'].map((id, i) => window.mkRoute(id, 'Konto ' + (i + 1), 59.2 + i * 0.03));
    window.__ntFake.allowUpdate = true; window.__ntFake.allowInsert = true;
  }, A.id);

  const frame = () => plannerFrame(page);
  const fake = (fn, arg) => page.evaluate(fn, arg);
  const row = (owner, id) => page.evaluate(({ o, i }) => (window.__ntFake.routes[o] || []).find((x) => x.id === i) || null, { o: owner, i: id });
  async function waitState(pred, label, timeout = 15000) {
    let st = null; const end = Date.now() + timeout;
    while (Date.now() < end) { st = await plannerState(page); if (st && pred(st)) return st; await sleep(80); }
    throw new Error((label || 'stan planera') + ': ' + JSON.stringify(st));
  }
  // Otwarcie trasy z konta z panelu i „Edytuj”.
  async function openEdit(name, id) {
    const f0 = frame();
    if (f0) await f0.evaluate(() => { window.confirm = () => true; }).catch(() => {});
    await page.evaluate(() => { if (!document.getElementById('nt-integrated-route-overlay').hidden) document.getElementById('nt-close-planner-btn').click(); });
    await sleep(200);
    const f1 = frame();
    if (f1 && await f1.evaluate(() => document.getElementById('unsaved-exit-dialog').open).catch(() => false)) await f1.evaluate(() => document.getElementById('unsaved-exit-discard').click());
    await page.waitForFunction(() => document.getElementById('nt-integrated-route-overlay').hidden);
    await openPanel(page);
    await page.waitForSelector('#nt-library-layer .lp__more[aria-label="Otwórz ' + name + '"]');
    await page.locator('#nt-library-layer .lp__more[aria-label="Otwórz ' + name + '"]').click();
    await waitState((s) => s.routeId === id && s.preview === true, 'otwarcie ' + id);
    await frame().evaluate(() => { window.confirm = () => true; document.getElementById('save-toast').hidden = true; });
    await frame().locator('#toggle-trip-editor').click();
    await waitState((s) => s.preview === false && s.editing === true, 'Edytuj ' + id);
  }
  const submit = (name) => frame().evaluate((n) => { document.getElementById('save-route-name').value = n; document.getElementById('save-route-form').requestSubmit(); }, name);
  const toast = async () => ((await plannerState(page)) || {}).toast || '';
  // Stan interfejsu planera, który spóźniona odpowiedź nie może zmienić.
  const ui = async () => {
    const st = await plannerState(page);
    const f = await frame().evaluate(() => {
      const q = (id) => document.getElementById(id), err = q('save-route-error');
      // (Zwolnienie blokady przycisku zapisu po zakończeniu starej operacji jest celowe i nie jest porównywane:
      //  bez niego kolejny zapis byłby niemożliwy. Kontrola 7 sprawdza, że przycisk jest znowu aktywny.)
      return { errHidden: err.hidden, errText: err.textContent, saveOpen: q('save-dialog').open, conflictOpen: q('account-conflict-dialog').open };
    });
    return Object.assign({ toast: st.toast, routeId: st.routeId, source: st.source, editing: st.editing, preview: st.preview, name: st.name, dirty: st.dirty }, f);
  };
  const counts = () => page.evaluate(() => ({ updates: window.__ntFake.updates.length, inserts: window.__ntFake.inserts.length }));

  await check('1. regresja: zapis edytowanej trasy z konta – UPDATE z revision z chwili otwarcia, komunikat o sukcesie', async () => {
    await openEdit('Konto 1', 'acc-1');
    const rev = await page.evaluate((a) => window.__ntFake.rev(a, 'acc-1'), A.id);
    await submit('Konto 1 zapisane');
    await page.waitForFunction((a) => window.__ntFake.routes[a].find((i) => i.id === 'acc-1').name === 'Konto 1 zapisane', A.id);
    const upd = await page.evaluate(() => window.__ntFake.updates.at(-1));
    assert.equal(upd.revision, rev); assert.equal(upd.owner, A.id);
    await sleep(200);
    assert.match(await toast(), /Zapisano trasę na koncie: Konto 1 zapisane/);
  });

  await check('2. regresja: konflikt revision otwiera okno konfliktu i nie nadpisuje; „Zapisz jako kopię” zapisuje jedną kopię', async () => {
    await openEdit('Konto 2', 'acc-2');
    await fake((a) => window.__ntFake.bump(a, 'acc-2'), A.id);
    const before = JSON.stringify(await row(A.id, 'acc-2'));
    await submit('Konto 2 moje');
    await frame().waitForFunction(() => document.getElementById('account-conflict-dialog').open);
    assert.equal(JSON.stringify(await row(A.id, 'acc-2')), before, 'bez nadpisania');
    const n = (await counts()).inserts;
    await frame().evaluate(() => document.getElementById('account-conflict-copy').click());
    await page.waitForFunction((x) => window.__ntFake.inserts.length === x + 1, n);
    await waitState((s) => s.routeId && s.routeId.startsWith('t-'), 'kopia otwarta');
    assert.match(await toast(), /Zapisano trasę na koncie: Konto 2 moje \(kopia\)/);
  });

  await check('3. PRZED wysłaniem UPDATE: A → B → A przy wstrzymanym getUser() – UPDATE nie zostaje wysłany, brak sukcesu', async () => {
    await openEdit('Konto 3', 'acc-3');
    const before = JSON.stringify(await row(A.id, 'acc-3')), c = await counts();
    await fake(() => { window.__ntFake.holdUser = true; });
    await submit('Konto 3 zmienione');
    await page.waitForFunction(() => window.__ntFake.userHolds.length === 1);
    await switchDirect(page, B); await switchDirect(page, A);
    await sleep(300);
    const uiNew = await ui();
    await fake(() => window.__ntFake.releaseUser());
    await sleep(800);
    assert.deepEqual(await counts(), c, 'bez UPDATE i INSERT');
    assert.deepEqual(await ui(), uiNew, 'interfejs nowej sesji bez zmian');
    assert.equal(JSON.stringify(await row(A.id, 'acc-3')), before, 'trasa na koncie bez zmian');
    assert.doesNotMatch(await toast(), /Zapisano trasę na koncie/);
  });

  await check('4. PRZED wysłaniem kopii: konflikt, „Zapisz jako kopię”, A → B → A przy getUser() – INSERT nie zostaje wysłany', async () => {
    await openEdit('Konto 4', 'acc-4');
    await fake((a) => window.__ntFake.bump(a, 'acc-4'), A.id);
    await submit('Konto 4 moje');
    await frame().waitForFunction(() => document.getElementById('account-conflict-dialog').open);
    const c = await counts();
    await fake(() => { window.__ntFake.holdUser = true; });
    await frame().evaluate(() => document.getElementById('account-conflict-copy').click());
    await page.waitForFunction(() => window.__ntFake.userHolds.length === 1);
    await switchDirect(page, B); await switchDirect(page, A);
    await fake(() => window.__ntFake.releaseUser());
    await sleep(800);
    assert.equal((await counts()).inserts, c.inserts, 'bez INSERT');
    assert.ok(!(await page.evaluate((a) => window.__ntFake.routes[a].some((i) => i.name === 'Konto 4 moje (kopia)'), A.id)));
    assert.doesNotMatch(await toast(), /Zapisano trasę na koncie/);
  });

  await check('5. PO wysłaniu UPDATE: zmiana konta A → B przed odpowiedzią – zapis na koncie A, ale stan i komunikat w sesji B bez zmian', async () => {
    await openEdit('Konto 5', 'acc-5');
    await fake(() => { window.__ntFake.holdUpdate = true; });
    const c = await counts();
    await submit('Konto 5 zmienione');
    await page.waitForFunction((x) => window.__ntFake.updates.length === x + 1 && window.__ntFake.updateHolds.length === 1, c.updates);
    await switchDirect(page, B);
    await sleep(300);
    const uiB = await ui();
    await fake(() => { window.__ntFake.holdUpdate = false; window.__ntFake.releaseUpdate(); });
    await sleep(800);
    assert.deepEqual(await ui(), uiB, 'spóźniona odpowiedź nie zmienia interfejsu w sesji B');
    assert.equal((await row(A.id, 'acc-5')).name, 'Konto 5 zmienione', 'operacja wysłana przed zmianą dotyczy konta A');
    assert.deepEqual(await page.evaluate((b) => window.__ntFake.routes[b] || [], B.id), [], 'nic na koncie B');
    const st = await plannerState(page);
    assert.doesNotMatch(st.toast, /Zapisano trasę na koncie/, 'brak komunikatu o sukcesie w nowej sesji');
    await switchDirect(page, A);
  });

  await check('6. PO wysłaniu kopii: A → B → A przed odpowiedzią na INSERT – spóźniona odpowiedź nie zmienia stanu ani nie pokazuje sukcesu', async () => {
    await openEdit('Konto 6', 'acc-6');
    await fake((a) => window.__ntFake.bump(a, 'acc-6'), A.id);
    await submit('Konto 6 moje');
    await frame().waitForFunction(() => document.getElementById('account-conflict-dialog').open);
    const c = await counts();
    await fake(() => { window.__ntFake.holdInsert = true; });
    await frame().evaluate(() => document.getElementById('account-conflict-copy').click());
    await page.waitForFunction((x) => window.__ntFake.inserts.length === x + 1, c.inserts);
    await switchDirect(page, B); await switchDirect(page, A);
    await sleep(300);
    const stAfter = await plannerState(page), uiAfter = await ui();
    await fake(() => { window.__ntFake.holdInsert = false; window.__ntFake.releaseInsert(); });
    await sleep(800);
    assert.deepEqual(await ui(), uiAfter, 'spóźniona odpowiedź nie zmienia interfejsu w nowej sesji');
    const st = await plannerState(page);
    assert.doesNotMatch(st.toast, /Zapisano trasę na koncie/, 'brak komunikatu o sukcesie');
    assert.equal(st.routeId, stAfter.routeId, 'kopia nie została wczytana do planera'); assert.equal(st.editing, stAfter.editing);
    assert.ok(!(st.routeId || '').startsWith('t-'));
  });

  await check('7. po spóźnionych odpowiedziach planer działa dalej: blokada zapisu zwolniona, kolejny zapis z revision się udaje', async () => {
    assert.equal(await frame().evaluate(() => document.getElementById('save-route-form').querySelector('[type=submit]').disabled), false);
    await openEdit('Konto 1 zapisane', 'acc-1');
    const rev = await page.evaluate((a) => window.__ntFake.rev(a, 'acc-1'), A.id);
    await submit('Konto 1 ponownie');
    await page.waitForFunction((a) => window.__ntFake.routes[a].find((i) => i.id === 'acc-1').name === 'Konto 1 ponownie', A.id);
    assert.equal((await page.evaluate(() => window.__ntFake.updates.at(-1))).revision, rev);
  });

  await check('8. bez błędów JavaScript i bez połączeń z prawdziwym Supabase', async () => {
    assert.deepEqual(errors, [], 'błędy strony: ' + errors.join('; '));
    assert.ok(!foreign.some((u) => /supabase\.co/.test(u)));
  });

  await context.close();
  await browser.close();
  console.log('Chromium (etap 4e): ' + passed + '/' + TOTAL + ' PASS');
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
