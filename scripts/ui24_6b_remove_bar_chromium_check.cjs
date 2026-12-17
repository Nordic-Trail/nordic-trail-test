'use strict';
// UI24-6B / 6B.1: stały pasek „Usuń z mapy” / „Usuń z konta” i „Zamknij edycję” wracające do podglądu.
// PRAWDZIWY index.html + planner.html (Chromium), Supabase zastąpiony makietą (scripts/nt_app_harness.cjs).
// Uruchomienie z katalogu repozytorium:  node scripts/ui24_6b_remove_bar_chromium_check.cjs
// Wymaga playwright i Leaflet (LEAFLET_DIR). Opcjonalnie CHROME_PATH oraz SHOTS_DIR (zrzuty do audytu).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');

const ARCHIVE_KEY = 'nt-account-edit-preview-20261204:nt-integrated-preview-named-trips-20261123-v1';
const SHOTS = process.env.SHOTS_DIR || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, total = 0;
async function check(name, fn) {
  total++;
  await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 120000))]);
  passed++; console.log('PASS: ' + name);
}

// Pomiar paska w ramce planera: widoczność, układ obok siebie, brak ucięcia, brak kolizji z treścią i strzałkami.
const MEASURE = () => {
  const q = (id) => document.getElementById(id);
  const shown = (e) => { for (let p = e; p && p !== document.documentElement; p = p.parentElement) { const s = getComputedStyle(p); if (s.display === 'none' || s.visibility === 'hidden') return false; } const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const rect = (e) => e.getBoundingClientRect().toJSON();
  const clipped = (b) => {
    const cs = getComputedStyle(b), br = b.getBoundingClientRect();
    const L = br.left + parseFloat(cs.borderLeftWidth), R = br.right - parseFloat(cs.borderRightWidth);
    const T = br.top + parseFloat(cs.borderTopWidth), B = br.bottom - parseFloat(cs.borderBottomWidth);
    const parts = [...b.querySelectorAll('svg')].map((s) => s.getBoundingClientRect());
    const tw = document.createTreeWalker(b, NodeFilter.SHOW_TEXT); let n;
    while ((n = tw.nextNode())) { if (!n.textContent.trim()) continue; const rg = document.createRange(); rg.selectNodeContents(n); for (const r of rg.getClientRects()) if (r.width > 0.5) parts.push(r); }
    return parts.some((r) => r.left < L - 0.5 || r.right > R + 0.5 || r.top < T - 0.5 || r.bottom > B + 0.5) || b.scrollWidth > b.clientWidth + 1;
  };
  const bar = q('nt-route-remove-bar'), map = q('quick-delete-route'), acc = q('quick-remove-account'), sheet = q('planner-sheet'), scroll = q('nt-sheet-scroll');
  const cues = [...document.querySelectorAll('.nt-scroll-edge')].filter((c) => !c.hidden && shown(c)).map(rect);
  const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const barR = shown(bar) ? rect(bar) : null;
  return {
    bar: barR, inChrome: !!bar.closest('.sheet-chrome'), inScroll: !!bar.closest('#nt-sheet-scroll'),
    map: shown(map) ? { r: rect(map), clipped: clipped(map), fs: getComputedStyle(map).fontSize, bg: getComputedStyle(map).backgroundColor, text: map.innerText.trim() } : null,
    acc: shown(acc) ? { r: rect(acc), clipped: clipped(acc), fs: getComputedStyle(acc).fontSize, bg: getComputedStyle(acc).backgroundColor, text: acc.innerText.trim() } : null,
    sheet: rect(sheet), scroll: shown(scroll) ? rect(scroll) : null, vw: innerWidth, vh: innerHeight,
    hOverflow: document.documentElement.scrollWidth > innerWidth + 1 || sheet.scrollWidth > sheet.clientWidth + 1 || (bar.scrollWidth > bar.clientWidth + 1),
    cueOverBar: !!barR && cues.some((c) => hit(c, barR)),
    scrollMax: scroll.scrollHeight - scroll.clientHeight, scrollTop: scroll.scrollTop,
    heading: q('sheet-mode-title').textContent, editLabel: q('toggle-trip-editor').innerText.trim(),
    editOpen: !q('trip-edit-section').hidden, sheetState: sheet.dataset.sheet
  };
};

function assertBar(m, where, both = true) {
  assert.ok(m.bar, where + ': pasek widoczny');
  assert.equal(m.inChrome, false, where + ': pasek poza przewijaną treścią');
  assert.equal(m.inScroll, false, where + ': pasek poza obszarem przewijania');
  assert.ok(m.bar.top >= -0.5 && m.bar.bottom <= m.vh + 0.5 && m.bar.left >= -0.5 && m.bar.right <= m.vw + 0.5, where + ': pasek w oknie');
  assert.ok(m.bar.left >= m.sheet.left - 0.5 && m.bar.right <= m.sheet.right + 0.5 && m.bar.bottom <= m.sheet.bottom + 0.5, where + ': pasek w panelu');
  if (m.scroll) assert.ok(m.bar.top >= m.scroll.bottom - 0.5, where + ': pasek nie zasłania treści (' + m.bar.top + ' < ' + m.scroll.bottom + ')');
  assert.equal(m.cueOverBar, false, where + ': kolizja ze strzałką przewijania');
  assert.equal(m.hOverflow, false, where + ': poziome przewijanie');
  assert.ok(m.map, where + ': „Usuń z mapy” widoczny');
  assert.equal(m.map.text, 'Usuń z mapy');
  assert.equal(m.map.clipped, false, where + ': ucięty „Usuń z mapy”');
  assert.equal(m.map.fs, '12.5px', where + ': czcionka');
  assert.ok(m.map.r.height >= 44, where + ': wysokość ≥ 44 px');
  if (both) {
    assert.ok(m.acc, where + ': „Usuń z konta” widoczny');
    assert.equal(m.acc.text, 'Usuń z konta');
    assert.equal(m.acc.clipped, false, where + ': ucięty „Usuń z konta”');
    assert.equal(m.acc.fs, '12.5px');
    assert.ok(m.acc.r.height >= 44);
    assert.equal(m.acc.bg, 'rgb(113, 62, 64)', where + ': czerwony „Usuń z konta”');
    assert.notEqual(m.map.bg, 'rgb(113, 62, 64)', where + ': „Usuń z mapy” nie jest czerwony');
    assert.ok(Math.abs(m.map.r.top - m.acc.r.top) < 0.5 && m.map.r.right <= m.acc.r.left + 0.5, where + ': przyciski obok siebie, bez nakładania');
    assert.ok(Math.abs(m.map.r.width - m.acc.r.width) < 1, where + ': równe szerokości');
  } else {
    assert.equal(m.acc, null, where + ': brak „Usuń z konta” dla trasy spoza konta');
  }
}

const VIEWS = [
  { name: 'telefon 360', key: 'p360', w: 360, h: 740, mobile: true },
  { name: 'telefon 390', key: 'p390', w: 390, h: 844, mobile: true },
  { name: 'Mac 1440', key: 'd1440', w: 1440, h: 900 },
  { name: 'telefon 360 przy 110%', key: 'p360z', w: 327, h: 673, mobile: true },
  { name: 'telefon 390 przy 110%', key: 'p390z', w: 355, h: 767, mobile: true },
  { name: 'Mac 1440 przy 110%', key: 'd1440z', w: 1309, h: 818 }
];

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);

  async function setup(view) {
    const { context, page } = await h.newApp({ viewport: { width: view.w, height: view.h }, isMobile: !!view.mobile, hasTouch: !!view.mobile });
    await h.signIn(page, A);
    await page.evaluate(({ a, key }) => {
      const routes = [window.mkRoute('acc-1', 'Konto Gnesta', 59.2), window.mkRoute('acc-2', 'Tyresta', 59.23)];
      window.__ntFake.routes[a] = routes;
      const archive = JSON.parse(localStorage.getItem(key));
      archive.items.push(JSON.parse(JSON.stringify(routes[0])));
      localStorage.setItem(key, JSON.stringify(archive));
      window.__ntFake.allowDelete = true; window.__ntFake.allowUpdate = true; window.__ntFake.allowInsert = true;
    }, { a: A.id, key: ARCHIVE_KEY });
    const f = () => h.plannerFrame(page);
    const until = async (pred, label) => { const end = Date.now() + 20000; let st; while (Date.now() < end) { st = await h.plannerState(page); if (st && pred(st)) return st; await sleep(100); } throw new Error(label + ': ' + JSON.stringify(st)); };
    const open = async (label) => {
      await h.openPanel(page);
      const sel = '#nt-library-layer .lp__more[aria-label="Otwórz ' + label + '"]';
      await page.waitForSelector(sel);
      await page.locator(sel).first().click();
    };
    const measure = async () => { await sleep(450); return f().evaluate(MEASURE); };
    const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, view.key + '-' + name + '.png') }); };
    const prep = () => f().evaluate(() => { window.confirm = () => true; const t = document.getElementById('save-toast'); if (t) t.hidden = true; });
    const expand = () => f().evaluate(() => { if (innerWidth <= 800 && document.getElementById('planner-sheet').dataset.sheet !== 'expanded') document.getElementById('sheet-handle').click(); });
    const toggleEdit = () => f().evaluate(() => document.getElementById('toggle-trip-editor').click());
    const makeDirty = () => f().evaluate(() => document.getElementById('clear-routes').click());
    const deletes = () => page.evaluate(() => window.__ntFake.deletes.length);
    const updates = () => page.evaluate(() => window.__ntFake.updates.length);
    const accountIds = () => page.evaluate((a) => window.__ntFake.routes[a].map((r) => r.id), A.id);
    const archive = () => page.evaluate((k) => localStorage.getItem(k), ARCHIVE_KEY);
    const fp = () => f().evaluate(() => JSON.stringify(window.NTPlannerSearchBridge.getWaypoints()) + document.getElementById('route-audit-summary')?.textContent);
    return { context, page, f, until, open, measure, shot, prep, expand, toggleEdit, makeDirty, deletes, updates, accountIds, archive, fp };
  }

  // A. Układ: podgląd, edycja (przewinięta do końca), po „Zamknij edycję”, panel zamknięty — na wszystkich szerokościach.
  for (const view of VIEWS) {
    await check(view.name + ': pasek w podglądzie, w edycji (przewinięcie) i po zamknięciu edycji', async () => {
      const t = await setup(view);
      await t.open('Konto Gnesta');
      await t.until((s) => s.routeId === 'acc-1' && s.preview === true, 'podgląd');
      await t.prep();
      if (view.mobile) await t.f().evaluate(() => { const s = document.getElementById('planner-sheet'); if (s.dataset.sheet === 'closed') document.getElementById('sheet-handle').click(); });
      let m = await t.measure();
      assertBar(m, view.name + ' / podgląd');
      assert.equal(m.heading, 'Podgląd trasy');
      await t.shot('1-podglad');

      await t.toggleEdit();
      await t.until((s) => s.preview === false && s.editing === true, 'edycja');
      await t.expand();
      m = await t.measure();
      assertBar(m, view.name + ' / edycja');
      await t.f().evaluate(() => { const s = document.getElementById('nt-sheet-scroll'); s.scrollTop = s.scrollHeight; });
      m = await t.measure();
      assertBar(m, view.name + ' / edycja przewinięta');
      if (m.scrollMax > 4) assert.ok(m.scrollTop > 0, 'treść faktycznie przewinięta');
      await t.shot('2-edycja-przewinieta');

      await t.f().evaluate(() => { const s = document.getElementById('nt-sheet-scroll'); s.scrollTop = 0; });
      await t.toggleEdit(); // bez zmian: od razu podgląd
      const st = await t.until((s) => s.preview === true && s.editing === false, 'podgląd po zamknięciu edycji');
      assert.equal(st.editLabel, 'Edytuj');
      assert.equal(await t.f().evaluate(() => document.getElementById('edit-close-dialog').open), false, 'bez okna, gdy brak zmian');
      m = await t.measure();
      assertBar(m, view.name + ' / po zamknięciu edycji');
      assert.equal(m.heading, 'Podgląd trasy');
      await t.shot('3-po-zamknieciu-edycji');

      if (view.mobile) {
        await t.f().evaluate(() => document.getElementById('sheet-close-all').click());
        await sleep(400);
        m = await t.f().evaluate(MEASURE);
        assert.equal(m.bar, null, view.name + ': pasek znika przy zamkniętym panelu');
        await t.shot('4-panel-zamkniety');
      }
      await t.context.close();
    });
  }

  // B. Przepływy (telefon 390 i Mac 1440 przy 110%).
  for (const view of [VIEWS[1], VIEWS[5]]) {
    await check(view.name + ': Zamknij edycję z niezapisanymi zmianami, anulowanie usuwania zachowuje zmiany, Odrzuć, Zapisz i zamknij', async () => {
      const t = await setup(view);
      await t.open('Konto Gnesta');
      await t.until((s) => s.routeId === 'acc-1' && s.preview === true, 'podgląd');
      await t.prep();
      await t.toggleEdit();
      await t.until((s) => s.editing === true && s.preview === false, 'edycja');
      await t.makeDirty();
      await t.until((s) => s.dirty === true, 'zmiany');
      const dirtyFp = await t.fp();
      const archiveBefore = await t.archive();

      // Zamknij edycję → okno, Kontynuuj → nadal edycja ze zmianami
      await t.toggleEdit();
      await t.f().waitForSelector('#edit-close-dialog[open]');
      assert.equal(await t.f().locator('#edit-close-save').innerText(), 'Zapisz i zamknij');
      await t.shot('5-okno-niezapisane-zmiany');
      await t.f().locator('#edit-close-continue').click();
      let s = await t.until((x) => x.editing === true && x.dirty === true, 'kontynuuj');
      assert.equal(s.preview, false);

      // Usuń z konta w edycji: ostrzeżenie o niezapisanych zmianach, anulowanie niczego nie zmienia
      await t.expand();
      await t.f().locator('#quick-remove-account').click();
      await t.f().waitForSelector('#route-removal[open]');
      const info = await t.f().locator('#removal-info').innerText();
      assert.match(info, /„Konto Gnesta”/); assert.match(info, /wszystkich urządzeniach/); assert.match(info, /niezapisane zmiany/);
      await t.shot('6-usun-z-konta-potwierdzenie');
      await t.page.keyboard.press('Escape');
      await t.f().waitForSelector('#route-removal', { state: 'hidden' });
      s = await t.until((x) => x.dirty === true, 'po anulowaniu');
      assert.equal(s.editing, true); assert.equal(await t.fp(), dirtyFp, 'anulowanie zachowuje zmiany');
      assert.equal(await t.deletes(), 0);

      // Usuń z mapy w edycji: trasa zostaje w bibliotece, anulowanie zachowuje zmiany
      await t.f().locator('#quick-delete-route').click();
      await t.f().waitForSelector('#route-removal[open]');
      const mapInfo = await t.f().locator('#removal-info').innerText();
      assert.match(mapInfo, /pozostanie zapisana/); assert.match(mapInfo, /Niezapisane zmiany przepadną/);
      await t.f().locator('#route-removal [value="cancel"]').click();
      s = await t.until((x) => x.dirty === true, 'po anulowaniu z mapy');
      assert.equal(await t.fp(), dirtyFp);
      assert.equal(await t.archive(), archiveBefore, 'archiwum lokalne bez zmian');

      // Odrzuć zmiany → podgląd ostatniej wersji
      await t.toggleEdit();
      await t.f().waitForSelector('#edit-close-dialog[open]');
      await t.f().locator('#edit-close-discard').click();
      s = await t.until((x) => x.preview === true && x.dirty === false, 'odrzuć');
      assert.notEqual(await t.fp(), dirtyFp, 'zmiany odrzucone');
      assertBar(await t.measure(), view.name + ' / po odrzuceniu');

      // Zapisz i zamknij → zapis warunkowy na koncie i podgląd
      await t.toggleEdit();
      await t.until((x) => x.editing === true && x.preview === false, 'edycja 2');
      await t.makeDirty();
      await t.until((x) => x.dirty === true, 'zmiany 2');
      const before = await t.updates();
      await t.toggleEdit();
      await t.f().waitForSelector('#edit-close-dialog[open]');
      await t.f().locator('#edit-close-save').click();
      s = await t.until((x) => x.preview === true && x.dirty === false, 'zapisz i zamknij');
      assert.equal(await t.updates(), before + 1, 'jeden UPDATE');
      assert.equal(s.toast, 'Zapisano trasę.');
      assertBar(await t.measure(), view.name + ' / po zapisaniu');
      assert.equal(await t.archive(), archiveBefore, 'archiwum lokalne bez zmian po zapisie');
      await t.context.close();
    });
  }

  await check('telefon 390: Usuń z konta w edycji — konflikt revision nic nie usuwa, potwierdzenie usuwa, kopia lokalna zostaje', async () => {
    const t = await setup(VIEWS[1]);
    await t.open('Konto Gnesta');
    await t.until((s) => s.routeId === 'acc-1' && s.preview === true, 'podgląd');
    await t.prep();
    await t.toggleEdit();
    await t.until((s) => s.editing === true, 'edycja');
    await t.makeDirty();
    await t.until((s) => s.dirty === true, 'zmiany');
    const archiveBefore = await t.archive();
    await t.expand();
    // Konflikt: trasa zmieniona na innym urządzeniu w trakcie potwierdzania
    await t.f().locator('#quick-remove-account').click();
    await t.f().waitForSelector('#route-removal[open]');
    await t.page.evaluate((a) => window.__ntFake.bump(a, 'acc-1'), A.id);
    await t.f().locator('#removal-yes').click();
    await t.f().waitForSelector('#quick-remove-account:not([disabled])', { state: 'attached' });
    assert.ok((await t.accountIds()).includes('acc-1'), 'konflikt: trasa na koncie zostaje');
    let s = await t.until((x) => x.dirty === true && x.editing === true, 'zmiany zachowane po konflikcie');
    assert.equal(await t.deletes(), 1, 'DELETE warunkowy nie usunął wiersza');
    // Inna trasa: potwierdzone usunięcie w edycji
    await t.page.locator('#nt-close-planner-btn').click();
    if (await t.page.evaluate(() => !document.getElementById('nt-integrated-route-overlay').hidden)) {
      await t.f().waitForSelector('#unsaved-exit-dialog[open]');
      await t.f().locator('#unsaved-exit-discard').click();
    }
    await t.open('Tyresta');
    await t.until((x) => x.routeId === 'acc-2' && x.preview === true, 'podgląd acc-2');
    await t.prep();
    await t.toggleEdit();
    await t.until((x) => x.editing === true, 'edycja acc-2');
    await t.expand();
    await t.f().locator('#quick-remove-account').click();
    await t.f().locator('#removal-yes').click();
    await t.f().waitForSelector('#nt-route-remove-bar[hidden]', { state: 'attached' });
    assert.ok(!(await t.accountIds()).includes('acc-2'), 'usunięto z konta');
    s = await h.plannerState(t.page);
    assert.equal(s.routeId, null); assert.equal(s.toast, 'Usunięto trasę z konta.');
    assert.equal(await t.archive(), archiveBefore, 'niezależne kopie lokalne bez zmian');
    await t.context.close();
  });

  for (const view of [VIEWS[1], VIEWS[5]]) {
    await check(view.name + ': UI24-6B.1 niezapisana zmiana nazwy — potwierdzenie z nazwą z konta i roboczą, anulowanie zachowuje zmiany', async () => {
      const t = await setup(view);
      await t.open('Konto Gnesta');
      await t.until((s) => s.routeId === 'acc-1' && s.preview === true, 'podgląd');
      await t.prep();
      // Podgląd bez zmian: tylko nazwa z konta, bez nazwy roboczej i bez ostrzeżenia.
      if (view.mobile) await t.f().evaluate(() => { const s = document.getElementById('planner-sheet'); if (s.dataset.sheet === 'closed') document.getElementById('sheet-handle').click(); });
      await t.f().locator('#quick-remove-account').click();
      await t.f().waitForSelector('#route-removal[open]');
      let info = await t.f().locator('#removal-info').innerText();
      assert.match(info, /^„Konto Gnesta”\n/);
      assert.doesNotMatch(info, /Nazwa robocza/); assert.doesNotMatch(info, /niezapisane zmiany/);
      await t.f().locator('#route-removal [value="cancel"]').click();
      await t.f().waitForSelector('#route-removal', { state: 'hidden' });
      await t.f().waitForSelector('#quick-remove-account:not([disabled])', { state: 'attached' });

      // Edycja: zmiana nazwy w polu (zatwierdzona zdarzeniem change jak po opuszczeniu pola), bez zapisu.
      await t.toggleEdit();
      await t.until((s) => s.editing === true && s.preview === false, 'edycja');
      await t.expand();
      await t.f().locator('#trip-name').fill('Gnesta – nowa nazwa');
      await t.f().locator('#trip-name').evaluate((n) => n.dispatchEvent(new Event('change', { bubbles: true })));
      let s = await t.until((x) => x.dirty === true && x.name === 'Gnesta – nowa nazwa', 'nazwa robocza');
      const fpBefore = await t.fp(), archiveBefore = await t.archive();
      await t.f().locator('#quick-remove-account').click();
      await t.f().waitForSelector('#route-removal[open]');
      info = await t.f().locator('#removal-info').innerText();
      assert.match(info, /^„Konto Gnesta”\nNazwa robocza \(niezapisana\): „Gnesta – nowa nazwa”\n/, 'nazwa z konta, potem robocza');
      assert.match(info, /wszystkich urządzeniach/);
      assert.match(info, /Masz niezapisane zmiany tej trasy\. Po usunięciu z konta przepadną\./);
      await t.shot('10-usun-z-konta-nazwa-robocza');
      // Anulowanie: nic nie usunięte, nazwa robocza i zmiany zostają, edycja trwa.
      await t.f().locator('#route-removal [value="cancel"]').click();
      await t.f().waitForSelector('#route-removal', { state: 'hidden' });
      s = await t.until((x) => x.dirty === true, 'po anulowaniu');
      assert.equal(s.editing, true); assert.equal(s.preview, false);
      assert.equal(s.name, 'Gnesta – nowa nazwa');
      assert.equal(await t.f().locator('#trip-name').inputValue(), 'Gnesta – nowa nazwa');
      assert.equal(await t.fp(), fpBefore);
      assert.equal(await t.deletes(), 0);
      assert.equal(await t.page.evaluate((a) => window.__ntFake.routes[a].find((r) => r.id === 'acc-1').name, A.id), 'Konto Gnesta', 'nazwa na koncie bez zmian');
      assert.equal(await t.archive(), archiveBefore);
      // Escape również anuluje bez zmian.
      await t.f().waitForSelector('#quick-remove-account:not([disabled])', { state: 'attached' });
      await t.f().locator('#quick-remove-account').click();
      await t.f().waitForSelector('#route-removal[open]');
      await t.page.keyboard.press('Escape');
      await t.f().waitForSelector('#route-removal', { state: 'hidden' });
      s = await t.until((x) => x.dirty === true, 'po Escape');
      assert.equal(s.name, 'Gnesta – nowa nazwa'); assert.equal(await t.deletes(), 0);
      await t.context.close();
    });
  }

  await check('telefon 390: trasa lokalna — pasek z jednym przyciskiem, Odrzuć, „Zapisz na koncie i zamknij” kończy podglądem trasy z konta', async () => {
    const t = await setup(VIEWS[1]);
    await t.open('Gnesta pętla lokalna');
    await t.until((s) => s.routeId === 'dev-1' && s.preview === true && s.source === 'device', 'podgląd lokalny');
    await t.prep();
    await t.f().evaluate(() => { const s = document.getElementById('planner-sheet'); if (s.dataset.sheet === 'closed') document.getElementById('sheet-handle').click(); });
    assertBar(await t.measure(), 'lokalna / podgląd', false);
    await t.shot('7-lokalna-podglad');
    const archiveBefore = await t.archive();
    await t.toggleEdit();
    await t.until((s) => s.preview === false && s.editing === true, 'edycja lokalna');
    assertBar(await t.measure(), 'lokalna / edycja', false);
    await t.makeDirty();
    await t.until((s) => s.dirty === true, 'zmiany lokalne');
    await t.toggleEdit();
    await t.f().waitForSelector('#edit-close-dialog[open]');
    assert.equal(await t.f().locator('#edit-close-save').innerText(), 'Zapisz na koncie i zamknij');
    await t.shot('8-lokalna-okno');
    await t.f().locator('#edit-close-discard').click();
    let s = await t.until((x) => x.preview === true && x.dirty === false && x.source === 'device', 'odrzuć lokalne');
    assert.equal(await t.archive(), archiveBefore);
    await t.toggleEdit();
    await t.until((x) => x.editing === true && x.preview === false, 'edycja lokalna 2');
    await t.makeDirty();
    await t.until((x) => x.dirty === true, 'zmiany lokalne 2');
    await t.toggleEdit();
    await t.f().waitForSelector('#edit-close-dialog[open]');
    await t.f().locator('#edit-close-save').click();
    await t.f().waitForSelector('#save-dialog[open]');
    await t.f().locator('#save-route-name').fill('Gnesta pętla – konto');
    await t.f().locator('#save-route-form [type=submit]').click();
    s = await t.until((x) => x.source === 'account' && x.preview === true && x.dirty === false, 'podgląd trasy z konta');
    assertBar(await t.measure(), 'lokalna → konto / podgląd');
    await t.shot('9-lokalna-zapisana-na-koncie');
    const stored = JSON.parse(await t.archive());
    assert.ok(stored.items.some((x) => x && x.id === 'dev-1'), 'lokalny oryginał zostaje');
    assert.equal((await t.page.evaluate((a) => window.__ntFake.inserts.filter((x) => x.owner === a).length, A.id)), 1, 'jeden INSERT');
    await t.context.close();
  });

  await check('anulowanie zapisu z okna „Zamknij edycję” nie zamyka edycji przy późniejszym zapisie', async () => {
    const t = await setup(VIEWS[1]);
    await t.open('Gnesta pętla lokalna');
    await t.until((s) => s.routeId === 'dev-1' && s.preview === true, 'podgląd');
    await t.prep();
    await t.toggleEdit();
    await t.until((s) => s.editing === true && s.preview === false, 'edycja');
    await t.makeDirty();
    await t.until((s) => s.dirty === true, 'zmiany');
    await t.toggleEdit();
    await t.f().waitForSelector('#edit-close-dialog[open]');
    await t.f().locator('#edit-close-save').click();
    await t.f().waitForSelector('#save-dialog[open]');
    await t.f().locator('#save-route-back').click();
    let s = await t.until((x) => x.editing === true && x.dirty === true, 'nadal edycja');
    await t.f().evaluate(() => document.getElementById('quick-done').click());
    await t.f().waitForSelector('#save-dialog[open]');
    await t.f().locator('#save-route-name').fill('Zwykły zapis');
    await t.f().locator('#save-route-form [type=submit]').click();
    s = await t.until((x) => x.source === 'account' && x.dirty === false, 'zapis zwykły');
    assert.equal(s.preview, false, 'zwykły zapis nie zamyka edycji');
    await t.context.close();
  });

  await check('bez błędów JavaScript i bez połączeń z prawdziwym Supabase', async () => {
    assert.deepEqual(h.errors, [], 'błędy strony: ' + h.errors.join('; '));
    assert.ok(!h.foreign.some((u) => /supabase\.co/.test(u)));
  });

  await browser.close();
  console.log(`UI24-6B: ${passed}/${total} PASS`);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
