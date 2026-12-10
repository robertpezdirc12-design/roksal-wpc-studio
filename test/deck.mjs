import { deckGeometry, parsePolyText } from '../js/deck.js';

let failed = 0;
let checks = 0;
function ok(cond, msg) {
  checks++;
  if (cond) console.log('  ✓ ' + msg);
  else { console.log('  ✗ ' + msg); failed++; }
}

const base = {
  name: 'Test',
  L: 6000,
  W: 4000,
  boardDir: 'length',
  boardProfile: 'wpc-deska-21x140',
  boardLen: 5800,
  joistSpacing: 350,
  supportSpacing: 500,
  H: 150,
  slopePct: 1.5,
  slopeDir: 'down',
  wallGap: 10,
};

console.log('1) T-oblika (poligon) – geometrija se izračuna');
{
  const Tpts = '0,1800\n1800,1800\n1800,0\n4200,0\n4200,1800\n6000,1800\n6000,4000\n0,4000';
  const g = deckGeometry({ ...base, name: 'Terasa T', mode: 'poly', poly: parsePolyText(Tpts) });
  ok(g && g.summary, 'T: summary obstaja');
  ok(Math.abs(g.summary.area - 17.52) < 0.2, `T: površina ~17.52 m² (dobimo ${g.summary.area})`);
  ok(g.summary.boardCount > 0, `T: deske > 0 (${g.summary.boardCount})`);
  ok(g.summary.joistCount > 0, `T: letve > 0 (${g.summary.joistCount})`);
  ok(g.summary.pedestalQty > 0, `T: podnožja > 0 (${g.summary.pedestalQty})`);
  ok(Array.isArray(g.views?.['deck-plan']?.entities) && g.views['deck-plan'].entities.length > 0, 'T: 2D tloris ima entitete');
  ok(Array.isArray(g.model) && g.model.length > 0, 'T: 3D model ima elemente');
}

console.log('2) Krog (24-točkovna aproksimacija) – geometrija se izračuna');
{
  const circ = [];
  for (let i = 0; i < 24; i++) {
    const a = (Math.PI * 2 * i) / 24 - Math.PI / 2;
    circ.push(`${Math.round(3000 + 3000 * Math.cos(a))},${Math.round(2000 + 2000 * Math.sin(a))}`);
  }
  const g = deckGeometry({ ...base, name: 'Terasa krog', mode: 'poly', poly: parsePolyText(circ.join('\n')) });
  ok(g && g.summary, 'krog: summary obstaja');
  // elipsa 6x4m => pi*3*2 = 18.85 m², 24-gon approx nekoliko manj
  ok(g.summary.area > 17.5 && g.summary.area < 19.5, `krog: površina ~18.85 m² (dobimo ${g.summary.area})`);
  ok(g.summary.boardCount > 0, `krog: deske > 0 (${g.summary.boardCount})`);
  ok(Array.isArray(g.model) && g.model.length > 0, 'krog: 3D model ima elemente');
  ok(g.views?.['deck-plan']?.entities?.length > 0, 'krog: 2D tloris ima entitete');
}

console.log('3) O-oblika (dvorišče) – zunanja oblika + ovira');
{
  const outer = '0,0\n6000,0\n6000,4000\n0,4000';
  const g = deckGeometry({
    ...base,
    name: 'Terasa O',
    mode: 'poly',
    poly: parsePolyText(outer),
    obstacles: [{ x: 1500, y: 1000, w: 3000, h: 2000, label: 'dvorišče' }],
  });
  ok(g && g.summary, 'O: summary obstaja');
  ok(Math.abs(g.summary.area - 24) < 0.2, `O: zunanja površina 24.00 m² (dobimo ${g.summary.area})`);
  ok(g.summary.boardCount > 0, `O: deske > 0 (${g.summary.boardCount})`);
  // ovira mora zmanjšati efektivno površino polaganja (board pieces/area covered logic differs) ali biti upoštevana
  ok(Array.isArray(g.warnings), 'O: warnings obstaja');
  ok(Array.isArray(g.model) && g.model.length > 0, 'O: 3D model ima elemente');
  const obsEnts = (g.views?.['deck-plan']?.entities || []).filter(e => e?.meta?.role === 'obstacle');
  ok(obsEnts.length === 1, `O: 1 obstacle entity v planu (${obsEnts.length})`);
  ok(obsEnts[0]?.meta?.obstacleIndex === 0, 'O: obstacleIndex=0');
  ok((g.views?.['deck-boards']?.entities || []).some(e => e?.meta?.role === 'obstacle' && e?.meta?.obstacleIndex === 0), 'O: obstacle entity v boards pogledu');
  ok((g.views?.['deck-joists']?.entities || []).some(e => e?.meta?.role === 'obstacle' && e?.meta?.obstacleIndex === 0), 'O: obstacle entity v joists pogledu');
}

console.log(`\nTerasa testi: ${checks - failed}/${checks} uspešnih`);
if (failed) process.exit(1);
