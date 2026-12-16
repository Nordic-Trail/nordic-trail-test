'use strict';
// UI24-1: pełna nazwa trasy w planerze (pole „Nazwa trasy” w „Edycji trasy” i w oknie „Zapisz trasę”).
// Kontrole w Chromium na prawdziwym planerze (ten sam harness co pozostałe testy). Wywoływane z account_save_chromium_check.cjs,
// dzięki czemu działają w istniejącym CI bez zmian w GitHub Actions.
const assert = require('node:assert/strict');

const ARCHIVE_KEY = 'nt-account-edit-preview-20261204:nt-integrated-preview-named-trips-20261123-v1';
// Wygląd pól z 51db53b (UI23-3), zmierzony na dotychczasowym <input>.
const LOOK = {
  'trip-name': { minHeight: '44px', paddingTop: '9px', borderTopColor: 'rgb(119, 145, 121)', borderRadius: '9px', backgroundColor: 'rgb(16, 34, 25)', color: 'rgb(255, 255, 255)', fontSize: '15.5px', fontWeight: '400', lineHeight: '22.475px', letterSpacing: '0.2px', fontFamily: 'system-ui, sans-serif' },
  'save-route-name': { minHeight: '48px', paddingTop: '9px', borderTopColor: 'rgb(176, 200, 174)', borderRadius: '9px', backgroundColor: 'rgb(53, 73, 68)', color: 'rgb(247, 249, 246)', fontSize: '16.5px', fontWeight: '400', lineHeight: '23.925px', letterSpacing: '0.2px', fontFamily: 'system-ui, sans-serif' }
};

// Dokładnie 100 jednostek UTF-16 (jak maxlength i model), bez rozcinania emoji, bez spacji na końcu.
function name100() {
  const src = 'Zażółć gęślą jaźń – Åre, Göteborg, Malmö, Ängelholm 🚙⛺🏔️ ';
  let out = '';
  for (const ch of src.repeat(4)) { if (out.length + ch.length > 99) break; out += ch; }
  out = out.trimEnd();
  while (out.length < 100) out += 'x';
  return out;
}

