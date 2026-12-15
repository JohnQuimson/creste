// Plastico 3D di una vetta: blocco di terreno vero (stessi dati delle creste) con curve di
// livello, disegnato in WebGL2 senza librerie. Proporzioni reali, nessuna esagerazione.
import { DEM_CACHE, demUrl, decodePngBlob } from './dem.js';
import { lon2px, lat2px, bboxAround, tilesForBBox, DEG } from './geo.js';

const N = 220; // punti per lato
const DIST = 4.9, MIN_D = 1.1, MAX_D = 6.5; // distanza dell'occhio: a DIST il blocco ci sta intero da ogni lato
const FULL_D = 3.8; // a schermo intero si parte un po' più vicini
const SPIN = 11; // gradi al secondo quando gira da solo: un giro in circa mezzo minuto

async function tile(z, x, y, signal) {
  const url = demUrl(z, x, y), c = await caches.open(DEM_CACHE);
  let r = await c.match(url);
  if (!r) {
    r = await fetch(url, { mode: 'cors', signal });
    if (!r.ok) throw new Error('terreno');
    await c.put(url, r.clone());
  }
  return decodePngBlob(await r.blob());
}

// Quote su una griglia N×N centrata sulla cima. Prova il dettaglio massimo, poi ripiega.
export async function loadGrid(lat, lon, half, signal) {
  for (const z of [12, 10, 9]) {
    const [s, w, n, e] = bboxAround(lat, lon, half * 1.02), list = tilesForBBox(z, s, w, n, e);
    let tiles;
    try { tiles = await Promise.all(list.map(([, x, y]) => tile(z, x, y, signal))); }
    catch (err) { if (signal?.aborted) throw err; continue; }
    const x0 = Math.min(...list.map((t) => t[1])), y0 = Math.min(...list.map((t) => t[2]));
    const cols = Math.max(...list.map((t) => t[1])) - x0 + 1, rows = Math.max(...list.map((t) => t[2])) - y0 + 1;
    const W = cols * 256, H = rows * 256, all = new Float32Array(W * H);
    list.forEach(([, x, y], i) => { for (let r = 0; r < 256; r++) all.set(tiles[i].subarray(r * 256, r * 256 + 256), ((y - y0) * 256 + r) * W + (x - x0) * 256); });
    const g = new Float32Array(N * N), [S, Wt, Nn, E] = bboxAround(lat, lon, half);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const fx = Math.min(W - 1.001, Math.max(0, lon2px(Wt + ((E - Wt) * i) / (N - 1), z) - x0 * 256 - 0.5));
      const fy = Math.min(H - 1.001, Math.max(0, lat2px(Nn - ((Nn - S) * j) / (N - 1), z) - y0 * 256 - 0.5));
      const ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy, k = iy * W + ix;
      g[j * N + i] = (all[k] * (1 - ax) + all[k + 1] * ax) * (1 - ay) + (all[k + W] * (1 - ax) + all[k + W + 1] * ax) * ay;
    }
    return { g, z, half };
  }
  return null;
}

const VS = `#version 300 es
in vec3 p; in vec3 n; in float h; uniform mat4 m; out vec3 vn; out float vh;
void main(){ vn=n; vh=h; gl_Position=m*vec4(p,1.); }`;
const FS = `#version 300 es
precision highp float; in vec3 vn; in float vh; uniform vec2 range; out vec4 o;
float line(float step,float w){ float f=vh/step; float a=fwidth(f); float d=abs(fract(f-.5)-.5)/max(a,1e-5);
  return (1.-smoothstep(w-.6,w+.6,d))*(1.-smoothstep(.25,.6,a)); }
void main(){
  if(vh<-9000.){ o=vec4(vec3(.36,.335,.30)*(.72+.28*abs(vn.x)),1.); return; } // fianco del blocco
  vec3 N=normalize(vn); float l=max(0.,dot(N,normalize(vec3(-.62,.62,-.48))));
  float t=clamp((vh-range.x)/(range.y-range.x),0.,1.);
  vec3 c=mix(vec3(.74,.70,.62),vec3(.975,.955,.915),t);
  c*=.34+.86*l;
  c=mix(c,vec3(.36,.20,.13),line(50.,.5)*.30);
  c=mix(c,vec3(.36,.20,.13),line(250.,1.)*.62);
  o=vec4(c,1.);
}`;

