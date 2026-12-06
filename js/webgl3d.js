// WebGL izrisovalnik za 3D pogled: globinska slika (z-buffer), lambert senčenje,
// mehke sence, talna mreža in nebo z gradientom – brez zunanjih knjižnic.
// Vhod so projicirani trikotniki iz obstoječega kamera modela (model3d.js),
// zato so rotacije/izbira/pobiranje nespremenjeni. AA je vgrajen (antialias).
// Če WebGL ni na voljo, ostane Canvas 2D slikar (popolna rezerva).

const VS = `
attribute vec3 a_pos;      // x, y v slikovnih točkah, z = globina (manj = bližje)
attribute vec4 a_col;
uniform vec2 u_res;
varying vec4 v_col;
void main() {
  float nx = a_pos.x / u_res.x * 2.0 - 1.0;
  float ny = 1.0 - a_pos.y / u_res.y * 2.0;
  float nz = clamp(a_pos.z, 0.0, 1.0);
  gl_Position = vec4(nx, ny, nz, 1.0);
  v_col = a_col;
}`;
const FS = `
precision mediump float;
varying vec4 v_col;
void main() { gl_FragColor = v_col; }`;

const stateByCanvas = new WeakMap();

function initGL(canvas) {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true, depth: true, premultipliedAlpha: false, preserveDrawingBuffer: true })
    || canvas.getContext('experimental-webgl', { antialias: true, alpha: true, depth: true, preserveDrawingBuffer: true });
  if (!gl) return null;
  const mk = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return sh;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, mk(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const st = {
    gl, prog,
    aPos: gl.getAttribLocation(prog, 'a_pos'),
    aCol: gl.getAttribLocation(prog, 'a_col'),
    uRes: gl.getUniformLocation(prog, 'u_res'),
    buf: gl.createBuffer(),
  };
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  stateByCanvas.set(canvas, st);
  return st;
}

// barvni niz 'rgb(a,b,c)' / hex -> [r,g,b,al]
function parseCol(c, alpha = 1) {
  if (Array.isArray(c)) return [c[0] / 255, c[1] / 255, c[2] / 255, alpha];
  const s = String(c || '');
  const m = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/);
  if (m) return [+m[1] / 255, +m[2] / 255, +m[3] / 255, m[4] !== undefined ? +m[4] : alpha];
  const h = s.replace('#', '');
  if (/^[0-9a-f]{6}$/i.test(h)) {
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).concat([alpha]);
  }
  return [1, 1, 1, alpha];
}

