import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const css=fs.readFileSync('library-b4.3/nt-ui-surfaces.css','utf8');
test('UI23 shared surface tokens',()=>{
 for(const token of ['--nt-ui-panel-alpha: .43','--nt-ui-blur: 2.5px','--nt-ui-card: rgba(67, 91, 85, .30)','--nt-ui-card-edge: rgba(195, 211, 200, .48)','--nt-ui-accent: #626d35'])assert.ok(css.includes(token),token);
 assert.match(css,/--lp-fill: var\(--nt-ui-card-surface\)/);
 assert.match(css,/prefers-reduced-transparency: reduce/);
 assert.match(css,/\.nt-accordion\.has-warning \{ border-color: #edc57b/);
});
test('UI23 shared stylesheet after local styles',()=>{
 for(const [name,scope] of [['index.html','workspace'],['planner.html','planner'],['recovery.html','recovery']]){
  const source=fs.readFileSync('staging-account-edit-preview-20261204/'+name,'utf8');
  assert.ok(source.includes('data-nt-ui="'+scope+'"'));
  const link=source.indexOf('href="../library-b4.3/nt-ui-surfaces.css?v=ui23-3"');
  assert.ok(link>source.lastIndexOf('</style>',source.indexOf('</head>'))&&link<source.indexOf('</head>'));
 }
});
test('UI23-2 Moje trasy bez mięty i mlecznych odcieni',()=>{
 for(const token of ['--lp-accent: var(--nt-ui-ink)','--lp-line: var(--nt-ui-card-edge)','--nt-ui-panel-edge: rgba(195, 211, 200, .85)'])assert.ok(css.includes(token),token);
 assert.match(css,/\.lp__tab\[aria-selected="true"\] \{ background: var\(--nt-ui-active\)/);
 assert.match(css,/\.lp__btn--primary\) \{ background: var\(--nt-ui-accent\)/);
 assert.doesNotMatch(css,/#b9f4e1|rgba\(255, ?255, ?255/i);
});
test('UI23-3 jeden wzorzec karty i bez przyciemnienia pod „Moimi trasami”',()=>{
 for(const token of ['--nt-ui-card-surface: rgba(38, 57, 51, .60)','--lp-text-2: var(--nt-ui-muted)','--nt-ui-button: rgba(67, 91, 85, .28)','--nt-ui-button-edge: rgba(194, 220, 185, .70)'])assert.ok(css.includes(token),token);
 assert.match(css,/background: var\(--nt-ui-card-surface\);\s*border-color: var\(--nt-ui-card-edge\);\s*box-shadow: none;[^}]*backdrop-filter: none;/);
 assert.match(css,/\.nt-library-backdrop \{ background: transparent; \}/);
 // .601 = 1-(1-.43)*(1-.30): karta leży na panelu .43 jak dotąd w panelu głównym.
 assert.equal(Math.round((1-(1-.43)*(1-.30))*100)/100,.6);
});