async function runTripNameChecks({ h, check, A, sleep }) {
  const { newApp, signIn, openPanel, plannerFrame, plannerState } = h;

  async function setup(viewport) {
    const app = await newApp({ viewport });
    const { page } = app;
    await signIn(page, A);
    await page.evaluate(()=>{window.__ntFake.allowInsert=true;window.__ntFake.allowUpdate=true;});
    await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ version: 1, activeId: null,
      items: [window.mkRoute('dev-1', 'Gnesta pętla lokalna', 59.05)] })), ARCHIVE_KEY);
    await openRoute(page, 'Gnesta pętla lokalna');
    return app;
  }
  async function waitState(page, pred, label) {
    const end = Date.now() + 15000; let st = null;
    while (Date.now() < end) { st = await plannerState(page); if (st && pred(st)) return st; await sleep(80); }
    throw new Error(label + ': ' + JSON.stringify(st));
  }
  async function openRoute(page, name) {
    await openPanel(page);
    await page.waitForSelector('#nt-library-layer .lp__more');
    await page.locator('#nt-library-layer .lp__more[aria-label="Otwórz ' + name + '"]').click();
    await waitState(page, (s) => s.name === name && s.preview === true, 'otwarcie ' + name);
    await plannerFrame(page).evaluate(() => document.getElementById('toggle-trip-editor').click());
    await waitState(page, (s) => s.editing === true && s.preview === false, 'edycja ' + name);
  }
  async function closePlanner(page) {
    await page.evaluate(() => document.getElementById('nt-close-planner-btn').click());
    const f = plannerFrame(page);
    await sleep(200);
    if (f && await f.evaluate(() => document.getElementById('unsaved-exit-dialog').open).catch(() => false)) {
      await f.evaluate(() => document.getElementById('unsaved-exit-discard').click());
    }
    await page.waitForFunction(() => document.getElementById('nt-integrated-route-overlay').hidden);
  }
  // Geometria pola: wysokość, liczba wierszy tekstu i brak przewijania wewnątrz pola.
  const geom = (page, id) => plannerFrame(page).evaluate((id) => {
    const n = document.getElementById(id), c = getComputedStyle(n);
    const inner = n.clientHeight - parseFloat(c.paddingTop) - parseFloat(c.paddingBottom);
    return { tag: n.tagName, value: n.value, h: n.offsetHeight, sh: n.scrollHeight, ch: n.clientHeight, w: n.clientWidth,
      lines: Math.round(inner / parseFloat(c.lineHeight)), active: document.activeElement === n };
  }, id);
  const fullyVisible = (g, label) => assert.ok(g.sh <= g.ch + 1, label + ': przewijanie wewnątrz pola ' + JSON.stringify(g));

  await check('UI24-1 a. „Nazwa trasy”: wygląd bez zmian, krótka = 1 wiersz, długa i 100 znaków (PL/SV/emoji) w całości, limit 100', async () => {
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 860 }]) {
      const { context, page } = await setup(viewport);
      try {
        const f = plannerFrame(page);
        const look = await f.evaluate((keys) => { const c = getComputedStyle(document.getElementById('trip-name')); return Object.fromEntries(keys.map((k) => [k, c[k]])); }, Object.keys(LOOK['trip-name']));
        assert.deepEqual(look, LOOK['trip-name'], 'wygląd pola ' + viewport.width);
        let g = await geom(page, 'trip-name');
        assert.equal(g.tag, 'TEXTAREA'); assert.equal(g.value, 'Gnesta pętla lokalna');
        assert.equal(g.h, 44, 'krótka nazwa: wysokość jak dotychczasowe pole'); assert.equal(g.lines, 1); fullyVisible(g, 'krótka');
        const long = 'Pętla przez Sörmlandsleden od Gnesta do Mölnbo z noclegiem nad jeziorem Klämmingen';
        await f.locator('#trip-name').fill(long);
        g = await geom(page, 'trip-name');
        assert.ok(g.lines >= 2, 'długa nazwa zawija się ' + JSON.stringify(g)); fullyVisible(g, 'długa');
        const s100 = name100();
        await f.locator('#trip-name').fill(s100);
        await f.locator('#trip-name').press('End'); await page.keyboard.type('Ż');
        g = await geom(page, 'trip-name');
        assert.equal(g.value, s100, 'limit 100 znaków (emoji nie są rozcinane)'); fullyVisible(g, '100 znaków');
        await page.keyboard.press('Enter');
        const st = await waitState(page, (s) => s.name === s100, 'zapis 100 znaków w trasie');
        assert.equal(st.dirty, true, 'niezapisane zmiany wykryte');
        assert.equal((await geom(page, 'trip-name')).active, false, 'Enter kończy edycję pola');
      } finally { await context.close(); }
    }
  });

  await check('UI24-1 b. bez nowego wiersza (Enter, Shift+Enter, klawiatura ekranowa, wklejenie); jeden wpis w historii; Cofnij/Ponów i szerokość dopasowują wysokość', async () => {
    const { context, page } = await setup({ width: 390, height: 844 });
    try {
      const f = plannerFrame(page), field = f.locator('#trip-name');
      // Klawiatura fizyczna: Enter i Shift+Enter nie wstawiają znaku nowego wiersza.
      await field.fill('Krótka'); await field.press('End'); await page.keyboard.press('Shift+Enter');
      assert.equal((await geom(page, 'trip-name')).value, 'Krótka');
      await waitState(page, (s) => s.name === 'Krótka', 'Shift+Enter zatwierdza nazwę');
      // Klawiatura ekranowa (Android): beforeinput insertParagraph / insertLineBreak jest blokowane i kończy edycję.
      for (const inputType of ['insertParagraph', 'insertLineBreak']) {
        await field.focus();
        const r = await f.evaluate((t) => { const n = document.getElementById('trip-name'); const e = new InputEvent('beforeinput', { inputType: t, bubbles: true, cancelable: true });
          n.dispatchEvent(e); return { prevented: e.defaultPrevented, value: n.value, active: document.activeElement === n }; }, inputType);
        assert.deepEqual(r, { prevented: true, value: 'Krótka', active: false }, inputType);
      }
      // Wklejenie / autokorekta z nowymi wierszami: zamiana na spacje, kursor na końcu wklejonego tekstu.
      await field.focus(); await field.press('End'); await page.keyboard.insertText(' A\nB\r\nC');
      let g = await geom(page, 'trip-name');
      assert.equal(g.value, 'Krótka A B C');
      assert.equal(await f.evaluate(() => document.getElementById('trip-name').selectionStart), 'Krótka A B C'.length);
      // Jeden commit = jeden wpis w historii (Cofnij wraca do poprzedniej nazwy, nie do stanu pośredniego).
      const long = 'Bardzo długa nazwa trasy przez Sörmland, Södermanland i Uppland – wersja z noclegiem 🏕️';
      await field.fill(long); await page.keyboard.press('Enter');
      await waitState(page, (s) => s.name === long, 'długa nazwa w trasie');
      const longG = await geom(page, 'trip-name');
      assert.ok(longG.lines >= 2); fullyVisible(longG, 'długa po zatwierdzeniu');
      await f.evaluate(() => document.getElementById('quick-undo').click());
      await waitState(page, (s) => s.name === 'Krótka', 'Cofnij');
      g = await geom(page, 'trip-name');
      assert.equal(g.value, 'Krótka'); assert.equal(g.h, 44, 'Cofnij: wysokość wraca do 1 wiersza');
      await f.evaluate(() => document.getElementById('quick-redo').click());
      await waitState(page, (s) => s.name === long, 'Ponów');
      g = await geom(page, 'trip-name');
      assert.equal(g.h, longG.h, 'Ponów: wysokość jak po zatwierdzeniu'); fullyVisible(g, 'Ponów');
      // Zmiana szerokości panelu: węższe pole = więcej wierszy, szersze = mniej; zawsze bez przewijania.
      await f.evaluate(() => { document.getElementById('trip-edit-section').style.width = '55%'; });
      await sleep(150);
      const narrow = await geom(page, 'trip-name');
      assert.ok(narrow.w < g.w && narrow.lines > g.lines, 'węższy panel ' + JSON.stringify(narrow)); fullyVisible(narrow, 'węższy panel');
      await f.evaluate(() => { document.getElementById('trip-edit-section').style.width = ''; });
      await sleep(150);
      assert.equal((await geom(page, 'trip-name')).h, g.h, 'powrót szerokości');
      await page.setViewportSize({ width: 1280, height: 860 }); await sleep(400);
      fullyVisible(await geom(page, 'trip-name'), 'widok komputerowy po zmianie szerokości okna');
    } finally { await context.close(); }
  });

  await check('UI24-1 c. P1: długa nazwa i od razu pierwsze dotknięcie „Zapisz” (bez opuszczania pola) otwiera zapis; nagłówek stały; Enter w oknie zapisu; ponowne otwarcie', async () => {
    const saved = 'Gnesta – Mölnbo: Sörmlandsleden etapp 3 med övernattning vid sjön Klämmingen 🌲';
    // Pozycje nagłówka i przycisku „Zapisz” mierzone w chwili wciśnięcia i po zatwierdzeniu nazwy (change).
    const tapSave = async (page, viewportLabel) => {
      const f = plannerFrame(page);
      await f.locator('#trip-name').fill(saved);
      assert.equal((await geom(page, 'trip-name')).active, true, viewportLabel + ': pole aktywne przed dotknięciem');
      await f.evaluate(() => {
        const q = document.getElementById('quick-done'), head = document.querySelector('#planner-sheet .sheet-heading');
        const m = () => ({ head: Math.round(head.getBoundingClientRect().height), btn: Math.round(q.getBoundingClientRect().top) });
        window.__p1 = { down: null, change: null };
        q.addEventListener('pointerdown', () => { window.__p1.down = m(); }, { once: true, capture: true });
        document.getElementById('trip-name').addEventListener('change', () => { window.__p1.change = m(); }, { once: true });
      });
      await f.locator('#quick-done').click();
      await f.waitForFunction(() => document.getElementById('save-dialog').open, null, { timeout: 5000 })
        .catch(() => { throw new Error(viewportLabel + ': pierwsze dotknięcie „Zapisz” nie otworzyło okna zapisu'); });
      const p1 = await f.evaluate(() => window.__p1);
      assert.ok(p1.down && p1.change, viewportLabel + ': pomiar ' + JSON.stringify(p1));
      assert.deepEqual(p1.change, p1.down, viewportLabel + ': nagłówek i przycisk nie przesuwają się po zatwierdzeniu nazwy');
      assert.equal((await plannerState(page)).name, saved, viewportLabel + ': nazwa zatwierdzona w trasie');
      const head = await f.evaluate(() => { const n = document.getElementById('nt-current-route-name'), c = getComputedStyle(n);
        return { text: n.textContent, title: n.title, nowrap: c.whiteSpace, ellipsis: c.textOverflow, truncated: n.scrollWidth > n.clientWidth,
          lines: Math.round(n.getBoundingClientRect().height / parseFloat(c.lineHeight)), font: [c.fontSize, c.fontWeight, c.color].join(' '),
          // UI24-1.2: hierarchia nagłówka (rozmiary i kolory bez zmian względem 51db53b).
          titleFont: (() => { const t = document.getElementById('sheet-mode-title'), tc = getComputedStyle(t); return [tc.fontSize, tc.fontWeight, tc.color].join(' '); })(),
          prompt: (() => { const q = document.getElementById('sheet-prompt'), qc = getComputedStyle(q); return [qc.fontSize, qc.fontWeight, qc.color].join(' '); })(),
          gap: Math.round((document.getElementById('sheet-prompt').getBoundingClientRect().top - n.getBoundingClientRect().bottom) * 10) / 10 }; });
      assert.deepEqual({ text: head.text, tooltip: head.title, nowrap: head.nowrap, ellipsis: head.ellipsis, lines: head.lines, font: head.font, heading: head.titleFont, prompt: head.prompt, gap: head.gap },
        { text: 'Trasa: ' + saved, tooltip: saved, nowrap: 'nowrap', ellipsis: 'ellipsis', lines: 1, font: '13.5px 500 rgb(220, 231, 215)',
          heading: '15.5px 600 rgb(247, 249, 246)', prompt: '13.5px 400 rgb(226, 237, 221)', gap: 8 }, viewportLabel + ': nagłówek (UI24-1.2: 600 / 500 / 400, odstęp 8 px)');
      return head;
    };
    // Komputer: ten sam przypadek (nagłówek w jednym wierszu, pierwsze kliknięcie działa).
    {
      const { context, page } = await setup({ width: 1280, height: 860 });
      try { await tapSave(page, '1280'); } finally { await context.close(); }
    }
    const { context, page } = await setup({ width: 390, height: 844 });
    try {
      const f = plannerFrame(page);
      const head = await tapSave(page, '390');
      assert.equal(head.truncated, true, '390: długa nazwa w nagłówku skrócona wielokropkiem');
      const look = await f.evaluate((keys) => { const c = getComputedStyle(document.getElementById('save-route-name')); return Object.fromEntries(keys.map((k) => [k, c[k]])); }, Object.keys(LOOK['save-route-name']));
      assert.deepEqual(look, LOOK['save-route-name'], 'wygląd pola w oknie zapisu');
      let g = await geom(page, 'save-route-name');
      assert.equal(g.tag, 'TEXTAREA'); assert.equal(g.value, saved, 'okno zapisu ma pełną nazwę wpisaną przed chwilą'); assert.equal(g.active, true);
      assert.ok(g.lines >= 2); fullyVisible(g, 'okno zapisu');
      fullyVisible(await geom(page, 'trip-name'), 'pole edycji po zatwierdzeniu');
      // Pusta nazwa + Enter: walidacja „required”, okno zostaje otwarte, nic nie zapisano.
      const before = await page.evaluate((k) => localStorage.getItem(k), ARCHIVE_KEY);
      await f.locator('#save-route-name').fill(''); await page.keyboard.press('Enter'); await sleep(200);
      assert.equal(await f.evaluate(() => document.getElementById('save-dialog').open), true, 'pusta nazwa: okno otwarte');
      // Zablokowany przycisk (zapis w toku) + Enter: nic się nie dzieje, jak przy niejawnym wysłaniu formularza.
      await f.locator('#save-route-name').fill(saved);
      await f.evaluate(() => { document.querySelector('#save-route-form [type=submit]').disabled = true; });
      await page.keyboard.press('Enter'); await sleep(200);
      assert.equal(await f.evaluate(() => document.getElementById('save-dialog').open), true, 'zablokowany przycisk: okno otwarte');
      assert.equal(await page.evaluate((k) => localStorage.getItem(k), ARCHIVE_KEY), before, 'nic nie zapisano');
      await f.evaluate(() => { document.querySelector('#save-route-form [type=submit]').disabled = false; });
      // Shift+Enter nie wstawia nowego wiersza; Enter zapisuje jak dotąd.
      await f.locator('#save-route-name').press('End'); await page.keyboard.press('Shift+Enter');
      await f.waitForFunction(() => !document.getElementById('save-dialog').open, null, { timeout: 5000 });
      const items = await page.evaluate(a=>window.__ntFake.routes[a],A.id);
      assert.equal(await f.locator('#quick-done').isDisabled(),true);
      assert.equal(await page.evaluate(k=>localStorage.getItem(k),ARCHIVE_KEY),before);
      const item = items.find((i) => i.name === saved);
      assert.ok(item, 'zapisana trasa z pełną nazwą: ' + JSON.stringify(items.map((i) => i.name)));
      assert.ok(!/[\r\n]/.test(JSON.stringify(items)), 'brak znaków nowego wiersza w zapisie');
      // Ponowne otwarcie zapisanej trasy: pełna nazwa i dopasowana wysokość.
      await closePlanner(page);
      await openRoute(page, saved);
      g = await geom(page, 'trip-name');
      assert.equal(g.value, saved); assert.ok(g.lines >= 2); fullyVisible(g, 'po ponownym otwarciu');
      const edit=plannerFrame(page);
      assert.ok(await edit.locator('#quick-done').isDisabled());
      await edit.locator('#trip-name').fill('Nazwa po zmianie');
      await edit.locator('#trip-name').press('Enter');
      await edit.locator('#quick-undo').click();
      assert.ok(await edit.locator('#quick-done').isDisabled());
      await edit.locator('#quick-redo').click();
      await edit.locator('#quick-done').click();
      await waitState(page,s=>s.name==='Nazwa po zmianie'&&!s.dirty,'aktualizacja bez modalu');
      assert.ok(await edit.locator('#quick-done').isDisabled());
      assert.equal(await edit.locator('#save-dialog').isVisible(),false);
      assert.deepEqual(await page.evaluate(()=>[window.__ntFake.inserts.length,window.__ntFake.updates.length]),[1,1]);
    } finally { await context.close(); }
  });

  await check('UI24-1 d. isComposing: Enter / beforeinput podczas kompozycji nie zatwierdza i nie zapisuje (oba pola); po kompozycji Enter działa', async () => {
    const { context, page } = await setup({ width: 390, height: 844 });
    try {
      const f = plannerFrame(page);
      const compose = (id) => f.evaluate((id) => {
        const n = document.getElementById(id); n.focus();
        const r = {};
        for (const t of ['insertParagraph', 'insertLineBreak']) {
          const e = new InputEvent('beforeinput', { inputType: t, isComposing: true, bubbles: true, cancelable: true });
          n.dispatchEvent(e); r[t] = e.defaultPrevented;
        }
        const k = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true });
        n.dispatchEvent(k); r.keydownPrevented = k.defaultPrevented;
        const k229 = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true });
        n.dispatchEvent(k229); r.keydown229Prevented = k229.defaultPrevented;
        r.active = document.activeElement === n; r.value = n.value; r.dialog = document.getElementById('save-dialog').open;
        return r;
      }, id);
      // Pole edycji: kompozycja w toku — bez nowego wiersza, bez zatwierdzenia (fokus zostaje, nazwa w trasie bez zmian).
      await f.locator('#trip-name').fill('Åre fjällstuga');
      const st0 = (await plannerState(page)).name;
      let r = await compose('trip-name');
      assert.deepEqual(r, { insertParagraph: true, insertLineBreak: true, keydownPrevented: false, keydown229Prevented: false, active: true, value: 'Åre fjällstuga', dialog: false }, 'pole edycji');
      await sleep(150);
      assert.equal((await plannerState(page)).name, st0, 'brak przedwczesnego zatwierdzenia');
      // Po kompozycji zwykły Enter zatwierdza jak dotąd.
      await page.keyboard.press('Enter');
      await waitState(page, (s) => s.name === 'Åre fjällstuga', 'Enter po kompozycji');
      // Okno zapisu: kompozycja w toku — bez zapisu, okno otwarte.
      await f.locator('#quick-done').click();
      await f.waitForFunction(() => document.getElementById('save-dialog').open, null, { timeout: 5000 });
      const before = await page.evaluate((k) => localStorage.getItem(k), ARCHIVE_KEY);
      r = await compose('save-route-name');
      assert.equal(r.dialog, true, 'okno zapisu otwarte'); assert.equal(r.active, true); assert.equal(r.value, 'Åre fjällstuga');
      assert.equal(r.insertParagraph, true); assert.equal(r.keydownPrevented, false);
      await sleep(300);
      assert.equal(await page.evaluate((k) => localStorage.getItem(k), ARCHIVE_KEY), before, 'brak zapisu podczas kompozycji');
      await page.keyboard.press('Enter');
      await f.waitForFunction(() => !document.getElementById('save-dialog').open, null, { timeout: 5000 });
      assert.ok((await page.evaluate(a=>window.__ntFake.routes[a],A.id)).some((i) => i.name === 'Åre fjällstuga'), 'Enter po kompozycji zapisuje');
    } finally { await context.close(); }
  });
}

module.exports = { runTripNameChecks, name100, LOOK };
