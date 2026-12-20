// UI26-1: „Pokaż na mapie” w planerze (sekcja „Edycja punktów”) — kontrola statyczna kodu i kopii docs/.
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

test('showPoint: telefon chowa panel istniejącym setSheet(\'closed\'); bez scrollIntoView i invalidateSize; nawigacja bez zmian', () => {
  const s = fn('showPoint');
  assert.ok(s.includes("if(window.matchMedia('(max-width:800px)').matches)setSheet('closed');"));
  assert.ok(!s.includes('scrollIntoView'), 'bez scrollIntoView');
  assert.ok(!s.includes('invalidateSize'), 'bez invalidateSize (panel jest nakładką)');
  assert.ok(s.includes("if(document.documentElement.dataset.ntNav==='on'){map.setView([p.lat,p.lon],Math.max(12,map.getZoom()),{animate:false});return;}"), 'nawigacja: dotychczasowe zachowanie');
  assert.ok(s.includes('Math.max(12,map.getZoom())'), 'zasada zoomu bez zmian');
  assert.ok(s.includes('requestAnimationFrame(()=>requestAnimationFrame(()=>centerPointOnUncoveredMap(focus)))'));
  assert.ok(!/modify\(|M\.(add|remove|move|update)|history|writeWorking/.test(s), 'bez zmian danych i historii');
  assert.ok(s.includes('if(picking&&!busy)pick(false);'), 'anulowanie wskazywania jak „Anuluj” (tylko gdy nie trwa operacja)');
  assert.equal((s.match(/pick\(/g) || []).length, 1, 'jedyne wywołanie pick — anulowanie');
  assert.ok(s.includes('token:++showPointToken') && s.includes('armShowPointCancel(focus.token);'), 'ostatni wybór wygrywa; anulowanie przez ruch ręczny');
});

test('centerPointOnUncoveredMap: chroni przed nieaktualną trasą/kontem i nawigacją; tylko przesunięcie widoku', () => {
  const s = fn('centerPointOnUncoveredMap');
  assert.ok(s.startsWith('function centerPointOnUncoveredMap(focus){\n if(focus.token!==showPointToken)return;'), 'nieaktualne centrowanie pomijane');
  const a = fn('armShowPointCancel');
  for (const e of ['pointerdown', 'touchstart', 'wheel', 'keydown']) assert.ok(a.includes("'" + e + "'"), e);
  assert.ok(a.includes("map.on('dragstart',stop);map.on('zoomstart',stop);") && a.includes('removeEventListener'), 'przeciągnięcie i powiększenie; sprzątanie nasłuchu');
  assert.ok(s.includes("if(!map||document.documentElement.dataset.ntNav==='on'||focus.epoch!==accountEpoch||focus.key!==routeGeometryKey())return;"));
  assert.ok(s.includes('placementPan('));
  assert.ok(!/setView|fitBounds|setZoom|modify\(|setSheet/.test(s), 'tylko panBy');
  const u = fn('uncoveredMapRect');
  assert.ok(u.includes('frame.ownerDocument') && u.includes("doc.querySelector('.nt-integrated-route-head')") && u.includes("head.querySelectorAll('.nt-north')"), 'przycisk zamykania i kompas strony nadrzędnej');
  assert.ok(u.includes('try{') && u.includes('}catch(_){}'), 'odczyt strony nadrzędnej w try');
});

test('przycisk „Pokaż na mapie” i sekcja „Edycja punktów”: identyfikatory i licznik bez zmian', () => {
  assert.ok(planner.includes("actions.appendChild(button('Pokaż na mapie',()=>showPoint(p.id)));"));
  assert.ok(planner.includes('<details class="card nt-accordion" id="point-list-section" hidden><summary><span>Edycja punktów</span><small id="point-list-count"></small></summary><div class="nt-accordion-body"><ol id="points"></ol>'));
  assert.ok(!planner.includes('Kolejność punktów'));
  assert.ok(planner.includes("el('point-list-count').textContent='Punkty: '+trip.waypoints.length;"));
  assert.ok(planner.includes("el('point-list-section').querySelector(':scope > summary > span').textContent=routeReadOnly()?'Punkty trasy':'Edycja punktów';"), 'nazwa zależna od trybu');
});

test('skrypty planera poprawne składniowo; kopia docs/ identyczna', () => {
  for (const m of planner.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(m[1]);
  assert.equal(read('docs', APP, 'planner.html'), planner);
});
