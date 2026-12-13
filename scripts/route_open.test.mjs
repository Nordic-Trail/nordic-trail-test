// Etap 4c: statyczne testy regresyjne bezpośredniego otwierania trasy (planner.html, index.html, library-integration.js).
// Zachowanie w przeglądarce sprawdza scripts/route_open_chromium_check.cjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const DIR = 'staging-account-edit-preview-20261204/';
const planner = fs.readFileSync(DIR + 'planner.html', 'utf8');
const index = fs.readFileSync(DIR + 'index.html', 'utf8');
const integration = fs.readFileSync(DIR + 'library-integration.js', 'utf8');
const fn = (src, name) => {
  const start = src.indexOf(name);
  assert.ok(start >= 0, name);
  const end = src.indexOf('\n}', start);
  return src.slice(start, end + 2);
};

test('podgląd obejmuje trasy z konta i lokalne: każda blokada edycji używa routeReadOnly()', () => {
  assert.match(planner, /function routeReadOnly\(\)\{return accountReadOnly\(\)\|\|localPreview;\}/);
  const uses = planner.match(/accountReadOnly\(\)/g).length;
  assert.equal(uses, 4, 'accountReadOnly() tylko w definicji, w routeReadOnly(), w beginAccountPreviewEdit() i w beginPreviewEdit()');
  assert.ok(planner.match(/routeReadOnly\(\)/g).length >= 20);
  assert.match(fn(planner, 'function clearAccountState'), /localPreview=false/);
  assert.match(planner, /if\(routeReadOnly\(\)\)\{beginPreviewEdit\(\);return;\}/);
});

test('„Edytuj” w podglądzie lokalnym nie przypisuje właściciela', () => {
  const body = fn(planner, 'function beginPreviewEdit');
  assert.match(body, /if\(accountReadOnly\(\)\)return beginAccountPreviewEdit\(\);/);
  assert.match(body, /localPreview=false;editingRouteId=currentRouteId;/);
  assert.doesNotMatch(body, /accountRouteOwner\s*=/);
  assert.doesNotMatch(fn(planner, 'function applyLocalRoute'), /accountRouteOwner\s*=/);
});

test('unieważnianie: zmiana konta, nowa trasa, wybór innej trasy, zamknięcie planera', () => {
  assert.match(planner, /window\.NTAccountRouteSessionChanged=function\(owner\)\{\n accountLibraryRequest\+\+;directOpenRequest\+\+;/);
  assert.match(fn(planner, 'function resetCurrentRoute'), /directOpenRequest\+\+;/);
  assert.match(fn(planner, 'function startNewTrip'), /directOpenRequest\+\+;localPreview=false;/);
  assert.match(fn(planner, 'function loadNamedRoute'), /directOpenRequest\+\+;/);
  assert.match(fn(planner, 'async function openAccountRoute('), /directOpenRequest\+\+;/);
  assert.match(planner, /window\.NTPlannerCancelOpen=function\(\)\{directOpenRequest\+\+;\};/);
  assert.match(fn(index, ' function hidePlanner'), /cancelPlannerOpen\(\);/);
  assert.match(index, /pendingLibrary=false;pendingRoute=null;\n  if\(window\.NTPlannerAccess\?\.allowed\(\)\)return;/);
});

test('kontrola sesji i blokad po pobraniu oraz tuż przed wczytaniem (trasa z konta)', () => {
  const body = fn(planner, 'async function openAccountRouteDirect');
  const fetchAt = body.indexOf('await bridge.getVersioned');
  const confirmAt = body.indexOf('confirm(');
  const applyAt = body.indexOf('applyAccountRoute(');
  const live = [...body.matchAll(/if\(!live\(\)\)return false;/g)].map((m) => m.index);
  const blocked = [...body.matchAll(/directOpenBlocked\(\)/g)].map((m) => m.index);
  assert.ok(fetchAt > 0 && confirmAt > fetchAt && applyAt > confirmAt);
  assert.ok(live.some((i) => i > fetchAt && i < confirmAt) && live.some((i) => i > confirmAt && i < applyAt));
  assert.ok(blocked.some((i) => i > fetchAt && i < confirmAt) && blocked.some((i) => i > confirmAt && i < applyAt));
  assert.ok(body.indexOf('prepareRoute(') < confirmAt, 'walidacja przed pytaniem i przed zmianą stanu');
});

test('trasa lokalna: walidacja, świeży odczyt przed wczytaniem, activeId dopiero po udanym wczytaniu', () => {
  const body = fn(planner, 'function openLocalRoute');
  const prep = body.indexOf('prepareRoute('), ask = body.indexOf('confirm('), fresh = body.indexOf('JSON.stringify(fresh)');
  const apply = body.indexOf('applyLocalRoute('), remember = body.indexOf('rememberActiveRoute(');
  assert.ok(prep > 0 && ask > prep && fresh > ask && apply > fresh && remember > apply);
  const rememberBody = fn(planner, 'function rememberActiveRoute');
  assert.match(rememberBody, /const archive=readArchive\(\);/, 'archiwum czytane tuż przed zapisem');
  assert.match(rememberBody, /\{\.\.\.archive,activeId:id\}/, 'zmieniamy wyłącznie activeId');
  assert.doesNotMatch(fn(planner, 'function loadNamedRoute'), /localStorage\.setItem/);
});

test('pełna walidacja zapisu: id, nazwa, szkice ręczne, dane trasy i geometria', () => {
  const body = fn(planner, 'function prepareRoute');
  for (const part of ['item.id!==expectedId', 'item.name.trim()', 'validManualGaps(item.manualGaps)', 'I.unpack(raw)', 'data.trip.waypoints.length', 'R.displaySegments('])
    assert.ok(body.includes(part), part);
  assert.match(fn(planner, 'function applyAccountRoute'), /removeItem\(WORKING_KEY\)/);
  assert.doesNotMatch(body, /removeItem|setItem|trip=|routes=/, 'walidacja niczego nie zmienia');
});

test('aplikacja przekazuje tylko źródło, ID i właściciela; treść i revision pobiera planer', () => {
  assert.match(integration, /o\.openPlannerRoute\(\{ source: account \? 'account' : 'device', routeId: item\.routeId, owner: account \? s\.owner : null \}\)/);
  const start = index.indexOf('  openRoute(request)'), entry = index.slice(start, index.indexOf('\n  },', start));
  assert.ok(start > 0);
  assert.match(entry, /r\.source==='account'&&\(!owner\|\|r\.owner!==owner\)/);
  assert.doesNotMatch(entry, /item|data|revision/);
});

test('4c v2: surowa geometria sprawdzana przed normalizacją I.unpack(); szkice ręczne muszą dać się odtworzyć', () => {
  const body = fn(planner, 'function prepareRoute');
  const rawAt = body.indexOf('const rawRoutes=raw.routes;'), unpackAt = body.indexOf('I.unpack(raw)'), loopAt = body.indexOf('for(const key of rawKeys)');
  assert.ok(rawAt > 0 && unpackAt > rawAt && loopAt > unpackAt, 'surowe odcinki odczytane przed unpack i porównane po nim');
  assert.match(body, /if\(!after\|\|!before\|\|!Array\.isArray\(before\.points\)\|\|before\.points\.length!==after\.points\.length\|\|before\.km!==after\.km\)throw/);
  assert.match(body, /data\.trip\.waypoints\.length!==raw\.trip\.waypoints\.length/);
  assert.match(body, /for\(const gap of item\.manualGaps\|\|\[\]\)/);
  assert.match(body, /distanceMeters\(point,nearest\)<=GAP_WARNING_METERS\)throw/);
});
