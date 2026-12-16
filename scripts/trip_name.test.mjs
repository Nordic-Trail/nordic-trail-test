// UI24-1: pola nazwy trasy (budowa, style, obsługa nowych wierszy) — test statyczny uruchamiany w CI (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const M = require('../staging-trips/route-model.js');
const html = fs.readFileSync('staging-account-edit-preview-20261204/planner.html', 'utf8');
const surfaces = fs.readFileSync('library-b4.3/nt-ui-surfaces.css', 'utf8');
const { name100 } = require('./trip_name_checks.cjs');

test('UI24-1 pola nazwy to automatycznie rozszerzane <textarea> z limitem 100 znaków', () => {
  assert.match(html, /<textarea id="trip-name" class="nt-name-field" rows="1" maxlength="100" enterkeyhint="done">Nowa trasa<\/textarea>/);
  assert.match(html, /<textarea id="save-route-name" class="nt-name-field" rows="1" maxlength="100" autocomplete="off" placeholder="[^"]+" required enterkeyhint="go"><\/textarea>/);
  assert.doesNotMatch(html, /<input id="(trip-name|save-route-name)"/);
});

test('UI24-1 te same reguły wyglądu co dotychczasowe pola input (UI23-3)', () => {
  assert.ok(html.includes('input:not([type=checkbox]),select,textarea.nt-name-field{display:block;'));
  assert.ok(html.includes('button:focus-visible,input:focus-visible,select:focus-visible,textarea.nt-name-field:focus-visible{'));
  assert.ok(html.includes('.nt-dialog input,.nt-dialog textarea.nt-name-field{width:100%;'));
  assert.ok(html.includes('#planner-sheet textarea.nt-name-field{text-shadow:none}'));
  assert.ok(html.includes('textarea.nt-name-field{resize:none;overflow:hidden;margin:0}'));
  assert.ok(surfaces.includes('html[data-nt-ui="planner"][data-nt-theme="graphite"] .nt-dialog input,\nhtml[data-nt-ui="planner"][data-nt-theme="graphite"] .nt-dialog textarea.nt-name-field { background: var(--nt-ui-control); color: var(--nt-ui-ink); }'));
});

test('UI24-1 nowy wiersz: blokada klawisza i klawiatury ekranowej, zamiana przy wklejaniu; dopasowanie wysokości', () => {
  assert.ok(html.includes("if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();onEnter();}"));
  assert.ok(html.includes("if(e.inputType==='insertLineBreak'||e.inputType==='insertParagraph'){e.preventDefault();if(!e.isComposing)onEnter();}"), 'kompozycja: bez zatwierdzania/zapisu');
  assert.ok(html.includes("bindNameField(el('trip-name'),()=>el('trip-name').blur());"));
  assert.ok(html.includes("bindNameField(el('save-route-name'),()=>el('save-route-form').querySelector('[type=submit]').click());"));
  assert.ok(html.includes(":trip.name;fitNameField(el('trip-name'));"), 'refresh(): Cofnij, Ponów, otwarcie trasy');
  assert.ok(html.includes("el('save-dialog').showModal();fitNameField(el('save-route-name'));"));
  assert.ok(html.includes('new ResizeObserver('), 'zmiana szerokości panelu');
  // Zatwierdzanie nazwy w trasie bez zmian: jedno zdarzenie change -> modify() -> jeden wpis historii.
  assert.ok(html.includes("el('trip-name').addEventListener('change',()=>{\n if(!busy)modify(()=>M.renameTrip(trip,el('trip-name').value));"));
});

test('UI24-1 model: nowy wiersz nigdy nie trafia do nazwy; 100 znaków z PL/SV/emoji bez zmian', () => {
  assert.equal(M.renameTrip(M.emptyTrip(), 'Gnesta\npętla\r\nÅre').name, 'Gnesta pętla  Åre');
  const s = name100();
  assert.equal(s.length, 100);
  assert.equal(M.renameTrip(M.emptyTrip(), s).name, s);
  assert.equal(M.renameTrip(M.emptyTrip(), s + 'x').name, s, 'model przycina do 100');
});

test('UI24-1 planer w nowej wersji (pamięć podręczna)', () => {
  const index = fs.readFileSync('staging-account-edit-preview-20261204/index.html', 'utf8');
  assert.ok(index.includes('planner.html?theme=graphite&amp;v=20261216-ui24-2'));
});

test('UI24-1.1/1.2 nagłówek: nazwa w jednym wierszu z wielokropkiem, title z pełną nazwą; hierarchia 600/500/400, odstęp 8 px', () => {
  assert.ok(html.includes('#nt-current-route-name{font-size:13.5px;font-weight:500;color:#dce7d7;line-height:1.35;max-width:100%;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'), 'UI24-1.2: nazwa 500');
  assert.ok(html.includes('#planner-sheet #sheet-prompt{max-width:none;text-align:left;font-size:13.5px;line-height:1.35;width:100%;margin:4px 0 0;font-weight:400}'), 'UI24-1.2: informacja 400, odstęp 4 px + gap 4 px = 8 px');
  assert.ok(html.includes("routeName.textContent='Trasa: '+routeTitle;routeName.title=routeTitle;"));
});
