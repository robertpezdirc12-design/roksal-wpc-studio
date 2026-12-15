import fs from 'node:fs';
import assert from 'node:assert/strict';
import { deckGeometry } from '../js/deck.js';
import { pickElement, makeCamera, elBox } from '../js/model3d.js';

const portal = fs.readFileSync('js/portals.js', 'utf8');
const model = fs.readFileSync('js/model3d.js', 'utf8');
const css = fs.readFileSync('css/app.css', 'utf8');

// 8-corner U outline preserves both side limbs and shares the portal geometry helper.
assert.match(portal, /function cpDeckPolygon\(st\)/);
assert.match(portal, /shape==='U'.*return \[\{x:0,y:0\}.*\{x:L-B,y:W\}.*\{x:C,y:W\}/);
assert.match(portal, /dPoly = cpDeckPolygon\(\{ lengthMm:dL, widthOrHeightMm:dW, shape:'U'/);
const poly = [{x:0,y:0},{x:6000,y:0},{x:6000,y:3600},{x:3600,y:3600},{x:3600,y:2400},{x:2400,y:2400},{x:2400,y:3600},{x:0,y:3600}];
const u = deckGeometry({ mode:'poly', poly, length:6000, width:3600, height:150, fascia:true });
const fascia = u.model.filter(e => e.role === 'fascia');
assert.equal(fascia.length, 8, 'all eight perimeter edges have fascia');
assert.ok(fascia.some(e => e.pos.x > 5800), 'right U limb exists');
assert.ok(fascia.some(e => e.pos.x < 200), 'left U limb exists');

// Existing pickElement is wired to the customer canvas and feeds hover/selection into rendering.
assert.match(portal, /pickElement\(dElems, dCam/);
assert.match(portal, /id="cp-3d-tooltip"/);
assert.match(portal, /hover: dHover/);
assert.match(portal, /dSelected=el\?\.id/);
assert.match(portal, /Math\.round\(el\.L\).*mm/);
assert.match(model, /export function pickElement\(/);
const pickCam = makeCamera({ az:0, el:0, dist:5000, target:{x:0,y:0,z:0}, f:2200 });
const pickTarget = elBox({ name:'Test deska', role:'board', L:300, W:140, H:21, pos:{x:0,y:0,z:0} });
assert.equal(pickElement([pickTarget], pickCam, 800, 400, 400, 200), pickTarget, 'center-screen click picks the projected element');
assert.match(css, /\.cp-3d-tooltip/);
assert.match(css, /\.cp-stairs-calc-val\.is-high/);
assert.match(css, /\.cp-stairs-calc-val\.is-low/);
console.log('Faza 2: U-geometrija, fascia ter pick/tooltip preverjeni.');
