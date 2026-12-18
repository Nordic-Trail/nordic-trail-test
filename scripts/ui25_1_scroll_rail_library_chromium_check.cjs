'use strict';
// UI25-1: wspólny wskaźnik przewijania C+ (scroll-rail.js) we wszystkich przewijanych panelach i oknach
// oraz jedna biblioteka „Moje trasy” w planerze i na mapie głównej.
// PRAWDZIWY index.html + planner.html (Chromium), Supabase zastąpiony makietą (scripts/nt_app_harness.cjs).
// Uruchomienie z katalogu repozytorium:  node scripts/ui25_1_scroll_rail_library_chromium_check.cjs
// Wymaga playwright i Leaflet (LEAFLET_DIR). Opcjonalnie CHROME_PATH.
const assert = require('node:assert/strict');
const { chromium, createHarness, A } = require('./nt_app_harness.cjs');

const ARCHIVE_KEY = 'nt-account-edit-preview-20261204:nt-integrated-preview-named-trips-20261123-v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, total = 0;
async function check(name, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return; // opcjonalnie: tylko wybrane kontrole
  total++;
  await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + name)), 180000))]);
  passed++; console.log('PASS: ' + name);
}

// Szerokości elementów treści panelu planowania (przyciski, pola) — klucz: id albo pozycja.
const WIDTHS = () => {
  const sc = document.getElementById('nt-sheet-scroll');
  const out = {};
  sc.querySelectorAll('button,input,textarea,select').forEach((e, i) => {
    const r = e.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out[e.id || e.tagName + i] = Math.round(r.width * 10) / 10;
  });
  return out;
};
// Stan wskaźnika dla jednego obszaru przewijania.
const RAIL = (sel) => {
  const node = typeof sel === 'string' ? document.querySelector(sel) : sel;
  if (!node) return { missing: true };
  const st = getComputedStyle(node);
  const rails = [...document.querySelectorAll('.nt-rail')];
  const shown = rails.filter((r) => !r.hidden);
  const rect = node.getBoundingClientRect();
  const right = rect.left + node.clientLeft + node.clientWidth;
  const mine = shown.find((r) => { const b = r.getBoundingClientRect(); return Math.abs(b.right - right) < 1 && b.top >= rect.top - 1 && b.bottom <= rect.bottom + 1; }) || null;
  const fades = [...document.querySelectorAll('.nt-rail-fade')].filter((f) => !f.hidden);
  const fade = fades.find((f) => { const b = f.getBoundingClientRect(); return b.left >= rect.left - 1 && b.right <= right - 17 && Math.abs(b.bottom - Math.min(rect.top + node.clientTop + node.clientHeight, (window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : innerHeight))) < 1.5; }) || null;
  const max = node.scrollHeight - node.clientHeight;
  const r = mine ? mine.getBoundingClientRect().toJSON() : null;
  // Elementy interaktywne zachodzące na kolumnę wskaźnika.
  const overlaps = r ? [...node.querySelectorAll('button,input,textarea,select,a,summary,label')].filter((e) => {
    const b = e.getBoundingClientRect();
    return b.width > 0 && b.height > 0 && b.right > r.left + 0.5 && b.left < r.right - 0.5 && b.bottom > r.top + 0.5 && b.top < r.bottom - 0.5;
  }).map((e) => e.id || e.className || e.tagName) : [];
  const hitAtRail = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
  return {
    registered: node.hasAttribute('data-nt-rail'),
    nestedRail: !!node.parentElement?.closest('[data-nt-rail]') && node.hasAttribute('data-nt-rail'),
    padEnd: parseFloat(st.paddingInlineEnd), base: parseFloat(node.style.getPropertyValue('--nt-rail-base')) || 0,
    scrollbarWidth: node.offsetWidth - node.clientWidth - parseFloat(st.borderLeftWidth) - parseFloat(st.borderRightWidth),
    sbw: st.scrollbarWidth,
    overflow: max > 4, top: node.scrollTop, max,
    rail: r, up: mine ? !mine.querySelector('[data-dir="up"]').hidden : false, down: mine ? !mine.querySelector('[data-dir="down"]').hidden : false,
    fade: !!fade, fadeH: fade ? fade.getBoundingClientRect().height : 0,
    pe: mine ? getComputedStyle(mine).pointerEvents : null, fadePe: fade ? getComputedStyle(fade).pointerEvents : null,
    hitIsRail: !!hitAtRail && !!hitAtRail.closest('.nt-rail,.nt-rail-fade'), overlaps,
    oldCues: document.querySelectorAll('.nt-scroll-edge,[data-nt-scroll-gutter]').length
  };
};

