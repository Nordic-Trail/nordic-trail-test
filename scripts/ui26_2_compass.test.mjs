// UI26-2: kompas — kontrola statyczna (igła identyczna z bazą 748ae23, tarcza, litera N, warstwa obrotu, kopia docs/).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = 'staging-account-edit-preview-20261204';
const read = (...p) => fs.readFileSync(path.join(here, '..', ...p), 'utf8');
const index = read(APP, 'index.html');
const BASE_POINTER = "  <g id=\"nt-pointer\" stroke-linejoin=\"round\">\n   <path d=\"M8 0.6 15.5 8 13.3 10.1 10 7.1 11.6 18 8 39.4 4.4 18 6 7.1 2.7 10.1 .5 8Z\" fill=\"#fff\" stroke=\"#252934\" stroke-width=\"1.1\"/>\n   <path d=\"M8 1.2 15 8 13.3 9.5 9.4 6 11.1 18H4.9L6.6 6 2.7 9.5 1 8Z\" fill=\"url(#nt-red)\"/>\n   <path d=\"M8 1.2V4L1 8Z\" fill=\"#ffb0ac\"/>\n   <path d=\"M8 4 9.4 6 11.1 18H8Z\" fill=\"#ae070a\"/>\n   <path d=\"M8 18H11L8 36Z\" fill=\"#dde2e8\"/>\n   <circle cx=\"8\" cy=\"18\" r=\"2.8\" fill=\"url(#nt-silver)\" stroke=\"#252934\" stroke-width=\".65\"/>\n  </g>";
const BASE_RED = "  <linearGradient id=\"nt-red\" x2=\"0\" y2=\"1\"><stop stop-color=\"#ff7070\"/><stop offset=\".4\" stop-color=\"#ff3038\"/><stop offset=\"1\" stop-color=\"#c00\"/></linearGradient>";
const BASE_SILVER = "  <linearGradient id=\"nt-silver\" x2=\".4\" y2=\"1\"><stop stop-color=\"#fff\"/><stop offset=\".48\" stop-color=\"#a7afb4\"/><stop offset=\".8\" stop-color=\"#fafafa\"/><stop offset=\"1\" stop-color=\"#929da3\"/></linearGradient>";

test('igła runiczna: symbol #nt-pointer i jego gradienty identyczne z bazą 748ae23', () => {
  assert.ok(index.includes(BASE_POINTER), 'geometria i kolory igły bez zmian');
  assert.ok(index.includes(BASE_RED) && index.includes(BASE_SILVER));
  assert.equal((index.match(/<svg class="nt-north-needle" viewBox="0 0 16 40" aria-hidden="true"><use href="#nt-pointer"\/><\/svg>/g) || []).length, 2);
});

test('tarcza: idealne koło #F2F5EF (92%), podwójne grafitowe obramowanie, bez podziałki; stara tarcza usunięta', () => {
  const dial = index.match(/<g id="nt-dial">([\s\S]*?)<\/g>/)[1];
  assert.ok(dial.includes('<circle cx="28" cy="28" r="27.5" fill="#F2F5EF" fill-opacity=".92"/>'));
  assert.ok(dial.includes('<circle cx="28" cy="28" r="27.5" fill="none" stroke="#3b4347" stroke-width="1"/>'));
  assert.ok(dial.includes('<circle cx="28" cy="28" r="24.9" fill="none" stroke="#3b4347" stroke-width=".8"/>'));
  assert.equal((dial.match(/<circle/g) || []).length, 3);
  assert.ok(!/dasharray|<text|<path/.test(dial), 'bez podziałki i oznaczeń');
  assert.ok(!index.includes('nt-graphite'), 'gradient starej tarczy usunięty i nieużywany');
  assert.ok(/\.nt-north \.nt-north-face\{display:block;filter:drop-shadow\(0 1\.5px 2px rgba\(0,0,0,\.35\)\)\}/.test(index), 'cień tarczy');
});

test('litera N: jasna szałwia #DFEBD8, grafitowy kontur, cień; nad tarczą w warstwie obrotu, domyślnie pionowa', () => {
  const letter = '<svg class="nt-north-letter" viewBox="0 0 8 10" aria-hidden="true"><path d="M.45 .6 5.5 5.2V1.8L7.55 .4V9.6L2.5 5v3L.45 9.4Z" fill="#DFEBD8" stroke="#2f363a" stroke-width=".6" stroke-linejoin="round"/></svg>';
  assert.equal(index.split(letter).length - 1, 2, 'oba kompasy');
  assert.ok(index.includes('top:calc(-1 * (var(--nt-n-gap) + var(--nt-n-h)))'), 'N poza kołem');
  assert.ok(index.includes('transform:rotate(calc(-1 * var(--nt-n-upright,1) * var(--nt-bearing,0deg)))'), 'pionowa litera przy obrocie');
  assert.ok(index.includes('filter:drop-shadow(0 1px 1.2px rgba(0,0,0,.45))'));
});

test('warstwa obrotu: igła i N w .nt-north-rotor, tarcza poza nią; --nt-bearing tylko z NTPlannerCompass (NAV-02B.1)', () => {
  const rotor = /<span class="nt-north-rotor" aria-hidden="true">\n  <svg class="nt-north-needle"[^\n]*\n  <svg class="nt-north-letter"[^\n]*\n <\/span>/g;
  assert.equal((index.match(rotor) || []).length, 2);
  assert.ok(index.includes('.nt-north .nt-north-rotor{display:block;transform:rotate(var(--nt-bearing,0deg));transform-origin:50% 50%}'));
  assert.ok(!/--nt-bearing\s*:/.test(index), 'brak stałego obrotu w stylach');
  assert.equal((index.match(/setProperty\('--nt-bearing'/g) || []).length, 1, 'jedno miejsce ustawiania: kompas planera');
  assert.ok(index.includes('pointer-events:none'), 'kompas nie przechwytuje dotyku');
});

test('wymiary i oś: telefon 46 px / oś 48, komputer 56 px / oś 56 (zapas na pełny obrót N)', () => {
  assert.ok(index.includes('.nt-north{--nt-dial:46px;--nt-n-w:12px;--nt-n-h:15px;--nt-n-gap:4px;--nt-c-gap:14px;--nt-axis:48px;--nt-needle-w:13px;--nt-needle-h:32px;--nt-pivot-y:14.4px;--nt-host-left:10px;'));
  assert.ok(index.includes('.nt-north{--nt-dial:56px;--nt-n-w:14px;--nt-n-h:17.5px;--nt-c-gap:18px;--nt-axis:56px;--nt-needle-w:16px;--nt-needle-h:40px;--nt-pivot-y:18px}'));
  assert.ok(index.includes('@media(min-width:801px) and (hover:hover) and (pointer:fine){'), 'wariant komputerowy jak dotąd');
});

test('kopia docs/ identyczna', () => { assert.equal(read('docs', APP, 'index.html'), index); });
