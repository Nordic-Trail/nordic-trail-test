// Offline navigation regressions: continuous workspace drag and exclusive planner tools.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
const index=fs.readFileSync('staging-account-edit-preview-20261204/index.html','utf8');
const planner=fs.readFileSync('staging-account-edit-preview-20261204/planner.html','utf8');
const take=(src,name)=>{const start=src.indexOf('function '+name+'('),end=src.indexOf('\n  }',start);assert.ok(start>=0&&end>start);return src.slice(start,end+4);};
test('workspace drag follows pointer continuously and clamps at both ends',()=>{
 const pos=new Function(take(index,'workspaceScrollPosition')+';return workspaceScrollPosition;')();
 assert.equal(pos(400,-50,800),450);
 assert.equal(pos(400,75,800),325);
 assert.equal(pos(20,100,800),0);
 assert.equal(pos(790,-100,800),800);
});
test('workspace grip is accessible and supports pointer cancellation and keyboard',()=>{
 assert.match(index,/id="nt-workspace-grip" aria-controls="nt-workspace-scroll"/);
 assert.match(index,/touch-action:none;user-select:none/);
 assert.match(index,/if\(event.type!=='pointerup'\)scrollWorkspaceTo\(startTop\)/);
 assert.match(index,/\['ArrowUp','ArrowDown','Home','End','Escape'\]/);
});
test('planner opens only one set of tools and names current route distinctly',()=>{
 assert.match(planner,/id="nt-plan-current-tools"[^>]*>Bieżąca trasa/);
 assert.match(planner,/if\(level!=='closed'\)window.NTPlannerSearchBridge\?\.hidePanels/);
 assert.match(planner,/if\(opening\)window.NTPlannerSearchBridge\?\.closeTools/);
 assert.match(planner,/closeTools:\(\)=>\{setSheet\('closed'\)/);
 assert.match(planner,/nt-plan-my-routes'\)\.addEventListener\('click',\(\)=>\{hidePanels\(\);window.NTPlannerSearchBridge\?\.closeTools/);
});
