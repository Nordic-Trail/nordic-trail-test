// NAV-01 / E2.2: kontrola statyczna integracji nawigacji z planerem (bez przeglądarki).
// Uruchomienie: node --test scripts/nav01_e2_2.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const APP = '../staging-account-edit-preview-20261204/';
const read = (f, base = APP) => readFileSync(new URL(base + f, import.meta.url), 'utf8');
const planner = read('planner.html'), index = read('index.html'), css = read('nav-ui.css');
const navBlock = planner.slice(planner.indexOf('// ---------- NAV-01 E2.2: nawigacja po zapisanej trasie'), planner.indexOf('refresh();fit();updateQuick();offerWorkingRecovery();'));

test('planer wczytuje silnik, teksty, kontroler i style nawigacji (z wersją zasobów)', () => {
  for (const f of ['nav-core.js', 'nav-texts.js', 'nav-ui.js']) assert.ok(planner.includes('<script src="./' + f + '?v=' + (f === 'nav-texts.js' ? '20261221-nav02a2' : f === 'nav-ui.js' ? '20261225-nav02c' : '20261218-nav01-e2-2-2') + '"></script>'), f); // NAV-01 P1: nowe teksty
  assert.ok(planner.includes('<link rel="stylesheet" href="./nav-ui.css?v=20261227-roadref01">'));
  assert.ok(index.includes('planner.html?theme=graphite&amp;v=20261231-roadcheck03"'));
});
test('ramka planera: allow="geolocation"; pozostałe atrybuty bez zmian', () => {
  assert.match(index, /<iframe id="nt-integrated-route-iframe" title="Planer tras NORDIC TRAIL" data-src="[^"]+" referrerpolicy="same-origin" allow="geolocation"><\/iframe>/);
});
test('„Nawiguj” w osobnym rzędzie nad „Edytuj / Eksport”, z informacją o OpenStreetMap', () => {
  const i = planner.indexOf('<div id="nt-nav-start-row" hidden>'), j = planner.indexOf('id="nt-context-files"');
  assert.ok(i > 0 && i < j, 'rząd przed #nt-context-files');
  assert.ok(planner.includes('<p id="nt-nav-privacy" hidden>Pobieranie map ujawnia dostawcy adres IP i wyświetlany obszar. Aplikacja nie zapisuje historii ruchu GPS.</p>')); // NAV-01 P1: tekst zatwierdzony 19.12
  assert.ok(planner.includes('<span>Nawiguj</span>'));
});
test('panel: wartości zatwierdzonej wizualizacji (przezroczystość 0,80) i wariant Mac', () => {
  for (const v of ['left:calc(10px + env(safe-area-inset-left))', 'right:calc(10px + env(safe-area-inset-right))', 'bottom:calc(22px + env(safe-area-inset-bottom))',
    'border-radius:16px', 'border:1px solid rgba(133,150,140,.78)', 'background:rgba(9,24,17,.80)', 'backdrop-filter:blur(6px)', 'padding:12px 12px 12px 16px', 'gap:12px',
    'font-size:27px;font-weight:700;line-height:1.1', 'background:#8fd18a', 'width:10px;height:10px', 'min-height:48px;padding:0 18px;border-radius:12px',
    'border:1px solid rgba(255,255,255,.55);background:rgba(255,255,255,.10)', 'font-weight:600;font-size:15px', 'width:min(420px,calc(100vw - 32px))'])
    assert.ok(css.includes(v), v);
});
test('blokady i zakończenia podłączone w planerze', () => {
  assert.match(planner, /el\('toggle-trip-editor'\)\.addEventListener\('click',\(\)=>\{\n if\(navActive\(\)\)return;/);
  assert.match(planner, /el\('quick-remove-account'\)\.addEventListener\('click',async\(\)=>\{\n if\(navActive\(\)\)return;/);
  assert.match(planner, /async function clearCurrentRoute\(\)\{\n if\(navActive\(\)\)return;/);
  assert.match(planner, /function directOpenBlocked\(\)\{\n if\(navActive\(\)\)return 'Zakończ nawigację, aby otworzyć inną trasę\.';/);
  // NAV-02A.2 D-3: zatrzymanie nawigacji dopiero po wszystkich warunkach odmowy zamknięcia (obliczenia, okna, niezapisane zmiany).
  { const i = planner.indexOf('function preparePlannerClose(){'), body = planner.slice(i, planner.indexOf('\nfunction requestPlannerExit', i));
    const stop = body.indexOf("if(navActive())NAV.ctrl.stop('plannerClosed');");
    assert.ok(i > 0 && stop > 0, 'zatrzymanie nawigacji przy zamknięciu planera');
    for (const refusal of ['if(busy){', "el('unsaved-exit-dialog').showModal();return false;"]) assert.ok(body.indexOf(refusal) > 0 && body.indexOf(refusal) < stop, 'odmowa przed zatrzymaniem: ' + refusal);
    assert.equal(body.slice(0, stop).includes('NAV.ctrl.stop'), false); }
  assert.match(planner, /accountLibraryRequest\+\+;directOpenRequest\+\+;\n if\(navActive\(\)\)NAV\.ctrl\.stop\(owner\?'accountChanged':'signedOut'\);/);
  assert.ok(planner.includes("if(document.documentElement.dataset.ntNav==='on')return; // NAV-01 E2.2: jednorazowa lokalizacja"));
});
test('prywatność: blok nawigacji w planerze bez pamięci przeglądarki, sieci, logów i diagnostyki; bez „śledzenie”', () => {
  assert.ok(navBlock.length > 1000);
  const code = navBlock.replace(/\/\/[^\n]*/g, '');
  for (const banned of ['localStorage', 'sessionStorage', 'WORKING_KEY', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'console.', 'postMessage', 'ntdiag', 'getCurrentPosition', 'watchPosition'])
    assert.ok(!code.includes(banned), banned);
  assert.ok(code.includes('readArchive()'), 'odczyt archiwum tylko do weryfikacji trasy');
  assert.doesNotMatch((navBlock + css).toLowerCase(), /śledz|tracking/);
});
test('kopie docs/ identyczne (planner, index, nav-ui.css)', () => {
  for (const f of ['planner.html', 'index.html', 'nav-ui.css'])
    assert.equal(read(f, '../docs/staging-account-edit-preview-20261204/'), read(f), f);
});

// ---------- E2.2.1 ----------
const mainLocate = index.slice(index.indexOf("el('nt-main-locate-btn').addEventListener('click'"), index.indexOf("el('nt-main-locate-btn').addEventListener('click'") + 1400);
const planLocate = planner.slice(planner.indexOf("get('nt-plan-locate-btn').addEventListener('click'"), planner.indexOf("get('nt-plan-locate-btn').addEventListener('click'") + 1100);
test('E2.2.1: jednorazowa lokalizacja (planer i mapa główna) zabezpieczona tokenem w callbacku sukcesu i błędu', () => {
  // NAV-01 E2.3: token przeniesiony do wspólnego modułu position-marker.js (szczegóły: nav01_e2_3_locate.test.mjs).
  assert.ok(index.includes('window.NTMainLocateInvalidate=function(){ntMainLocator?.reset();};'));
  assert.match(mainLocate, /if\(ntPlannerNavOn\(\)\)return;/);
  assert.match(mainLocate, /ntMainLocator\.locate\(\(kind,info\)=>\{/);
  assert.ok(planner.includes('window.NTPlannerLocateInvalidate=function(){planLocator?.reset();};'));
  assert.match(planLocate, /window\.NTPlannerSearchBridge\.locate\(\(kind,info\)=>\{/);
  assert.match(planLocate, /const fail=text=>\{toggle\(searchBox,searchBtn\);/);
  assert.ok(navBlock.includes('navInvalidateLocate();'), 'start i koniec nawigacji unieważniają żądania');
  assert.equal((navBlock.match(/navInvalidateLocate\(\);/g) || []).length, 2);
});
test('E2.2.1: ręczny zoom → stan D; zmiany programowe oznaczone (navView)', () => {
  assert.ok(navBlock.includes("map.on('zoomstart',navZoom)") && navBlock.includes("map.off('zoomstart',navZoom)"));
  // NAV-02A.2 D-2: ręczny zoom zapamiętuje widok przy zoomstart; stan D przy zoomend tylko przy rzeczywistej zmianie widoku.
  assert.ok(navBlock.includes('if(!navActive()||NAV.programmatic||NAV.zoomCheck)return;') && navBlock.includes('NAV.zoomCheck={zoom:map.getZoom(),center:map.getCenter(),button,returned:false};'));
  assert.ok(navBlock.includes('if(!c.button&&!c.returned&&(Math.abs(map.getZoom()-c.zoom)>1e-6||a.distanceTo(b)>NAV_ZOOM_SHIFT_PX)){NAV.gesture=true;NAV.catchUp=null;NAV.ctrl.userMovedMap();}'));
  assert.ok(navBlock.includes('const zoomEnd=()=>{navZoomDecide();'));
  const code = navBlock.replace(/\/\/[^\n]*/g, '');
  for (const m of code.matchAll(/map\.(setView|setMaxZoom)\(/g)) {
    const before = code.slice(Math.max(0, m.index - 140), m.index);
    const inExit = code.lastIndexOf('function exitNavMode', m.index) > code.lastIndexOf('function enterNavMode', m.index);
    if (inExit) continue; // przy zakończeniu nasłuch zoomstart jest już odłączony
    assert.ok(/navView\(\(\)=>\{?[^]*$/.test(before), 'zmiana widoku poza navView: ' + code.slice(m.index - 60, m.index + 30));
  }
});
test('E2.2.1: „Nawiguj” wymaga co najmniej jednego odcinka routed z geometrią', () => {
  assert.ok(navBlock.includes("function navHasRoutedGeometry(){try{return segments().some(s=>s.status==='routed'&&Array.isArray(s.points)&&s.points.length>=2);}catch(_){return false;}}"));
  assert.ok(navBlock.includes('&&isCompleteRoute()&&navHasRoutedGeometry();}'));
});