function buildMesh({ g, half }, baseDrop = 0.1) {
  let lo = Infinity, hi = -Infinity;
  for (const v of g) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const pos = [], idx = [], step = (2 * half) / (N - 1), at = (i, j) => g[Math.min(N - 1, Math.max(0, j)) * N + Math.min(N - 1, Math.max(0, i))];
  const X = (i) => (i / (N - 1)) * 2 - 1, Y = (h) => (h - lo) / half;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const nx = at(i - 1, j) - at(i + 1, j), nz = at(i, j - 1) - at(i, j + 1), l = Math.hypot(nx, 2 * step, nz);
    pos.push(X(i), Y(at(i, j)), X(j), nx / l, (2 * step) / l, nz / l, at(i, j));
  }
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) { const a = j * N + i; idx.push(a, a + N, a + 1, a + 1, a + N, a + N + 1); }
  // fianchi: il rilievo come blocco tagliato
  for (const [fi, fj, nx, nz] of [[(k) => k, () => 0, 0, -1], [(k) => k, () => N - 1, 0, 1], [() => 0, (k) => k, -1, 0], [() => N - 1, (k) => k, 1, 0]]) {
    const b = pos.length / 7;
    for (let k = 0; k < N; k++) {
      const i = fi(k), j = fj(k);
      pos.push(X(i), Y(at(i, j)), X(j), nx, 0, nz, -9999, X(i), -baseDrop, X(j), nx, 0, nz, -9999);
      if (k) idx.push(b + 2 * k - 2, b + 2 * k - 1, b + 2 * k, b + 2 * k, b + 2 * k - 1, b + 2 * k + 1);
    }
  }
  return { pos: new Float32Array(pos), idx: new Uint16Array(idx), lo, hi, Y };
}

const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };

