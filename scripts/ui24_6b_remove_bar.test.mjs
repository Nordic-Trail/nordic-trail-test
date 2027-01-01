// UI24-6B: stały pasek usuwania i „Zamknij edycję” wracające do podglądu — kontrole statyczne.
// Uruchomienie: node --test scripts/ui24_6b_remove_bar.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const DIR = new URL('../staging-account-edit-preview-20261204/', import.meta.url);
const DOCS = new URL('../docs/staging-account-edit-preview-20261204/', import.meta.url);
const planner = readFileSync(new URL('planner.html', DIR), 'utf8');
const index = readFileSync(new URL('index.html', DIR), 'utf8');
const remover = readFileSync(new URL('account-route-remove.js', DIR), 'utf8');

test('UI24-6B odświeżenie adresu planera', () => assert.ok(index.includes('planner.html?theme=graphite&amp;v=20261231-roadcheck03"')));

test('UI24-6B kopia docs/ identyczna z katalogiem aplikacji', () => {
  for (const f of ['planner.html', 'index.html', 'account-route-remove.js'])
    assert.equal(readFileSync(new URL(f, DOCS), 'utf8'), readFileSync(new URL(f, DIR), 'utf8'), f);
});

test('UI24-6B pasek jest ostatnim elementem panelu, poza przewijaną treścią', () => {
  assert.match(planner, /<\/div><\/div><div id="nt-route-remove-bar" role="group" aria-label="Usuwanie trasy" hidden><button id="quick-delete-route"[^]*?<button id="quick-remove-account"[^]*?<\/button><\/div><\/div><\/main>/);
  const chrome = planner.slice(planner.indexOf('<div class="sheet-chrome">'), planner.indexOf('<div id="sheet-more">'));
  assert.ok(!chrome.includes('quick-delete-route') && !chrome.includes('quick-remove-account'));
  assert.equal(planner.match(/id="quick-delete-route"/g).length, 1);
  assert.equal(planner.match(/id="quick-remove-account"/g).length, 1);
});

test('UI24-6B widoczność: oba przyciski dla trasy z konta także w edycji', () => {
  assert.ok(planner.includes("removeAccount.hidden=!(accountRouteOwner&&currentRouteId&&accountRevision);"));
  assert.ok(!planner.includes('removeAccount.hidden=!(preview&&'));
  assert.ok(planner.includes("const mapRemovable=complete||!!currentRouteId;"));
  assert.ok(planner.includes("el('quick-delete-route').hidden=!mapRemovable;"));
});

test('UI24-6B Usuń z konta: bez wymogu podglądu, z ostrzeżeniem i zabezpieczeniami', () => {
  const h = planner.slice(planner.indexOf("el('quick-remove-account').addEventListener"), planner.indexOf('async function clearCurrentRoute'));
  assert.ok(!h.includes('routeReadOnly()'));
  assert.match(h, /accountContextValid\(epoch,owner\)&&currentRouteId===id&&revision===accountRevision/);
  assert.match(h, /planFingerprint\(\)===plan/);
  assert.match(h, /Masz niezapisane zmiany tej trasy\. Po usunięciu z konta przepadną\./);
  assert.match(h, /na wszystkich urządzeniach/);
  assert.match(h, /if\(!valid\(\)\|\|result\.status==='cancelled'\)return;/);
  assert.match(h, /NTPreviewRemoval\.remove\(id,owner,revision,valid,/);
});

test('UI24-6B mechanizm usuwania z konta bez zmian (revision, owner, sesja, archiwum tylko do odczytu)', () => {
  assert.match(remover, /library\.remove\(owner, routeId, saved\.revision\)/);
  assert.match(remover, /saved\.revision !== preview\.revision/);
  assert.ok(!/localStorage|setItem/.test(remover.replace(/\/\*[^]*?\*\//g, '')));
  assert.match(index, /librarySessionState\(\)\.owner!==owner\|\|!valid\(\)/);
});

test('UI24-6B Zamknij edycję: podgląd bez zmian, okno przy zmianach, etykiety', () => {
  assert.match(planner, /<dialog id="edit-close-dialog"[^]*?id="edit-close-save"[^]*?id="edit-close-discard"[^]*?id="edit-close-continue" autofocus/);
  assert.ok(planner.includes("save.textContent=accountRouteOwner?'Zapisz i zamknij':'Zapisz na koncie i zamknij';"));
  assert.ok(planner.includes("if(!hasWorkingChanges()){enterRoutePreview();return;}"));
  assert.ok(planner.includes("if(!el('trip-edit-section').hidden&&canReturnToPreview()){requestCloseEditing();return;}"));
  for (const id of ['route-removal', 'edit-close-dialog']) assert.ok(planner.includes("'" + id + "'"));
});

test('UI24-6B każda ścieżka anulowania zapisu kasuje flagę zamknięcia', () => {
  for (const s of ["function saveProblem(text){\n exitAfterSave=false;closeEditAfterSave=false;",
    "el('save-route-back').addEventListener('click',()=>{exitAfterSave=false;closeEditAfterSave=false;",
    "el('save-dialog').addEventListener('cancel',()=>{exitAfterSave=false;closeEditAfterSave=false;});",
    "el('account-conflict-cancel').addEventListener('click',()=>{if(!accountSaving){exitAfterSave=false;closeEditAfterSave=false;"]) assert.ok(planner.includes(s), s);
});

test('UI24-6B styl: zatwierdzona czcionka, czerwony tylko „Usuń z konta”, pasek znika przy zamkniętym panelu', () => {
  const css = planner.slice(planner.indexOf('<style id="nt-ui24-6b-remove-bar">'), planner.indexOf('<style id="nt-subtle-typography">'));
  assert.match(css, /font-size:12\.5px/);
  assert.ok(!/#713e40|background:#7/.test(css), 'kolor czerwony pochodzi z istniejącej reguły');
  assert.match(css, /\[data-sheet="closed"\] #nt-route-remove-bar\{display:none!important\}/);
  assert.match(planner, /#planner-sheet #quick-remove-account,#route-removal \.danger\{background:#713e40/);
});

test('UI24-6B bez zmian w szkicu, routingu i GPX', () => {
  assert.ok(planner.includes("el('advanced-route').hidden=true;"));
  assert.ok(planner.includes("el('clear-routes').addEventListener('click',()=>{"));
  assert.ok(planner.includes('MAX_SEGMENTS'));
});

test('UI24-6B.1 potwierdzenie pokazuje nazwę zapisaną na koncie, a przy różnicy nazwę roboczą i ostrzeżenie', () => {
  const h = planner.slice(planner.indexOf("el('quick-remove-account').addEventListener"), planner.indexOf('async function clearCurrentRoute'));
  assert.match(h, /const savedName=typeof accountOriginal\?\.name==='string'&&accountOriginal\.name\?accountOriginal\.name:trip\.name;/);
  assert.match(h, /const workingName=trip\.name,renamed=workingName!==savedName;/);
  assert.ok(h.includes("'„'+savedName+'”'+(renamed?'\\nNazwa robocza (niezapisana): „'+workingName+'”':'')"));
  assert.ok(h.includes("(dirty||renamed?'\\n\\nMasz niezapisane zmiany tej trasy. Po usunięciu z konta przepadną.':'')"));
  assert.ok(!h.includes("'„'+trip.name+'”"), 'nagłówek nie używa nazwy roboczej');
});