function assertRail(m, label, { scroll = true } = {}) {
  assert.equal(m.missing, undefined, label + ': brak obszaru');
  assert.equal(m.registered, true, label + ': kolumna C+');
  assert.equal(m.nestedRail, false, label + ': podwójny wskaźnik');
  assert.ok(Math.abs(m.padEnd - (m.base + 18)) < 0.6, label + ': kolumna 18 px (' + m.padEnd + ' / ' + m.base + ')');
  assert.ok(m.scrollbarWidth < 1, label + ': systemowy pasek ukryty');
  // UI25-1.2: wyliczony styl (pasek nakładany na treść ma szerokość 0, więc sam pomiar szerokości go nie wykryje)
  assert.equal(m.sbw, 'none', label + ': scrollbar-width = ' + m.sbw);
  assert.equal(m.oldCues, 0, label + ': stare strzałki');
  if (!scroll) return;
  if (!m.overflow) { assert.equal(m.rail, null, label + ': wskaźnik bez przewijania'); assert.equal(m.fade, false); return; }
  assert.ok(m.rail, label + ': wskaźnik widoczny');
  assert.ok(Math.abs(m.rail.width - 18) < 0.6, label + ': szerokość kolumny');
  assert.equal(m.pe, 'none', label + ': pointer-events');
  assert.equal(m.hitIsRail, false, label + ': wskaźnik przechwytuje dotyk');
  assert.deepEqual(m.overlaps, [], label + ': wskaźnik zachodzi na ' + m.overlaps.join());
  const atTop = m.top <= 4, atEnd = m.max - m.top <= 4;
  assert.equal(m.up, !atTop, label + ': strzałka w górę');
  assert.equal(m.down, !atEnd, label + ': strzałka w dół');
  assert.equal(m.fade, !atEnd, label + ': wygaszenie');
  if (m.fade) { assert.equal(m.fadePe, 'none'); assert.ok(m.fadeH <= 24); }
}

