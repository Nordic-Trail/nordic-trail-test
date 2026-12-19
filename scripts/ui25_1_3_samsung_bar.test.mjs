// UI25-1.3: dokument główny przy otwartym planerze nie jest dłuższy niż ekran + tryb diagnostyczny ?ntdiag=scroll.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const A = 'staging-account-edit-preview-20261204/';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const index = read(A + 'index.html'), diag = read(A + 'scroll-diag.js');

test('UI25-1.3 obie kopie identyczne', () => {
  for (const f of ['index.html', 'scroll-diag.js', 'planner.html', 'scroll-rail.js']) assert.equal(read('docs/' + A + f), read(A + f), f);
});

test('UI25-1.3 planer i moduł C+ bez zmian (wersje UI25-1.2)', () => {
  assert.ok(index.includes('planner.html?theme=graphite&amp;v=20261219-nav01-e2-3-1"'));
  assert.ok(index.includes('scroll-rail.js?v=20261218-ui25-1-2"'));
});

test('UI25-1.3 reguła: html przejmuje overflow, body o wysokości ekranu przycina treść', () => {
  assert.match(index, /html\.nt-planner-open:not\(\.nt-diag-nolock\)\{overflow:hidden!important;height:100%!important\}/);
  assert.match(index, /html\.nt-planner-open:not\(\.nt-diag-nolock\) body\{box-sizing:border-box!important;height:100%!important;overflow:hidden!important\}/);
});

test('UI25-1.3 showPlanner zapamiętuje przewinięcie i włącza blokadę; hidePlanner zdejmuje i przywraca', () => {
  const show = index.slice(index.indexOf(' function showPlanner('), index.indexOf(' function hidePlanner('));
  const hide = index.slice(index.indexOf(' function hidePlanner('), index.indexOf("open.addEventListener('click',()=>showPlanner())"));
  assert.ok(show.indexOf('rootScrollY=window.scrollY') >= 0 && show.indexOf('rootScrollY=window.scrollY') < show.indexOf("classList.add('nt-planner-open')"), 'zapis przed blokadą');
  const hidden = hide.indexOf('overlay.hidden=true'), rm = hide.indexOf("classList.remove('nt-planner-open')"), back = hide.indexOf('window.scrollTo({left:rootScrollX,top:rootScrollY');
  assert.ok(hide.indexOf('prepareClose()') < hidden && hidden < rm && rm < back, 'zdjęcie po faktycznym zamknięciu, potem przywrócenie');
  assert.ok(back < hide.indexOf('NTMainViewport?.apply(view)'), 'przywrócenie przed widokiem mapy i fokusem');
});

test('UI25-1.3 diagnostyka ładowana wyłącznie z ?ntdiag=scroll', () => {
  const refs = index.match(/scroll-diag\.js/g) || [];
  assert.equal(refs.length, 1);
  assert.match(index, /if\(\/\[\?&\]ntdiag=scroll\(\?:&\|\$\)\/\.test\(location\.search\)\)\{const s=document\.createElement\('script'\);s\.src='scroll-diag\.js\?v=20261218-ui25-1-3'/);
});

test('UI25-1.3 diagnostyka: bez sieci, pamięci i logów; HUD bez przechwytywania dotyku', () => {
  for (const bad of [/fetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /WebSocket/, /localStorage/, /sessionStorage/, /indexedDB/, /console\.(log|info|warn|error)/, /document\.cookie/]) assert.doesNotMatch(diag.replace(/\/\*[\s\S]*?\*\//, ''), bad);
  assert.match(diag, /pointer-events:none/);
  assert.match(diag, /passive:\s*true/);
});
