// NAV-02F: aura pod znacznikiem pozycji i wyraźniejszy okrąg dokładności GPS. Kontrola kodu planera i wspólnego modułu lokalizacji.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const APP = 'staging-account-edit-preview-20261204/';
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const p = read(APP + 'planner.html');
const PM = createRequire(import.meta.url)('../' + APP + 'position-marker.js');
const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test('NAV-02F aura: osobna warstwa nad kaflami, pod obiektami OSM, trasą i pozycją; bez dotyku', () => {
  assert.ok(p.includes("const NAV_AURA_PANE='ntNavAuraPane';") && p.includes("pane=map.createPane(NAV_AURA_PANE);pane.style.zIndex='300';pane.style.pointerEvents='none';"));
  assert.ok(p.includes("osmPane.style.zIndex='350'"), 'obiekty OSM pozostają nad aurą');
  assert.match(p, /NAV\.aura=L\.marker\(at,\{pane:navAuraPane\(\),interactive:false,keyboard:false,/);
});
test('NAV-02F aura: bez obwódki, bez niebieskiego, bez filtra rozmycia i bez metrów', () => {
  const css = p.slice(p.indexOf('.nt-nav-aura{'), p.indexOf('.nt-nav-aura[data-symbol="car"]'));
  assert.match(css, /radial-gradient\(closest-side,.*rgba\(255,255,255,0\) 100%\)/);
  assert.doesNotMatch(css, /border:|outline|box-shadow|filter|2f80ed|7fb2ff/);
  assert.ok(!/NAV\.aura\.setRadius/.test(p));
});
test('NAV-02F aura znika razem z okręgiem przy pozycji nieaktualnej i utraconej, sprzątana po nawigacji', () => {
  assert.ok(p.includes('navShow(NAV.acc,!stale&&!aged)') && p.includes('navShow(NAV.aura,!stale&&!aged)'));
  assert.ok(p.includes('NAV.aura=NAV.acc=NAV.dot=NAV.grey=NAV.arrow=null;'));
});
test('NAV-02F okrąg dokładności: ten sam styl w nawigacji i celowniku; kontrast z białą aurą co najmniej 3:1', () => {
  const a = PM.STYLE.accuracy;
  assert.deepEqual([a.color, a.weight, a.fillOpacity], ['#2f80ed', 1.5, 0.12]);
  assert.ok(p.includes("color:'" + a.color + "',weight:" + a.weight + ",fillColor:'" + a.fillColor + "'"));
  assert.ok(contrast(a.color, '#ffffff') >= 3 && contrast('#7fb2ff', '#ffffff') < 3);
});
test('NAV-02F kopie docs/ identyczne', () => { for (const f of ['planner.html', 'index.html', 'position-marker.js']) assert.equal(read(APP + f), read('docs/' + APP + f), f); });