export class Relief {
  // onDraw({summit, north}): posizioni in pixel, per le scritte sopra il disegno
  constructor(canvas, onDraw) {
    this.c = canvas; this.onDraw = onDraw; this.yaw = 180; this.pitch = 22; this.dist = DIST; this.n = 0;
    this.free = false; this.inView = true; this.still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: true, alpha: true }));
    if (!gl) return;
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
    this.um = gl.getUniformLocation(pr, 'm'); this.ur = gl.getUniformLocation(pr, 'range');
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    for (const [name, size, off] of [['p', 3, 0], ['n', 3, 12], ['h', 1, 24]]) { const a = gl.getAttribLocation(pr, name); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, 28, off); }
    gl.enable(gl.DEPTH_TEST); gl.clearColor(0, 0, 0, 0);
    this._bind();
    new ResizeObserver(() => this.request()).observe(canvas);
    // fuori dallo schermo si ferma, per non consumare batteria
    new IntersectionObserver(([e]) => { this.inView = e.isIntersecting; this.request(); }).observe(canvas);
  }
  clear() { this.n = 0; if (this.gl) this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT); }

  // from: azimut dalla cima verso chi guarda, così si parte dal versante che vedi tu
  show(grid, from) {
    const gl = this.gl, m = buildMesh(grid);
    gl.bufferData(gl.ARRAY_BUFFER, m.pos, gl.STATIC_DRAW); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    gl.uniform2f(this.ur, m.lo, m.hi); this.n = m.idx.length;
    // vetta: il punto più alto del modello entro ~250 m dalle coordinate
    const c = (N - 1) / 2, r = Math.ceil(250 / ((2 * grid.half) / (N - 1))); let best = -Infinity;
    for (let j = Math.floor(c - r); j <= c + r; j++) for (let i = Math.floor(c - r); i <= c + r; i++) { const h = grid.g[j * N + i]; if (h > best) { best = h; this.top = [(i / (N - 1)) * 2 - 1, m.Y(h), (j / (N - 1)) * 2 - 1]; } }
    this.mid = this.top[1] * 0.3; this.yaw = from; this.pitch = 22; this.dist = DIST; this.last = 0;
    this.request();
  }
  // free: lo muove l'utente. Altrimenti gira piano da solo.
  setFree(on) { this.free = on; this.ease = this.n > 0; this.last = 0; this.request(); }
  request() { if (this.n && !this._raf) this._raf = requestAnimationFrame((t) => { this._raf = 0; this.step(t); this.draw(); }); }
  step(t) {
    const dt = this.last ? Math.min(0.1, (t - this.last) / 1000) : 0; this.last = t;
    if (!this.inView) { this.last = 0; return; }
    const spin = !this.free && !this.still, goal = this.free ? FULL_D : DIST;
    if (spin) this.yaw = (this.yaw + SPIN * dt) % 360;
    // passando da pagina a schermo intero e viceversa l'inquadratura cambia con dolcezza
    if (this.ease) {
      const k = this.still ? 1 : 1 - Math.exp(-5 * dt);
      this.pitch += (22 - this.pitch) * k; this.dist += (goal - this.dist) * k;
      this.ease = Math.abs(22 - this.pitch) > 0.05 || Math.abs(goal - this.dist) > 0.01;
    }
    if (spin || this.ease) this.request(); else this.last = 0;
  }
  draw() {
    const gl = this.gl, c = this.c, dpr = Math.min(devicePixelRatio || 1, 2), w = c.clientWidth, h = c.clientHeight;
    if (!w || !this.n) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    gl.viewport(0, 0, c.width, c.height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const a = this.yaw * DEG, p = this.pitch * DEG, cp = Math.cos(p), d = this.dist;
    const back = [Math.sin(a) * cp, Math.sin(p), -Math.cos(a) * cp]; // dal centro verso l'occhio
    const eye = [back[0] * d, back[1] * d + this.mid, back[2] * d];
    const right = [Math.cos(a), 0, Math.sin(a)].map((v) => -v); // orizzontale, a destra di chi guarda
    const up = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
    const dot = (u) => -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]);
    const V = new Float32Array([right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, dot(right), dot(up), dot(back), 1]);
    const f = 1 / Math.tan(17 * DEG), asp = w / h, fx = asp < 1.35 ? f : (f * 1.35) / asp, fy = fx * asp, nr = 0.05, fr = 20;
    const P = new Float32Array([fx, 0, 0, 0, 0, fy, 0, 0, 0, 0, (fr + nr) / (nr - fr), -1, 0, 0, (2 * fr * nr) / (nr - fr), 0]);
    const M = mul(P, V);
    gl.uniformMatrix4fv(this.um, false, M); gl.drawElements(gl.TRIANGLES, this.n, gl.UNSIGNED_SHORT, 0);
    const px = ([x, y, z]) => { const q = M[3] * x + M[7] * y + M[11] * z + M[15]; return [((M[0] * x + M[4] * y + M[8] * z + M[12]) / q + 1) * 0.5 * w, (1 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / q) * 0.5 * h]; };
    this.onDraw?.({ summit: px(this.top), north: px([0, -0.1, -1.12]), front: back[2] < -0.1 });
  }
  _bind() {
    const c = this.c, pts = new Map(); let pinch = 0;
    c.addEventListener('click', () => { if (!this.free) this.onTap?.(); });
    c.addEventListener('pointerdown', (e) => { if (!this.free) return; this.ease = false; pts.set(e.pointerId, [e.clientX, e.clientY]); c.setPointerCapture(e.pointerId); pinch = 0; });
    c.addEventListener('pointermove', (e) => {
      const o = pts.get(e.pointerId); if (!o) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) this.dist = Math.min(MAX_D, Math.max(MIN_D, (this.dist * pinch) / d));
        pinch = d;
      } else {
        this.yaw = (this.yaw + (e.clientX - o[0]) * 0.45 + 360) % 360;
        this.pitch = Math.min(80, Math.max(8, this.pitch + (e.clientY - o[1]) * 0.3));
      }
      this.request();
    });
    const up = (e) => { pts.delete(e.pointerId); pinch = 0; };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => { if (!this.free) return; e.preventDefault(); this.dist = Math.min(MAX_D, Math.max(MIN_D, this.dist * (1 + e.deltaY * 0.0015))); this.request(); }, { passive: false });
  }
}
