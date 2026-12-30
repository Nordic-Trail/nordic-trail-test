// UI26-1.1 + UI26-1.2 + UI26-1.3: ponowne otwarcie panelu po „Pokaż na mapie” — kontrola statyczna kodu, logiki poziomów i kopii docs/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = 'staging-account-edit-preview-20261204';
const read = (...p) => fs.readFileSync(path.join(here, '..', ...p), 'utf8');
const planner = read(APP, 'planner.html');
const fn = (name) => { const i = planner.indexOf('function ' + name + '('); assert.ok(i >= 0, name); return planner.slice(i, planner.indexOf('\n}\n', i) + 2); };

test('nextSheetLevel: closed → expanded tylko z flagą bezpośredniego otwarcia i gdy jest co pokazać; reszta bez zmian', () => {
  const next = vm.runInNewContext(fn('nextSheetLevel') + ';nextSheetLevel');
  assert.equal(next('closed', true), 'compact');
  assert.equal(next('closed', true, false), 'compact');
  assert.equal(next('closed', true, true), 'expanded');
  assert.equal(next('closed', false, true), 'compact');
  assert.equal(next('compact', true, true), 'expanded');
  assert.equal(next('compact', false, true), 'closed');
  assert.equal(next('expanded', true, true), 'compact');
  assert.equal(next('expanded', false, true), 'closed');
});

test('tryb edycji: nie podgląd; zapamiętane miejsce unieważniane przy zmianie trasy/konta, podglądzie i każdym otwarciu', () => {
  assert.match(fn('routeEditActive'), /!routeReadOnly\(\)&&\(accountEditing\|\|!el\('trip-edit-section'\)\.hidden\)/);
  const t = fn('showPointReturnTarget');
  for (const s of ['r.epoch!==accountEpoch', 'r.key!==routeGeometryKey()', 'routeReadOnly()', "dataset.sheet!=='closed'"]) assert.ok(t.includes(s), s);
  assert.ok(fn('setSheet').includes("if(level!=='closed')showPointReturn=null;"));
});

test('przywracanie: ręczny dotyk/przewinięcie zawartości anuluje; przewijany jest tylko kontener panelu', () => {
  const r = fn('restoreShowPointReturn');
  assert.ok(r.includes("['pointerdown','touchstart','wheel','keydown']"));
  assert.ok(r.includes('box.addEventListener(e,cancel'));
  assert.ok(!/scrollIntoView|scrollingElement|window\.scroll/.test(r), 'bez przewijania dokumentu');
  assert.ok(r.includes("el('point-list-section').open=true"));
});

test('showPoint: telefon zapamiętuje miejsce; komputer i nawigacja bez zmian', () => {
  const s = fn('showPoint');
  assert.ok(s.includes("if(window.matchMedia('(max-width:800px)').matches)rememberShowPointReturn(id,listScroll);"));
  assert.ok(s.indexOf('listScroll=') < s.indexOf("setSheet('closed')"), 'pozycja odczytana przed zamknięciem');
});

test('wersja adresu planera i identyczne kopie docs/', () => {
  assert.ok(read(APP, 'index.html').includes('planner.html?theme=graphite&amp;v=20261230-roadcheck01'));
  for (const f of ['planner.html', 'index.html']) assert.equal(read('docs', APP, f), read(APP, f), f);
});

test('UI26-1.2: nieudany gest otwierania oddaje zapis tylko przy niezmienionym koncie, trasie i trybie edycji; anuluje przywracanie', () => {
  const a = fn('abandonGestureReturn');
  assert.ok(a.indexOf('ctx.restore.cancel()') < a.indexOf('showPointReturn=r'), 'najpierw anulowanie');
  for (const c of ['showPointReturnCurrent(r,ctx.edit)', "el('point-list-section').open=ctx.open", 'syncSheetHandle()']) assert.ok(a.includes(c), c);
  assert.ok(fn('restoreShowPointReturn').includes('return {token,apply,cancel}'));
  assert.ok(!planner.includes('gestureRestore'), 'stary uchwyt gestu usunięty');
  assert.ok(planner.includes("if(sheet.dataset.sheet==='closed')abandonGestureReturn(ctx);"));
  assert.ok(planner.includes('gestureCtx=null'), 'kontekst gestu zawsze zerowany');
});

test('UI26-1.3: wspólna walidacja aktualności; każde opóźnione apply() sprawdza ją przed przewinięciem i anuluje', () => {
  const v = fn('showPointReturnCurrent');
  for (const c of ['r.epoch===accountEpoch', 'r.key===routeGeometryKey()', '!routeReadOnly()', 'routeEditActive()===edit', 'trip.waypoints.some(p=>p.id===r.id)']) assert.ok(v.includes(c), c);
  const r = fn('restoreShowPointReturn');
  assert.ok(r.includes('const edit=routeEditActive()'), 'tryb edycji z chwili startu');
  const guard = r.indexOf('if(!showPointReturnCurrent(r,edit)){cancel();return;}');
  assert.ok(guard > 0 && guard < r.indexOf('box.scrollTop=r.scroll'), 'walidacja przed przewinięciem');
  assert.equal((planner.match(/showPointReturnCurrent\(/g) || []).length, 3, 'definicja + apply + abandonGestureReturn');
});
