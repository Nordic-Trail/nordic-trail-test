// UI25-1: wspólny wskaźnik przewijania C+ i jedna biblioteka w planerze — kontrole statyczne.
// Uruchomienie: node --test scripts/ui25_1_scroll_rail_library.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const DIR = new URL('../staging-account-edit-preview-20261204/', import.meta.url);
const DOCS = new URL('../docs/staging-account-edit-preview-20261204/', import.meta.url);
const read = (f, base = DIR) => readFileSync(new URL(f, base), 'utf8');
const planner = read('planner.html'), index = read('index.html'), rail = read('scroll-rail.js'), libCss = read('library-integration.css');

test('UI25-1 kopie docs/ identyczne z katalogiem aplikacji', () => {
  for (const f of ['planner.html', 'index.html', 'scroll-rail.js', 'library-integration.css', 'library-integration.js'])
    assert.equal(read(f, DOCS), read(f), f);
});

test('UI25-1 odświeżenie adresów: planer i style biblioteki', () => {
  assert.ok(index.includes('planner.html?theme=graphite&amp;v=20261219-nav01-e2-3-1"'));
  assert.ok(index.includes('library-integration.css?v=20261218-c-plus'));
});

test('UI25-1 stare strzałki i zmienny margines usunięte z obu ekranów', () => {
  for (const [name, html] of [['planner', planner], ['index', index]]) {
    for (const old of ['nt-scroll-edge', 'data-nt-scroll-gutter', 'function scrollDirections', 'padding-inline-end:60px', 'id="nt-scroll-cues-script"'])
      assert.ok(!html.includes(old), name + ': ' + old);
  }
});

test('UI25-1 wspólny moduł podłączony w obu ekranach z listą obszarów', () => {
  const tag = (html) => html.match(/<script id="nt-scroll-rail-script" src="scroll-rail\.js\?v=20261218-ui25-1-2" data-selector="([^"]+)"><\/script>/);
  const p = tag(planner), i = tag(index);
  assert.ok(p && i);
  assert.deepEqual(p[1].split(','), ['#nt-sheet-scroll', '.nt-trips-content', '.nt-map-tool-panel', '.nt-osm-detail-sheet', '.nt-legend-body', 'dialog']);
  assert.deepEqual(i[1].split(','), ['#nt-workspace-scroll', '.point-sheet', '.nt-layers-sheet', '.nt-osm-detail-sheet', '.nt-map-search-panel', '.nt-legend-body', 'dialog', '#nt-library-layer .lp__list']);
});

test('UI25-1 moduł C+: stała kolumna 18 px, wskaźniki bez obsługi dotyku, bez zagnieżdżeń, bez sieci i pamięci', () => {
  assert.match(rail, /const RAIL = 18, FADE = 22/);
  assert.match(rail, /\[data-nt-rail\]\{padding-inline-end:calc\(var\(--nt-rail-base,0px\) \+ ' \+ RAIL \+ 'px\)!important;scrollbar-width:none!important\}/);
  assert.match(rail, /\.nt-rail\{position:fixed;[^}]*pointer-events:none/);
  assert.match(rail, /\.nt-rail-fade\{position:fixed;[^}]*pointer-events:none/);
  assert.match(rail, /const nested = !!node\.parentElement && !!node\.parentElement\.closest\('\[data-nt-rail\]'\);/);
  assert.match(rail, /e\.up\.hidden = !\(roomy && canUp\); e\.down\.hidden = !\(roomy && canDown\);/);
  assert.match(rail, /if \(canDown\) \{/);
  assert.match(rail, /if \(max <= MIN_SCROLL \|\| bottom - top < 40 \|\| rect\.width < 48\) \{ hide\(e\); return; \}/);
  const code = rail.replace(/\/\*[^]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  for (const banned of ['localStorage', 'sessionStorage', 'fetch(', 'XMLHttpRequest', 'addEventListener(\'click\'', 'addEventListener(\'pointerdown\'', 'addEventListener(\'touchstart\'', 'preventDefault'])
    assert.ok(!code.includes(banned), banned);
});

test('UI25-1 zagnieżdżona lista ostrzeżeń bez własnego przewijania; biblioteka bez własnej maski krawędzi', () => {
  assert.ok(planner.includes('#nt-detour-warnings{display:grid;gap:6px;margin:6px 0}'));
  assert.ok(!/#nt-detour-warnings\{[^}]*max-height/.test(planner));
  assert.match(libCss, /#nt-library-layer \.lp__list \{ -webkit-mask-image: none; mask-image: none; \}/);
});

test('UI25-1 jedna biblioteka: planer otwiera panel aplikacji, stare okna tylko jako rezerwa', () => {
  assert.match(index, /window\.NTPlannerLibraryPanel=Object\.freeze\(\{\n    available:\(\)=>!!libraryUi,\n    open:\(\)=>!!libraryUi&&libraryUi\.open\(\)\n  \}\);/);
  assert.ok(planner.includes("get('nt-plan-my-routes').addEventListener('click',()=>{hidePanels();window.NTPlannerSearchBridge?.closeTools?.();if(!window.NTOpenSharedLibrary(get('nt-plan-tools-btn')))get('nt-library-dialog').showModal();});"));
  assert.ok(planner.includes("el('open-my-trips').addEventListener('click',()=>{if(!window.NTOpenSharedLibrary(el('open-my-trips')))showMyRoutes();});"));
  assert.match(planner, /window\.NTOpenSharedLibrary=function\(returnTo\)\{[^]*?api\.open\(\);\n return true;\n\};/);
  // otwieranie tras nadal przez sprawdzoną ścieżkę planera
  assert.ok(planner.includes('window.NTPlannerOpenRoute=function(request){'));
  assert.ok(planner.includes("if(hasWorkingChanges()&&!confirm('Otworzyć trasę z konta? Niezapisane zmiany zostaną odrzucone.'))return false;"));
});

test('UI25-1.1 pozycjonowanie: pokazanie przed pomiarem, brak korekty dla elementu bez układu', () => {
  assert.match(rail, /function place\(el, left, top\) \{\n    el\.style\.left = left \+ 'px'; el\.style\.top = top \+ 'px';\n    if \(el\.hidden \|\| !el\.getClientRects\(\)\.length\) return;/);
  const i = rail.indexOf("if (e.rail.hidden) e.rail.hidden = false;\n    place(e.rail, right - RAIL, top);");
  assert.ok(i > 0, 'wskaźnik pokazany bezpośrednio przed place()');
  assert.equal(rail.match(/e\.rail\.hidden = false/g).length, 1, 'jedno miejsce pokazania wskaźnika');
  assert.ok(rail.indexOf('if (e.fade.hidden) e.fade.hidden = false;') < rail.indexOf('place(e.fade, left, bottom - FADE);'), 'wygaszenie pokazane przed place()');
});

test('UI25-1.2 brak konfliktu: #nt-sheet-scroll bez scrollbar-width; moduł z !important', () => {
  for (const rule of planner.match(/#nt-sheet-scroll\{[^}]*\}/g)) assert.ok(!/scrollbar-width/.test(rule), rule);
  assert.match(rail, /scrollbar-width:none!important\}/);
  assert.match(rail, /\[data-nt-rail\]::-webkit-scrollbar\{display:none!important;width:0!important;height:0!important\}/);
});
