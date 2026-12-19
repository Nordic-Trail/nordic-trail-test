// UI24-5: pełne etykiety przycisków planera w wąskich rzędach (Mac 110%, panel z marginesem strzałek, telefon).
// Testy statyczne (bez przeglądarki). Układ w Chromium: scripts/ui24_5_labels_chromium_check.cjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const path = 'staging-account-edit-preview-20261204/planner.html';
const html = fs.readFileSync(path, 'utf8');
const index = fs.readFileSync('staging-account-edit-preview-20261204/index.html', 'utf8');
const start = html.indexOf('/* UI24-5:'), end = html.indexOf('#planner-sheet #start-pick{display:none!important}', start);
const block = html.slice(start, end);

test('UI24-5 zgodność z Pages (planner i index)', () => {
  assert.equal(html, fs.readFileSync('docs/' + path, 'utf8'));
  assert.equal(index, fs.readFileSync('docs/staging-account-edit-preview-20261204/index.html', 'utf8'));
});
test('UI24-5 odświeżenie adresu planera', () => assert.ok(index.includes('planner.html?theme=graphite&amp;v=20261219-nav01-e2-3-1"')));
test('UI24-5 reguły zależne od szerokości rzędu', () => {
  assert.ok(start > 0 && end > start);
  assert.match(block, /#planner-sheet #nt-context-files,#planner-sheet #nt-context-history\{container-type:inline-size\}/);
  assert.match(block, /@container \(max-width:259px\)\{\s*#planner-sheet:not\(\[data-account-preview="true"\]\) \.nt-quick-files button\{flex-direction:column;/);
  assert.match(block, /@media\(max-width:800px\)\{@container \(max-width:289px\)\{\s*#planner-sheet \.quick-history #quick-undo,#planner-sheet \.quick-history #quick-redo\{flex-direction:column;/);
});
test('UI24-5 bez zmiany czcionki, kolorów, ukrywania i przycinania', () => {
  assert.doesNotMatch(block, /font-size|font:|color|background|border|opacity|display:none|visibility|overflow:hidden|text-overflow|nowrap|transform|transition/);
  // dotychczasowe rozmiary czcionek przycisków pozostają bez zmian
  assert.ok(html.includes('#planner-sheet .nt-quick-files button{display:flex;align-items:center;justify-content:center;gap:4px;min-width:0;min-height:44px;width:100%;padding:5px 2px;font-size:12.5px}'));
  assert.ok(html.includes(' .quick-history button{min-width:0;min-height:44px;padding:5px 3px;font-size:12.5px;display:flex;align-items:center;justify-content:center;gap:3px}'));
  assert.ok(html.includes(' #planner-sheet .quick-actions button,#planner-sheet .quick-history button{min-width:0;min-height:44px;padding:5px 2px;font-size:12.5px;white-space:normal}'));
});
test('UI24-5 tylko CSS: logika UI24-4 bez zmian', () => {
  const body = html.slice(html.indexOf('function updatePlannerSections('), html.indexOf('function updateQuick(){'));
  assert.ok(body.includes("el('cancel-pick').hidden=!(count>0&&choosing&&(kind==='stop'||kind==='insert'));"));
  assert.ok(html.includes("b.querySelector('span').textContent=routeReadOnly()?'Edytuj':active?'Zamknij edycję':'Edycja';"));
});
