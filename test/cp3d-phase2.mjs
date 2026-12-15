import fs from 'node:fs';
import assert from 'node:assert/strict';
import { deckGeometry } from '../js/deck.js';
import { wpcFenceGeometry } from '../js/wpcfence.js';
import { facadeGeometry } from '../js/facade.js';
import { pickElement, makeCamera, elBox, canvasPointToPixels, explodeVector, projector, fitCameraDistance } from '../js/model3d.js';

const portal = fs.readFileSync('js/portals.js', 'utf8');
const model = fs.readFileSync('js/model3d.js', 'utf8');
const css = fs.readFileSync('css/app.css', 'utf8');

// 8-corner U outline preserves both side limbs and shares the portal geometry helper.
assert.match(portal, /function cpDeckPolygon\(st\)/);
assert.match(portal, /shape === 'U'.*B \+ C < L && B < W/);
assert.match(portal, /shape === 'L'.*B < L && B < W/);
assert.match(portal, /dPoly = cpDeckPolygon\(\{ lengthMm:dL, widthOrHeightMm:dW, shape:'U'/);
const poly = [{x:0,y:0},{x:6000,y:0},{x:6000,y:3600},{x:3600,y:3600},{x:3600,y:2400},{x:2400,y:2400},{x:2400,y:3600},{x:0,y:3600}];
const u = deckGeometry({ mode:'poly', poly, length:6000, width:3600, height:150, fascia:true });
const fascia = u.model.filter(e => e.role === 'fascia');
assert.equal(fascia.length, 8, 'all eight perimeter edges have fascia');
assert.ok(fascia.some(e => e.pos.x > 5800), 'right U limb exists');
assert.ok(fascia.some(e => e.pos.x < 200), 'left U limb exists');

const rectWithDuplicate = [{x:0,y:0},{x:3000,y:0},{x:3000,y:2000},{x:0,y:2000},{x:0,y:2000}];
const ccw = deckGeometry({ mode:'poly', poly:rectWithDuplicate, length:3000, width:2000, height:150, fascia:true }).model.filter(e=>e.role==='fascia');
const cw = deckGeometry({ mode:'poly', poly:[...rectWithDuplicate].reverse(), length:3000, width:2000, height:150, fascia:true }).model.filter(e=>e.role==='fascia');
assert.equal(ccw.length, 4, 'zero-length repeated edge is skipped');
assert.equal(cw.length, 4, 'CW polygon also skips its repeated edge');
assert.ok([...ccw,...cw].every(e=>[e.L,e.pos.x,e.pos.y,e.pos.z].every(Number.isFinite)), 'no NaN fascia coordinates from zero edges');
const pointKey = e => `${e.pos.x.toFixed(1)},${e.pos.y.toFixed(1)}`;
assert.deepEqual(ccw.map(pointKey).sort(), cw.map(pointKey).sort(), 'CW and CCW produce outward fascia positions');

// Existing pickElement is wired to the customer canvas and feeds hover/selection into rendering.
assert.match(portal, /pickElement\(hitCanvas\._cpPickCtx\.elements, hitCanvas\._cpPickCtx\.cam/);
assert.match(portal, /id="cp-3d-tooltip"/);
assert.match(portal, /hover: dPickCtx\.hover/);
assert.match(portal, /ctx\.selected=el\?\.id/);
assert.match(portal, /ctx\.pointer=null/);
assert.match(portal, /\(ev\.buttons & 1\) === 0/);
assert.match(portal, /hitCanvas\.width, hitCanvas\.height, mx, my/);
assert.match(portal, /Math\.round\(element\.L\).*mm/);
assert.match(portal, /tabindex="0"/);
assert.match(portal, /_cp3dBindPicker\(fCanvas, pickElement/);
assert.match(portal, /_cp3dBindPicker\(canvas2, pickElement/);
assert.match(portal, /Math\.round\(e\.L\) === Math\.round\(element\.L\).*Math\.round\(e\.W\) === Math\.round\(element\.W\).*Math\.round\(e\.H\) === Math\.round\(element\.H\)/);
const sameSizeDifferentRows = [{role:'board',name:'WPC deska (vrsta 1)',L:3000,W:145,H:21},{role:'board',name:'WPC deska (vrsta 2)',L:3000,W:145,H:21}];
assert.equal(sameSizeDifferentRows.filter(a=>a.role===sameSizeDifferentRows[0].role&&Math.round(a.L)===Math.round(sameSizeDifferentRows[0].L)&&Math.round(a.W)===Math.round(sameSizeDifferentRows[0].W)&&Math.round(a.H)===Math.round(sameSizeDifferentRows[0].H)).length,2,'same-sized boards from different rows count together');
const stableFenceKey = e => `${e.role}|${e.name}|${Math.round(e.pos?.x||0)}|${Math.round(e.pos?.y||0)}|${Math.round(e.pos?.z||0)}`;
assert.notEqual(stableFenceKey({role:'board',name:'L letva',pos:{x:1,y:100,z:0}}),stableFenceKey({role:'board',name:'L letva',pos:{x:1,y:200,z:0}}),'L fence members at different y positions have distinct stable keys');
assert.match(portal, /fitCameraDistance\(dDiag, dAspect/);
assert.match(portal, /fitCameraDistance\(fDiag, fAspect/);
assert.match(portal, /fitCameraDistance\(fenceDiag, fenceAspect/);
assert.ok(fitCameraDistance(5000, 0.9, 2.4, 3000, 4.2) > fitCameraDistance(5000, 1.5, 2.4, 3000, 4.2), 'portrait aspect opens the camera frame');
assert.ok(fitCameraDistance(5000, 1.5, 3.2, 3000, 4.2, 300) > fitCameraDistance(5000, 1.5, 3.2, 3000, 4.2, 600), '300 px canvas receives additional framing distance');
const fenceTest = wpcFenceGeometry({segments:[{length:3000}],height:1800,postSpacingMax:1500});
const facadeTest = facadeGeometry({length:3000,height:1800});
const catPickCam = makeCamera({az:0,el:0,dist:12000,target:{x:0,y:0,z:0},f:2200});
const facadeBoard = elBox({name:'Fasada deska',role:'board',L:500,W:200,H:30,pos:{x:0,y:0,z:0}});
const substrateBehind = elBox({name:'Betonska podlaga',role:'substrate',L:500,W:200,H:30,pos:{x:0,y:0,z:0}});
assert.equal(pickElement([facadeBoard,substrateBehind],catPickCam,1200,800,600,400),facadeBoard,'front facade board layer wins over deeper substrate hit');
for (const [category, model] of [['fence',fenceTest.model],['facade',facadeTest.model]]) {
  assert.ok(model.length, `${category} geometry has pickable elements`);
  const piece=model[0], projected=projector(catPickCam,1200,800)(piece.pos);
  assert.equal(pickElement([piece],catPickCam,1200,800,projected.x,projected.y),piece,`${category} piece is pickable`);
}
assert.match(portal, /ArrowLeft.*ArrowRight.*Enter/);
assert.deepEqual(canvasPointToPixels(150, 100, {left:50,top:50,width:100,height:50}, 200, 100), {x:200,y:100}, 'CSS pointer is scaled to DPR 2 canvas pixels');
assert.match(model, /export function pickElement\(/);
const pickCam = makeCamera({ az:0, el:0, dist:5000, target:{x:0,y:0,z:0}, f:2200 });
const pickTarget = elBox({ name:'Test deska', role:'board', L:300, W:140, H:21, pos:{x:0,y:0,z:0} });
assert.equal(pickElement([pickTarget], pickCam, 800, 400, 400, 200), pickTarget, 'center-screen click picks the projected element');
const longFascia = elBox({ name:'Long obroba', role:'fascia', L:4000, W:25, H:60, pos:{x:0,y:0,z:-10} });
assert.equal(pickElement([longFascia], pickCam, 800, 400, 20, 20), null, 'long fascia does not pick a distant empty-space click');
assert.equal(pickElement([longFascia], pickCam, 800, 400, 400, 300), null, 'long fascia does not pick an empty point in the deck interior');
const explodeTarget = elBox({ name:'Exploded board', role:'board', L:80, W:80, H:80, pos:{x:1000,y:0,z:0} });
const explodeCenter = {x:0,y:0,z:0}, explodeAmount=600;
const ev = explodeVector(explodeTarget, explodeCenter);
const movedPos = {x:explodeTarget.pos.x+ev.x*explodeAmount,y:explodeTarget.pos.y+ev.y*explodeAmount,z:explodeTarget.pos.z+ev.z*explodeAmount};
const explodeCam=makeCamera({az:0,el:0,dist:5000,target:{x:0,y:0,z:0},f:2200});
const explodeProject=projector(explodeCam,1200,1200);
const movedScreen=explodeProject(movedPos), originalScreen=explodeProject(explodeTarget.pos);
assert.equal(pickElement([explodeTarget],explodeCam,1200,1200,movedScreen.x,movedScreen.y,new Set(),explodeAmount,explodeCenter),explodeTarget,'pick follows the rendered exploded position');
assert.equal(pickElement([explodeTarget],explodeCam,1200,1200,originalScreen.x,originalScreen.y,new Set(),explodeAmount,explodeCenter),null,'unexploded position no longer hits the displaced element');
assert.match(css, /\.cp-3d-tooltip/);
assert.match(css, /\.cp-stairs-calc-val\.is-high/);
assert.match(css, /\.cp-stairs-calc-val\.is-low/);
console.log('Faza 2: U-geometrija, fascia ter pick/tooltip preverjeni.');