// parts: { sky:[barvaZgoraj, barvaSpodaj], grid:[{a,b,color}], shadows:[{pts,color,alpha}],
//          faces:[{pts, depth, fill, stroke?}] } – koordinate v slikovnih točkah
export function drawSceneGL(canvas, parts, w, h, dpr = 1) {
  let st = stateByCanvas.get(canvas);
  if (!st) { st = initGL(canvas); if (!st) return false; }
  const { gl } = st;
  const pw = Math.max(1, Math.round(w * dpr)), ph = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  gl.viewport(0, 0, pw, ph);
  gl.uniform2f(st.uRes, pw, ph);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  const vdata = [];
  const push = (arr, x, y, z, c) => arr.push(x * dpr, y * dpr, z, c[0], c[1], c[2], c[3]);

  // ---- prehod 1: ozadje (nebo, mreža, sence) brez globinskega testa ----
  const sky = parts.sky || ['#dde5ef', '#f4f6fa'];
  const cTop = parseCol(sky[0], 1), cBot = parseCol(sky[1], 1);
  push(vdata, 0, 0, 0.99, cTop); push(vdata, w, 0, 0.99, cTop); push(vdata, w, h, 0.99, cBot);
  push(vdata, 0, 0, 0.99, cTop); push(vdata, w, h, 0.99, cBot); push(vdata, 0, h, 0.99, cBot);
  for (const ln of (parts.grid || [])) {
    const c = parseCol(ln.color, ln.alpha ?? 1);
    const dx = ln.b.x - ln.a.x, dy = ln.b.y - ln.a.y;
    const L = Math.hypot(dx, dy) || 1;
    const nx = (-dy / L) * (ln.w || 1) * dpr * 0.5, ny = (dx / L) * (ln.w || 1) * dpr * 0.5;
    const ax = ln.a.x * dpr, ay = ln.a.y * dpr, bx = ln.b.x * dpr, by = ln.b.y * dpr;
    push(vdata, ax + nx, ay + ny, 0.97, c); push(vdata, ax - nx, ay - ny, 0.97, c); push(vdata, bx + nx, by + ny, 0.97, c);
    push(vdata, ax - nx, ay - ny, 0.97, c); push(vdata, bx - nx, by - ny, 0.97, c); push(vdata, bx + nx, by + ny, 0.97, c);
  }
  for (const q of (parts.shadows || [])) {
    const c = parseCol(q.color || 'rgb(30,42,62)', q.alpha ?? 0.09);
    const pts = q.pts;
    for (let i = 1; i < pts.length - 1; i++) {
      push(vdata, pts[0].x * dpr, pts[0].y * dpr, 0.95, c);
      push(vdata, pts[i].x * dpr, pts[i].y * dpr, 0.95, c);
      push(vdata, pts[i + 1].x * dpr, pts[i + 1].y * dpr, 0.95, c);
    }
  }

  // ---- prehod 2: ploskve z globinskim testom (med seboj) ----
  const fdata = [];
  let zmin = Infinity, zmax = -Infinity;
  for (const f of (parts.faces || [])) { zmin = Math.min(zmin, f.depth); zmax = Math.max(zmax, f.depth); }
  const zr = zmax - zmin || 1;
  const zn = (d) => (d - zmin) / zr * 0.9 + 0.02;
  for (const f of (parts.faces || [])) {
    const c = parseCol(f.fill, f.alpha ?? 1);
    const z = zn(f.depth);
    for (let i = 1; i < f.pts.length - 1; i++) {
      push(fdata, f.pts[0].x * dpr, f.pts[0].y * dpr, z, c);
      push(fdata, f.pts[i].x * dpr, f.pts[i].y * dpr, z, c);
      push(fdata, f.pts[i + 1].x * dpr, f.pts[i + 1].y * dpr, z, c);
    }
    if (f.stroke) {
      const sc = parseCol(f.stroke, 1);
      const lw = (f.w || 0.8) * dpr * 0.5;
      for (let i = 0; i < f.pts.length; i++) {
        const a = f.pts[i], b = f.pts[(i + 1) % f.pts.length];
        const dx = b.x - a.x, dy = b.y - a.y;
        const L = Math.hypot(dx, dy) || 1;
        const nx = (-dy / L) * lw, ny = (dx / L) * lw;
        push(fdata, a.x * dpr + nx, a.y * dpr + ny, z - 0.002, sc);
        push(fdata, a.x * dpr - nx, a.y * dpr - ny, z - 0.002, sc);
        push(fdata, b.x * dpr + nx, b.y * dpr + ny, z - 0.002, sc);
        push(fdata, a.x * dpr - nx, a.y * dpr - ny, z - 0.002, sc);
        push(fdata, b.x * dpr - nx, b.y * dpr - ny, z - 0.002, sc);
        push(fdata, b.x * dpr + nx, b.y * dpr + ny, z - 0.002, sc);
      }
    }
  }

  const drawArr = (arr) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, st.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.DYNAMIC_DRAW);
    const stride = 7 * 4;
    gl.enableVertexAttribArray(st.aPos);
    gl.vertexAttribPointer(st.aPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(st.aCol);
    gl.vertexAttribPointer(st.aCol, 4, gl.FLOAT, false, stride, 12);
    gl.drawArrays(gl.TRIANGLES, 0, arr.length / 7);
  };
  gl.depthMask(false);
  drawArr(vdata);
  gl.depthMask(true);
  gl.depthFunc(gl.LESS);
  drawArr(fdata);
  gl.depthFunc(gl.LEQUAL);
  return true;
}

export function webglSupported(canvas) {
  try {
    return !!(canvas.getContext('webgl', { antialias: true }) || canvas.getContext('experimental-webgl'));
  } catch (e) { return false; }
}
