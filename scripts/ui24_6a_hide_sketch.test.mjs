// UI24-6A: „Przywróć szkic trasy” ukryte w interfejsie do czasu map offline. Mechanizm szkicu pozostaje.
// Testy statyczne (bez przeglądarki).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const path = 'staging-account-edit-preview-20261204/planner.html';
const html = fs.readFileSync(path, 'utf8');
const index = fs.readFileSync('staging-account-edit-preview-20261204/index.html', 'utf8');

test('UI24-6A zgodność z Pages (planner i index)', () => {
  assert.equal(html, fs.readFileSync('docs/' + path, 'utf8'));
  assert.equal(index, fs.readFileSync('docs/staging-account-edit-preview-20261204/index.html', 'utf8'));
});
test('UI24-6A sekcja zawsze ukryta, w jednym miejscu', () => {
  const update = html.slice(html.indexOf('function updateQuick(){'), html.indexOf('function updateQuick(){') + 6000);
  assert.ok(update.includes("el('advanced-route').hidden=true;"));
  assert.doesNotMatch(html, /el\('advanced-route'\)\.hidden=!/);
  assert.equal((html.match(/el\('advanced-route'\)\.hidden=/g) || []).length, 1);
  assert.match(html, /<details class="card nt-accordion" id="advanced-route" hidden>/);
});
test('UI24-6A mechanizm szkicu pozostaje w kodzie', () => {
  assert.match(html, /<button type="button" id="clear-routes" class="secondary">Wróć do szkicu<\/button>/);
  assert.ok(html.includes("el('clear-routes').addEventListener('click',()=>{"));
  assert.ok(html.includes("if(!confirm('Przywrócić szkic? Wyznaczone odcinki znikną z bieżącej edycji.'))return;"));
  assert.ok(html.includes("routeStatus('Przywrócono szkic. Zapisana trasa pozostała bez zmian.');"));
});
test('UI24-6A obsługa braku internetu i błędów wyznaczania bez zmian', () => {
  for (const text of [
    "routeStatus('Brak internetu. Zachowano szkic do późniejszego przeliczenia.',true)",
    "routeStatus('Wykorzystano limit zapytań w tej sesji testowej. Nieobliczone odcinki pozostają szkicem.',true)",
    "routeStatus('Trasa pozostaje szkicem. Obliczenia online możesz włączyć w „O aplikacji”.',true)",
    "error instanceof TypeError?'Błąd połączenia lub CORS.'"
  ]) assert.ok(html.includes(text), text);
});
test('UI24-6A odświeżenie adresu planera', () => assert.ok(index.includes('planner.html?theme=graphite&amp;v=20261218-nav01-e2-2-2"')));