const MOBILE = [
  { name: '360', w: 360, h: 780 }, { name: '384', w: 384, h: 800 }, { name: '412', w: 412, h: 915 },
  { name: '360 przy 110%', w: 327, h: 709 }, { name: '384 przy 110%', w: 349, h: 727 }, { name: '412 przy 110%', w: 375, h: 832 }
];

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const h = createHarness(browser);

  async function setup(view, { mobile = true } = {}) {
    const { context, page } = await h.newApp({ viewport: { width: view.w, height: view.h }, isMobile: mobile, hasTouch: mobile });
    await h.signIn(page, A);
    await page.evaluate(({ a }) => {
      window.__ntFake.routes[a] = [window.mkRoute('acc-1', 'Konto Gnesta', 59.2), window.mkRoute('acc-2', 'Tyresta', 59.23)];
      window.__ntFake.allowUpdate = true; window.__ntFake.allowInsert = true;
    }, { a: A.id });
    const f = () => h.plannerFrame(page);
    const until = async (pred, label) => { const end = Date.now() + 20000; let st; while (Date.now() < end) { st = await h.plannerState(page); if (st && pred(st)) return st; await sleep(100); } throw new Error(label + ': ' + JSON.stringify(st)); };
    const openFromLibrary = async (label) => {
      await page.waitForSelector('#nt-library-layer:not([hidden]) .lp__more[aria-label="Otwórz ' + label + '"]');
      await page.locator('#nt-library-layer .lp__more[aria-label="Otwórz ' + label + '"]').first().click();
    };
    const openAccountEdit = async () => {
      await h.openPanel(page); await openFromLibrary('Konto Gnesta');
      await until((s) => s.routeId === 'acc-1' && s.preview === true, 'podgląd');
      await f().evaluate(() => { window.confirm = () => true; document.getElementById('toggle-trip-editor').click(); });
      await until((s) => s.editing === true && s.preview === false, 'edycja');
    };
    const closeSheet = () => f().evaluate(() => document.getElementById('sheet-close-all').click());
    const clickHandle = () => f().evaluate(() => document.getElementById('sheet-handle').click());
    const drag = (dy, kind = 'touch') => f().evaluate(async ({ dy, kind }) => {
      const handle = document.getElementById('sheet-handle'); const r = handle.getBoundingClientRect(), x = r.left + r.width / 2, y0 = r.top + r.height / 2;
      const fire = (type, y) => handle.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 9, pointerType: kind, isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
      const frame = () => new Promise((res) => requestAnimationFrame(res));
      fire('pointerdown', y0); const n = 14; for (let i = 1; i <= n; i++) { fire('pointermove', y0 + dy * i / n); await frame(); } fire('pointerup', y0 + dy);
    }, { dy, kind });
    return { context, page, f, until, openFromLibrary, openAccountEdit, closeSheet, clickHandle, drag };
  }

  // ---------- 1. Stała szerokość treści panelu planowania ----------
  for (const view of MOBILE) {
    await check('szerokość treści panelu edycji ' + view.name + ': kliknięcie = przeciągnięcie palcem/rysikiem = każda wysokość i przewinięcie', async () => {
      const t = await setup(view);
      await t.openAccountEdit();
      const states = [];
      await t.closeSheet(); await sleep(350); await t.clickHandle(); await sleep(600);
      states.push(['kliknięcie', await t.f().evaluate(WIDTHS), await t.f().evaluate(RAIL, '#nt-sheet-scroll')]);
      await t.closeSheet(); await sleep(350); await t.drag(-330); await sleep(600);
      states.push(['przeciągnięcie palcem', await t.f().evaluate(WIDTHS), await t.f().evaluate(RAIL, '#nt-sheet-scroll')]);
      await t.drag(-200, 'pen'); await sleep(600);
      states.push(['rysik, wyżej', await t.f().evaluate(WIDTHS), await t.f().evaluate(RAIL, '#nt-sheet-scroll')]);
      await t.drag(260); await sleep(600);
      states.push(['palec, niżej', await t.f().evaluate(WIDTHS), await t.f().evaluate(RAIL, '#nt-sheet-scroll')]);
      await t.f().evaluate(() => { const s = document.getElementById('nt-sheet-scroll'); s.scrollTop = (s.scrollHeight - s.clientHeight) / 2; }); await sleep(400);
      states.push(['przewinięcie do połowy', await t.f().evaluate(WIDTHS), await t.f().evaluate(RAIL, '#nt-sheet-scroll')]);
      await t.f().evaluate(() => { const s = document.getElementById('nt-sheet-scroll'); s.scrollTop = s.scrollHeight; }); await sleep(400);
      states.push(['przewinięcie do końca', await t.f().evaluate(WIDTHS), await t.f().evaluate(RAIL, '#nt-sheet-scroll')]);
      const overflowSeen = states.some(([, , m]) => m.overflow), fitSeen = states.some(([, , m]) => !m.overflow);
      assert.ok(overflowSeen, 'sprawdzono stan z przewijaniem');
      const [, ref] = states[0];
      for (const [label, widths, m] of states) {
        assertRail(m, view.name + ' / ' + label);
        for (const [id, w] of Object.entries(widths)) if (id in ref) assert.ok(Math.abs(ref[id] - w) < 0.6, `${view.name} / ${label}: ${id} ${w} ≠ ${ref[id]}`);
      }
      assert.ok(Object.keys(ref).length >= 8, 'zmierzono przyciski');
      states.fitSeen = fitSeen;
      await t.context.close();
    });
  }

  // ---------- 1b. UI25-1.1: położenie przy pierwszym pokazaniu i po ponownym otwarciu ----------
  // Szpieg zapisuje położenie wskaźnika i wygaszenia DOKŁADNIE w chwili zdjęcia [hidden] (mikrozadanie po przeliczeniu,
  // przed malowaniem) i porównuje je z kolumną obszaru zmierzoną w tej samej chwili. Bez przewijania i bez refresh().
  const SPY = () => {
    window.__shows = [];
    const expected = () => window.NTScrollRail.nodes().filter((n) => n.getClientRects().length).map((n) => {
      const r = n.getBoundingClientRect(), vv = window.visualViewport;
      const vTop = vv ? vv.offsetTop : 0, vBottom = vv ? vv.offsetTop + vv.height : innerHeight;
      const top = Math.max(r.top + n.clientTop, vTop), bottom = Math.min(r.top + n.clientTop + n.clientHeight, vBottom);
      return { id: n.id || n.className, right: r.left + n.clientLeft + n.clientWidth, left: r.left + n.clientLeft, top, bottom };
    });
    new MutationObserver((records) => {
      for (const rec of records) {
        const el = rec.target;
        if (!el.classList || el.hidden || rec.oldValue === null) continue;
        const isRail = el.classList.contains('nt-rail'), isFade = el.classList.contains('nt-rail-fade');
        if (!isRail && !isFade) continue;
        const b = el.getBoundingClientRect(), ex = expected();
        const match = isRail
          ? ex.find((x) => Math.abs(b.right - x.right) < 1 && Math.abs(b.left - (x.right - 18)) < 1 && Math.abs(b.top - x.top) < 1 && Math.abs(b.bottom - x.bottom) < 1)
          : ex.find((x) => Math.abs(b.left - x.left) < 1 && Math.abs(b.right - (x.right - 18)) < 1 && Math.abs(b.bottom - x.bottom) < 1);
        window.__shows.push({ kind: isRail ? 'wskaźnik' : 'wygaszenie', ok: !!match, at: [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)], node: match ? match.id : null });
      }
    }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['hidden'], attributeOldValue: true });
  };
  const takeShows = (ctx) => ctx.evaluate(() => { const s = window.__shows; window.__shows = []; return s; });
  function assertShows(shows, label, minRails = 1) {
    assert.ok(shows.filter((x) => x.kind === 'wskaźnik').length >= minRails, label + ': wskaźnik nie został pokazany');
    const bad = shows.filter((x) => !x.ok);
    assert.deepEqual(bad, [], label + ': złe położenie przy pokazaniu ' + JSON.stringify(bad));
  }

  await check('UI25-1.1 położenie wskaźnika przy pierwszym pokazaniu i ponownym otwarciu: legenda, biblioteka, panel planera, okno dialogowe', async () => {
    const t = await setup({ w: 390, h: 420 });
    const p = t.page;
    await p.evaluate(SPY);
    await h.reveal(p); await sleep(500); await takeShows(p);
    // legenda mapy głównej: pierwsze otwarcie, zamknięcie, ponowne otwarcie
    for (const round of ['pierwsze otwarcie', 'ponowne otwarcie']) {
      await p.evaluate(() => document.getElementById('nt-legend-open').click()); await sleep(700);
      assertShows(await takeShows(p), 'legenda / ' + round);
      await p.keyboard.press('Escape'); await sleep(400);
      assert.equal(await p.evaluate(() => [...document.querySelectorAll('#nt-map-legend .nt-rail')].some((r) => !r.hidden)), false, 'legenda zamknięta: wskaźnik ukryty');
      await takeShows(p);
    }
    // biblioteka: pierwsze otwarcie i ponowne
    for (const round of ['pierwsze otwarcie', 'ponowne otwarcie']) {
      await h.openPanel(p); await p.waitForSelector('#nt-library-layer:not([hidden]) .lp__list'); await sleep(700);
      assertShows(await takeShows(p), 'biblioteka / ' + round);
      await p.evaluate(() => document.querySelector('#nt-library-layer .lp__close').click()); await sleep(400); await takeShows(p);
    }
    // planer: panel planowania (zamknięcie i otwarcie chwytakiem) oraz okno dialogowe
    await t.openAccountEdit();
    const f = t.f();
    await f.evaluate(SPY);
    for (const round of ['pierwsze otwarcie', 'ponowne otwarcie']) {
      await t.closeSheet(); await sleep(400); await takeShows(f);
      await t.clickHandle(); await sleep(700);
      assertShows(await takeShows(f), 'panel planowania / ' + round);
    }
    for (const round of ['pierwsze otwarcie', 'ponowne otwarcie']) {
      await f.evaluate(() => document.getElementById('nt-about-dialog').showModal()); await sleep(600);
      const m = await f.evaluate(RAIL, '#nt-about-dialog');
      assert.ok(m.overflow, 'okno „O aplikacji” przewija się przy 420 px');
      assertShows(await takeShows(f), 'okno dialogowe / ' + round);
      assertRail(m, 'okno dialogowe / ' + round + ' (stan końcowy)');
      await f.evaluate(() => document.getElementById('nt-about-dialog').close()); await sleep(300); await takeShows(f);
    }
    await t.context.close();
  });

  // ---------- 1c. UI25-1.2: brak systemowego paska obok wskaźnika (wyliczony styl) ----------
  const SBW = () => window.NTScrollRail.nodes().map((n) => ({ id: (n.id || String(n.className)).slice(0, 40), sbw: getComputedStyle(n).scrollbarWidth }));
  for (const [view, mobile] of [[{ name: 'telefon 390', w: 390, h: 600 }, true], [{ name: 'Mac 1440', w: 1440, h: 700 }, false]]) {
    await check('UI25-1.2 ' + view.name + ': scrollbar-width: none w panelu planera i we wszystkich obszarach ze wskaźnikiem', async () => {
      const t = await setup(view, { mobile });
      await t.openAccountEdit();
      const f = t.f();
      const sheet = () => f.evaluate(() => getComputedStyle(document.getElementById('nt-sheet-scroll')).scrollbarWidth);
      assert.equal(await sheet(), 'none', 'panel planera w edycji');
      assert.equal(await f.evaluate(() => document.getElementById('nt-sheet-scroll').hasAttribute('data-nt-rail')), true);
      await f.evaluate(() => { const s = document.getElementById('nt-sheet-scroll'); s.scrollTop = s.scrollHeight; }); await sleep(300);
      assert.equal(await sheet(), 'none', 'panel planera po przewinięciu');
      if (mobile) {
        await t.closeSheet(); await sleep(300); await t.clickHandle(); await sleep(500);
        assert.equal(await sheet(), 'none', 'panel planera po zamknięciu i otwarciu');
      }
      assertRail(await f.evaluate(RAIL, '#nt-sheet-scroll'), view.name + ' / panel planera');
      // wszystkie zarejestrowane obszary w planerze (z otwartymi oknami) i na mapie głównej (z otwartą biblioteką)
      await f.evaluate(() => document.getElementById('nt-about-dialog').showModal()); await sleep(200);
      const planner = await f.evaluate(SBW);
      await f.evaluate(() => document.getElementById('nt-about-dialog').close());
      await f.evaluate(() => document.getElementById('open-my-trips').click());
      await t.page.waitForSelector('#nt-library-layer:not([hidden]) .lp__list'); await sleep(300);
      const app = await t.page.evaluate(SBW);
      const bad = [...planner, ...app].filter((x) => x.sbw !== 'none');
      assert.deepEqual(bad, [], view.name + ': obszary z systemowym paskiem');
      assert.ok(planner.length >= 6 && app.length >= 6, 'sprawdzono obszary: planer ' + planner.length + ', mapa ' + app.length);
      await t.context.close();
    });
  }

  // ---------- 2. Wszystkie przewijane panele i okna: mapa główna ----------
  await check('mapa główna 390×600: obszar roboczy, warstwy, wyszukiwarka, legenda, konto, biblioteka — wspólny wskaźnik C+', async () => {
    const t = await setup({ w: 390, h: 600 });
    const p = t.page;
    await h.reveal(p); await sleep(400); // obszar roboczy wysunięty (wcześniej poza ekranem — wskaźnik słusznie ukryty)
    assertRail(await p.evaluate(RAIL, '#nt-workspace-scroll'), 'obszar roboczy');
    await p.evaluate(() => { const s = document.getElementById('nt-workspace-scroll'); s.scrollTop = 120; }); await sleep(300);
    assertRail(await p.evaluate(RAIL, '#nt-workspace-scroll'), 'obszar roboczy przewinięty');
    const panels = [
      ['warstwy mapy', '#open-layers-btn', '#map-layers-sheet'],
      ['legenda', '#nt-legend-open', '#nt-map-legend .nt-legend-body'],
      ['konto', '#nt-account-entry', '#nt-account-dialog']
    ];
    for (const [label, opener, sel] of panels) {
      await h.reveal(p);
      await p.evaluate((o) => document.querySelector(o).click(), opener); await sleep(500);
      const m = await p.evaluate(RAIL, sel);
      assertRail(m, label);
      if (m.overflow) { await p.evaluate((s) => { const n = document.querySelector(s); n.scrollTop = n.scrollHeight; }, sel); await sleep(300); assertRail(await p.evaluate(RAIL, sel), label + ' (koniec)'); }
      await p.keyboard.press('Escape'); await sleep(300);
      await p.evaluate(() => { for (const d of document.querySelectorAll('dialog[open]')) d.close(); document.getElementById('map-layers-sheet').hidden = true; });
    }
    // wyszukiwarka i karta OSM: rejestracja kolumny (bez treści do przewinięcia)
    for (const sel of ['#nt-main-search-panel', '#nt-osm-detail-sheet', '#point-sheet']) assertRail(await p.evaluate(RAIL, sel), sel, { scroll: false });
    // biblioteka: lista kart
    await page_library(p, t);
    await t.context.close();
  });

  async function page_library(p) {
    await h.openPanel(p); await p.waitForSelector('#nt-library-layer:not([hidden]) .lp__list'); await sleep(500);
    const m = await p.evaluate(RAIL, '#nt-library-layer .lp__list');
    assertRail(m, 'biblioteka');
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('#nt-library-layer .lp__list')).maskImage), 'none', 'jedna sygnalizacja (bez własnej maski listy)');
    await p.evaluate(() => document.querySelector('#nt-library-layer .lp__close').click()); await sleep(300);
  }

  // ---------- 3. Wszystkie przewijane panele i okna: planer ----------
  await check('planer 390×600: panel, menu, warstwy, wyszukiwarka, legenda, okna dialogowe — wspólny wskaźnik C+, bez zagnieżdżeń', async () => {
    const t = await setup({ w: 390, h: 600 });
    await t.openAccountEdit();
    const f = t.f();
    const nested = await f.evaluate(() => [...document.querySelectorAll('[data-nt-rail]')].filter((n) => n.parentElement.closest('[data-nt-rail]')).length);
    assert.equal(nested, 0, 'brak zagnieżdżonych wskaźników');
    assert.equal(await f.evaluate(() => getComputedStyle(document.getElementById('nt-detour-warnings')).overflowY), 'visible', 'lista ostrzeżeń bez własnego przewijania');
    await t.closeSheet(); await sleep(300); await t.clickHandle(); await sleep(500);
    assertRail(await f.evaluate(RAIL, '#nt-sheet-scroll'), 'panel planowania');
    const panels = [
      ['menu', '#nt-plan-tools-btn', '#nt-plan-menu-box'],
      ['warstwy', '#nt-plan-layers-btn', '#nt-plan-layers-box'],
      ['wyszukiwarka', '#nt-plan-search-btn', '#nt-plan-search-box']
    ];
    for (const [label, opener, sel] of panels) {
      await f.evaluate((o) => document.querySelector(o).click(), opener); await sleep(400);
      assertRail(await f.evaluate(RAIL, sel), label);
      await f.evaluate(() => window.NTPlannerSearchBridge?.hidePanels?.()); await sleep(200);
    }
    for (const id of ['nt-about-dialog', 'save-dialog', 'route-removal', 'edit-close-dialog', 'nt-library-dialog']) {
      await f.evaluate((i) => document.getElementById(i).showModal(), id); await sleep(300);
      assertRail(await f.evaluate(RAIL, '#' + id), id);
      await f.evaluate((i) => document.getElementById(i).close(), id);
    }
    // stara lista tras (rezerwa) — sekcje przewijane, okno bez własnego wskaźnika
    await f.evaluate(() => { document.getElementById('trips-dialog').showModal(); }); await sleep(300);
    assert.equal(await f.evaluate(() => document.getElementById('trips-dialog').hasAttribute('data-nt-rail')), false);
    for (const sel of ['#nt-local-routes-content', '#nt-account-routes-content']) assertRail(await f.evaluate(RAIL, sel), sel, { scroll: false });
    await f.evaluate(() => document.getElementById('trips-dialog').close());
    assertRail(await f.evaluate(RAIL, '#nt-map-legend .nt-legend-body'), 'legenda', { scroll: false });
    await t.context.close();
  });

  // ---------- 4. Desktop ----------
  for (const view of [{ name: 'Mac 1440', w: 1440, h: 900 }, { name: 'Mac 1440 przy 110%', w: 1309, h: 818 }]) {
    await check(view.name + ': szerokość treści panelu stała przy rozwijaniu i przewijaniu; biblioteka', async () => {
      const t = await setup(view, { mobile: false });
      await t.openAccountEdit();
      const f = t.f();
      // Ten sam stan interfejsu przy różnej wysokości okna (z przewijaniem i bez) i po przewinięciu.
      const sameWidths = (a, b, label) => { for (const [id, w] of Object.entries(b)) if (id in a) assert.ok(Math.abs(a[id] - w) < 0.6, `${view.name} / ${label}: ${id} ${w} ≠ ${a[id]}`); };
      for (const [stateLabel, prep] of [['edycja', null], ['podgląd', () => f.evaluate(() => document.getElementById('toggle-trip-editor').click())]]) {
        if (prep) { await prep(); await sleep(500); }
        await t.page.setViewportSize({ width: view.w, height: view.h }); await sleep(500);
        const tall = await f.evaluate(WIDTHS), mTall = await f.evaluate(RAIL, '#nt-sheet-scroll');
        assertRail(mTall, view.name + ' / ' + stateLabel + ' / wysokie okno');
        await t.page.setViewportSize({ width: view.w, height: 420 }); await sleep(500);
        const low = await f.evaluate(WIDTHS), mLow = await f.evaluate(RAIL, '#nt-sheet-scroll');
        assertRail(mLow, view.name + ' / ' + stateLabel + ' / niskie okno');
        assert.ok(mLow.overflow, 'niskie okno: treść się przewija');
        await f.evaluate(() => { const s = document.getElementById('nt-sheet-scroll'); s.scrollTop = s.scrollHeight; }); await sleep(400);
        const end = await f.evaluate(WIDTHS); assertRail(await f.evaluate(RAIL, '#nt-sheet-scroll'), view.name + ' / ' + stateLabel + ' / koniec');
        sameWidths(tall, low, stateLabel + ' niskie okno'); sameWidths(tall, end, stateLabel + ' przewinięcie');
      }
      await t.page.setViewportSize({ width: view.w, height: view.h }); await sleep(400);
      await f.evaluate(() => document.getElementById('nt-plan-tools-btn').click()); await sleep(300);
      await f.evaluate(() => document.getElementById('nt-plan-my-routes').click());
      await t.page.waitForSelector('#nt-library-layer:not([hidden]) .lp__list'); await sleep(400);
      assertRail(await t.page.evaluate(RAIL, '#nt-library-layer .lp__list'), view.name + ' / biblioteka z planera');
      await t.context.close();
    });
  }

  // ---------- 5. Jedna biblioteka ----------
  await check('biblioteka z planera: menu „Moja biblioteka” i „Moje trasy” otwierają ten sam panel co mapa główna; stare okna zamknięte', async () => {
    const t = await setup({ w: 390, h: 844 });
    await t.openAccountEdit();
    const f = t.f();
    for (const how of ['menu', 'moje-trasy']) {
      // Prawdziwe kliknięcia (fokus przechodzi do ramki planera jak przy stuknięciu palcem).
      let real = true;
      if (how === 'menu') { await f.locator('#nt-plan-tools-btn').click(); await sleep(300); await f.locator('#nt-plan-my-routes').click(); }
      else if (await f.locator('#open-my-trips').isVisible()) await f.locator('#open-my-trips').click();
      else { real = false; await f.evaluate(() => document.getElementById('open-my-trips').click()); }
      await t.page.waitForSelector('#nt-library-layer:not([hidden]) .lp__list');
      const sections = await t.page.evaluate(() => [...document.querySelectorAll('#nt-library-layer .lp__section')].map((s) => s.textContent));
      assert.deepEqual(sections, ['Na koncie', 'Na tym urządzeniu'], how);
      assert.equal(await f.evaluate(() => document.querySelector('#nt-library-dialog[open],#trips-dialog[open]') === null), true, how + ': stare okna zamknięte');
      assert.equal(await t.page.evaluate(() => document.getElementById('nt-integrated-route-overlay').inert), true, how + ': planer nieaktywny pod panelem');
      await t.page.keyboard.press('Escape'); await sleep(400); // zamknięcie klawiaturą
      assert.equal(await t.page.evaluate(() => document.getElementById('nt-library-layer').hidden), true);
      if (real) assert.equal(await t.page.evaluate(() => document.activeElement.id), 'nt-integrated-route-iframe', how + ': fokus wraca do planera');
      if (how === 'menu') assert.equal(await f.evaluate(() => document.activeElement.id), 'nt-plan-tools-btn', 'fokus na przycisku menu');
      assert.equal(await t.page.evaluate(() => document.getElementById('nt-integrated-route-overlay').inert), false, how + ': planer aktywny po zamknięciu');
    }
    await t.context.close();
  });

  await check('biblioteka z planera: otwarcie trasy z konta i z urządzenia, ochrona niezapisanych zmian, zapis na koncie', async () => {
    const t = await setup({ w: 390, h: 844 });
    await t.openAccountEdit();
    const f = t.f();
    // niezapisane zmiany + odmowa → trasa i zmiany zostają
    await f.evaluate(() => document.getElementById('clear-routes').click());
    await t.until((s) => s.dirty === true, 'zmiany');
    await f.evaluate(() => { window.__asked = 0; window.confirm = () => { window.__asked++; return false; }; document.getElementById('open-my-trips').click(); });
    await t.openFromLibrary('Tyresta');
    await sleep(1200);
    let s = await h.plannerState(t.page);
    assert.equal(await f.evaluate(() => window.__asked), 1, 'pytanie o niezapisane zmiany');
    assert.equal(s.routeId, 'acc-1'); assert.equal(s.dirty, true);
    // zgoda → otwiera trasę z konta w podglądzie
    await f.evaluate(() => { window.confirm = () => true; document.getElementById('open-my-trips').click(); });
    await t.openFromLibrary('Tyresta');
    s = await t.until((x) => x.routeId === 'acc-2' && x.preview === true, 'trasa z konta');
    // trasa z urządzenia
    await f.evaluate(() => document.getElementById('open-my-trips').click());
    await t.openFromLibrary('Gnesta pętla lokalna');
    s = await t.until((x) => x.routeId === 'dev-1' && x.source === 'device' && x.preview === true, 'trasa z urządzenia');
    // zapis trasy z urządzenia na koncie z panelu otwartego w planerze
    const archiveBefore = await t.page.evaluate((k) => localStorage.getItem(k), ARCHIVE_KEY);
    await f.evaluate(() => document.getElementById('open-my-trips').click());
    await t.page.waitForSelector('#nt-library-layer:not([hidden]) .lp__action');
    await t.page.locator('#nt-library-layer .lp__action', { hasText: 'Zapisz na koncie' }).first().click();
    await t.page.waitForFunction(() => !!document.querySelector('#nt-library-layer .lp__done'), null, { timeout: 15000 });
    assert.equal(await t.page.evaluate((a) => window.__ntFake.inserts.filter((x) => x.owner === a).length, A.id), 1, 'jeden INSERT');
    assert.equal(await t.page.evaluate((k) => localStorage.getItem(k), ARCHIVE_KEY), archiveBefore, 'kopia lokalna bez zmian');
    await t.page.evaluate(() => document.querySelector('#nt-library-layer .lp__close').click()); await sleep(300);
    assert.equal((await h.plannerState(t.page)).routeId, 'dev-1', 'trasa w planerze bez zmian');
    await t.context.close();
  });

  await check('bez błędów JavaScript i bez połączeń z prawdziwym Supabase', async () => {
    assert.deepEqual(h.errors, [], 'błędy strony: ' + h.errors.join('; '));
    assert.ok(!h.foreign.some((u) => /supabase\.co/.test(u)));
  });

  await browser.close();
  console.log(`UI25-1: ${passed}/${total} PASS`);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
