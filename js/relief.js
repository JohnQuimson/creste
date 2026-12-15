// Modello 3D realistico di una vetta, in WebGL2 senza librerie e con proporzioni vere.
// Forma: Mapterhorn (rilievi ufficiali, 2 m in Valle d'Aosta e 5 m in Piemonte).
// Superficie: foto aeree stese sul terreno. Se manca la rete si ripiega sul terreno delle
// creste e su colori naturali ricavati da quota e pendenza.
import { DEM_CACHE, demUrl } from './dem.js';
import { DEG } from './geo.js';

const HALF = 3500;               // metà lato del terreno nitido, in metri: è anche l'unità del modello
const R = 6;                     // il paesaggio attorno arriva a 6 unità, 21 km
const G = 1024, M = 640;         // campioni di quota e vertici per lato
const TEX = 2048;                // lato della foto, in pixel (circa 3,4 m l'uno)
const NEAR = 0.36, MID = 2.1;    // foto fitta il doppio fino a 1,2 km dalla cima, più larga fino a 7 km
const CACHE = 'creste-3d-v1', MAX_TILES = 6000;
const DIST = 2.1, FULL_D = 1.9, MIN_D = 0.7, MAX_D = 4.5; // distanza dell'occhio
const SPIN = 11; // gradi al secondo quando gira da solo: un giro in circa mezzo minuto

const TERRAIN = (z, x, y) => `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`;
const SWISS = (z, x, y) => `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/${z}/${x}/${y}.jpeg`;
const IGN = (z, x, y) => `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}`;
const ESRI = (z, x, y) => `https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
const S2 = (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/${z}/${y}/${x}.jpg`;
const CREDIT = { swiss: '© swisstopo', ign: '© IGN', esri: 'Esri, Maxar, Earthstar Geographics' };

// --- dati ------------------------------------------------------------------------
async function get(url, signal, name = CACHE) {
  const c = await caches.open(name);
  const hit = await c.match(url); if (hit) return hit.blob();
  const r = await fetch(url, { mode: 'cors', signal });
  if (!r.ok) throw new Error(`${r.status}`);
  await c.put(url, r.clone()).catch(() => {}); // memoria piena: si mostra lo stesso
  return r.blob();
}

// Quote con i decimali: arrotondate al metro farebbero i gradini sui pendii
async function decode(blob, n) {
  const b = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas'); c.width = c.height = n;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(b, 0, 0); b.close?.();
  const d = x.getImageData(0, 0, n, n).data, h = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
  return h;
}

// Riquadro quadrato in coordinate Mercator normalizzate (0..1)
function square(lat, lon, half) {
  const s = Math.sin(lat * DEG), x = (lon + 180) / 360, y = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  const d = half / (40075016.7 * Math.cos(lat * DEG));
  return { x: x - d, y: y - d, size: 2 * d };
}
function tilesIn(q, z) {
  const n = 2 ** z, out = [];
  for (let y = Math.floor(q.y * n); y <= Math.floor((q.y + q.size) * n); y++) for (let x = Math.floor(q.x * n); x <= Math.floor((q.x + q.size) * n); x++) out.push([x, y]);
  return out;
}

async function heights(q, z, size, url, cache, signal) {
  const list = tilesIn(q, z), tiles = await Promise.all(list.map(async ([x, y]) => decode(await get(url(z, x, y), signal, cache), size)));
  const x0 = list[0][0], y0 = list[0][1], cols = list.at(-1)[0] - x0 + 1, rows = list.at(-1)[1] - y0 + 1, W = cols * size, H = rows * size, all = new Float32Array(W * H);
  list.forEach(([x, y], i) => { for (let r = 0; r < size; r++) all.set(tiles[i].subarray(r * size, r * size + size), ((y - y0) * size + r) * W + (x - x0) * size); });
  const n = 2 ** z * size, g = new Float32Array(G * G);
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    const fx = Math.min(W - 1.001, Math.max(0, (q.x + (q.size * i) / (G - 1)) * n - x0 * size - 0.5)), fy = Math.min(H - 1.001, Math.max(0, (q.y + (q.size * j) / (G - 1)) * n - y0 * size - 0.5));
    const ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy, k = iy * W + ix;
    g[j * G + i] = (all[k] * (1 - ax) + all[k + 1] * ax) * (1 - ay) + (all[k + W] * (1 - ax) + all[k + W + 1] * ax) * ay;
  }
  return g;
}

async function first(q, sources, signal) {
  for (const s of sources) try { const g = await heights(q, ...s, signal); g.fine = s[2] === TERRAIN; return g; } catch (e) { if (signal?.aborted) throw e; }
  return null;
}
// Quote attorno alla cima (g) e del paesaggio più lontano (far); null se non c'è né la rete né una copia salvata
export async function loadGrid(lat, lon, signal) {
  const q = square(lat, lon, HALF), qf = square(lat, lon, HALF * R);
  const [g, far] = await Promise.all([
    first(q, [[13, 512, TERRAIN, CACHE], [12, 256, demUrl, DEM_CACHE], [10, 256, demUrl, DEM_CACHE]], signal),
    first(qf, [[10, 512, TERRAIN, CACHE], [10, 256, demUrl, DEM_CACHE], [9, 256, demUrl, DEM_CACHE]], signal)]);
  return g && { g, far, q, qf, qn: square(lat, lon, HALF * NEAR), qm: square(lat, lon, HALF * MID) };
}

// Una fonte va bene solo se copre tutto il riquadro: fuori copertura i pezzi sono bianchi
async function covers(url, q, signal) {
  const n = 2 ** 15, at = [0.02, 0.5, 0.98];
  const r = await Promise.all(at.flatMap((b) => at.map(async (a) => {
    try { return (await get(url(15, Math.floor((q.x + q.size * a) * n), Math.floor((q.y + q.size * b) * n)), signal)).size > 2200; }
    catch (e) { if (signal?.aborted) throw e; return false; }
  })));
  return r.every(Boolean);
}
async function mosaic(url, q, z, px, signal) {
  const c = document.createElement('canvas'); c.width = c.height = px;
  const ctx = c.getContext('2d'), n = 2 ** z, k = px / q.size; let bad = 0;
  const list = tilesIn(q, z);
  await Promise.all(list.map(async ([x, y]) => {
    try {
      const b = await createImageBitmap(await get(url(z, x, y), signal));
      const X = Math.round((x / n - q.x) * k), Y = Math.round((y / n - q.y) * k);
      ctx.drawImage(b, X, Y, Math.round(((x + 1) / n - q.x) * k) - X, Math.round(((y + 1) / n - q.y) * k) - Y); b.close?.();
    } catch (e) { if (signal?.aborted) throw e; bad++; }
  }));
  return bad > list.length * 0.03 ? null : c;
}

// Foto della superficie: { img, near, mid, ref, far, trust, credit }. ref e far vengono dal satellite: il primo
// dà i colori alla foto nitida, il secondo veste il paesaggio attorno
export async function loadPhoto({ q, qf, qn, qm }, signal) {
  const pick = async (a) => ((await covers(SWISS, a, signal)) ? ['swiss', SWISS] : (await covers(IGN, a, signal)) ? ['ign', IGN] : ['esri', ESRI]);
  const src = await pick(q), wide = src[0] === 'esri' ? src : await pick(qm);
  const [img, near, mid, ref, far] = await Promise.all([mosaic(src[1], q, 15, TEX, signal), mosaic(src[1], qn, 16, 1536, signal), mosaic(wide[1], qm, 14, TEX, signal), mosaic(S2, q, 13, 512, signal), mosaic(S2, qf, 12, 1536, signal)]);
  return img && { img, near, mid, ref, far, trust: src[0] === 'esri' ? 0 : 0.5, credit: `${[...new Set([CREDIT[src[0]], CREDIT[wide[0]]])].join(', ')}, Sentinel-2 cloudless 2024 di EOX` };
}

// Salva i pezzi per rivedere il modello senza rete
export async function prefetch3D(peaks) {
  let ok = peaks.length > 0;
  for (const p of peaks) try { const grid = await loadGrid(p.lat, p.lon); if (!grid || !(await loadPhoto(grid))) ok = false; } catch { ok = false; }
  await trim().catch(() => {}); return ok;
}
export async function trim() {
  const c = await caches.open(CACHE), keys = await c.keys();
  if (keys.length > MAX_TILES) for (const k of keys.slice(0, keys.length - MAX_TILES)) await c.delete(k); // prima i più vecchi
}

// --- preparazione ------------------------------------------------------------------
function blur(src, n, r) { // media mobile nelle due direzioni
  const t = new Float32Array(n * n), o = new Float32Array(n * n);
  for (const [a, b, s, d] of [[src, t, 1, n], [t, o, n, 1]]) for (let l = 0; l < n; l++) {
    const at = (i) => a[l * d + Math.min(n - 1, Math.max(0, i)) * s]; let sum = 0;
    for (let i = -r; i <= r; i++) sum += at(i);
    for (let i = 0; i < n; i++) { b[l * d + i * s] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
  }
  return o;
}
const SUN = [0.50, 0.66, 0.56]; // da sud-est, come nelle foto aeree
// Normale (rg), luce del cielo che arriva nelle conche (b), sole o ombra portata (a)
function surface(g, half) {
  const d = new Uint8Array(G * G * 4), st = (2 * half) / (G - 1), z = st / 6.84, b1 = blur(g, G, 6), b2 = blur(g, G, 30);
  // ombre: da sud verso nord si porta avanti la quota sotto cui il sole non arriva
  const sh = new Float32Array(G * G).fill(-1e4), dx = SUN[0] / SUN[2], drop = (SUN[1] / SUN[2]) * st;
  for (let j = G - 2; j >= 0; j--) for (let i = 0; i < G; i++) {
    const f = Math.min(G - 1.001, i + dx), a = f | 0, t = f - a, k = (j + 1) * G + a;
    sh[j * G + i] = Math.max(g[k] * (1 - t) + g[k + 1] * t, sh[k] * (1 - t) + sh[k + 1] * t) - drop;
  }
  for (let j = 0, k = 0; j < G; j++) for (let i = 0; i < G; i++, k++) {
    const w = i ? k - 1 : k, e = i < G - 1 ? k + 1 : k, n = j ? k - G : k, s = j < G - 1 ? k + G : k;
    const nx = (g[w] - g[e]) / ((e - w) * st), nz = (g[n] - g[s]) / (((s - n) / G) * st), l = Math.hypot(nx, 1, nz);
    const sky = 0.80 + (g[k] - b1[k]) / (90 * z) + (g[k] - b2[k]) / (520 * z);
    d[k * 4] = (nx / l) * 127.5 + 127.5; d[k * 4 + 1] = (nz / l) * 127.5 + 127.5;
    d[k * 4 + 2] = 255 * Math.min(1, Math.max(0.3, sky)); d[k * 4 + 3] = 255 * Math.min(1, Math.max(0, 1 - (sh[k] - g[k]) / (14 * z)));
  }
  return d;
}

const VS = `#version 300 es
in vec3 p; uniform mat4 m; uniform vec3 eye; out vec3 w; out float dist;
void main(){ w=p; dist=length(p-eye); gl_Position=m*vec4(p,1.); }`;
const SKY = `
vec3 air(vec3 d){ float y=max(0.,d.y); return mix(vec3(.36,.50,.68),vec3(.045,.135,.36),1.-exp(-y*4.5)); }
vec3 film(vec3 c){ c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); return pow(clamp(c,0.,1.),vec3(1./2.2)); }`;
const FS = `#version 300 es
precision highp float;
in vec3 w; in float dist; out vec4 o;
uniform sampler2D surf, photo, ref, surfFar, photoFar, photoNear, photoMid; uniform float mixPhoto, hasRef, hasNear, hasMid, trust, hasFar, base; uniform vec3 eye, sun;
${SKY}
vec3 lin(vec3 c){ return pow(c,vec3(2.2)); }
float lum(vec3 c){ return dot(c,vec3(.25,.65,.10)); }
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+17.; a*=.5; } return s; }
float hash3(vec3 p){ p=fract(p*vec3(.1031,.11369,.13787)); p+=dot(p,p.yzx+19.19); return fract((p.x+p.y)*p.z); }
float noise3(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); vec2 e=vec2(0,1);
  return mix(mix(mix(hash3(i),hash3(i+e.yxx),f.x),mix(hash3(i+e.xyx),hash3(i+e.yyx),f.x),f.y),mix(mix(hash3(i+e.xxy),hash3(i+e.yxy),f.x),mix(hash3(i+e.xyy),hash3(i+e.yyy),f.x),f.y),f.z); }
float crag(vec3 p){ return noise3(p*.45)*.40+noise3(p*1.3)*.34+noise3(p*3.1+7.)*.26; }
// dettaglio dalla foto nitida, colore d'insieme da tint: spariscono le giunture fra voli
// diversi, si schiariscono le ombre nere e la neve bruciata ritrova i toni
vec3 dress(vec3 f,vec3 wide,vec3 tint,float own){
  float k=(lum(f)+.015)/lum(wide); vec3 c=f*lum(tint)/max(.02,lum(f));
  return mix(tint,c,.25+own*.5)*clamp(pow(k,1.1),.3,2.6);
}
void main(){
  vec2 uv=w.xz*.5+.5, uf=w.xz*(.5/${R}.)+.5;
  float inner=1.-smoothstep(.86,.98,max(abs(w.x),abs(w.z))); // dove c'è il terreno nitido
  vec4 s=texture(surf,uv), sf=texture(surfFar,uf); s=mix(sf,s,hasFar>.5?inner:1.);
  vec3 N; N.xz=s.rg*2.-1.; N.y=sqrt(max(.02,1.-dot(N.xz,N.xz))); N=normalize(N);
  float h=base+w.y*${HALF}., n=fbm(w.xz*60.), steep=1.-N.y;
  // colori naturali, quando la foto non c'è
  vec3 rock=mix(vec3(.13,.12,.11),vec3(.29,.27,.245),n), grass=mix(vec3(.07,.10,.035),vec3(.16,.17,.07),n), wood=vec3(.025,.05,.02)*(.6+n);
  vec3 c=mix(wood,grass,smoothstep(1700.,2150.,h+n*300.));
  c=mix(c,rock,max(smoothstep(.22,.42,steep+n*.1),smoothstep(2350.,2900.,h+n*400.)));
  c=mix(c,vec3(.78,.82,.88),smoothstep(3050.,3500.,h+n*350.)*(1.-smoothstep(.30,.50,steep)));
  if(mixPhoto>0.){
    vec2 un=w.xz*(.5/${NEAR})+.5, um=w.xz*(.5/${MID})+.5; float side=max(abs(w.x),abs(w.z));
    vec3 f=lin(texture(photo,uv).rgb), wide=lin(textureLod(photo,uv,4.).rgb)+.015, tint=wide;
    if(hasNear>.5) f=mix(f,lin(texture(photoNear,un).rgb),1.-smoothstep(.80,.98,side/${NEAR}));
    if(hasRef>.5) tint=lin(textureLod(ref,uv,1.5).rgb)+.004;
    tint=mix(tint,pow(wide,vec3(1.75))*1.02,hasRef>.5?trust:1.); // le foto estive svizzere e francesi hanno già colori buoni
    f=dress(f,wide,tint,trust);
    // più lontano: foto meno fitta, poi solo il satellite
    vec3 sat=lin(texture(photoFar,uf).rgb)+.004, ff=sat*(.82+.36*n);
    if(hasMid>.5) ff=mix(ff,dress(lin(texture(photoMid,um).rgb),lin(textureLod(photoMid,um,3.).rgb)+.015,sat,0.),1.-smoothstep(.75,.98,side/${MID}));
    if(hasFar>.5){ f=mix(ff,f,inner); tint=mix(sat,tint,inner); }
    float l=lum(f); f=mix(vec3(l)*mix(vec3(1.04,1.,.93),vec3(.97,1.,1.05),smoothstep(.25,.55,l)),f,mix(.72,.35,smoothstep(.10,.40,l))); // il satellite carica troppo i verdi
    f=f/(1.+.6*l);
    // sulle pareti la foto dall'alto si stira: lì conta la roccia, col tono della foto
    float wall=smoothstep(.34,.60,steep+(n-.5)*.12), tone=lum(tint);
    vec3 stone=mix(vec3(1.07,1.,.91),tint/max(.02,tone),.35)*clamp(tone,.07,.18)*(.65+.7*n);
    f=mix(f,stone,wall*.7*(hasFar>.5?.4+.6*inner:1.));
    c=mix(c,f,mixPhoto);
  }
  // grana: piccole variazioni di tono e di inclinazione che il rilievo non può contenere
  float rough=mix(.10,1.,smoothstep(.22,.55,steep))*exp(-dist*.35);
  if(rough>.04){
    vec3 q=w*vec3(130.,85.,130.); float g0=crag(q); c*=1.+(g0-.5)*1.15*rough;
    vec3 b=vec3(crag(q+vec3(.2,0,0)),crag(q+vec3(0,.2,0)),crag(q+vec3(0,0,.2)))-g0; b-=N*dot(b,N); N=normalize(N-b*4.2*rough);
  }
  float d=max(0.,dot(N,sun))*s.a;
  vec3 light=vec3(1.78,1.62,1.40)*d+vec3(.26,.35,.50)*s.b*(.6+.4*N.y)+vec3(.12,.11,.09)*(1.-N.y);
  c*=light*mix(.7,1.,s.b);
  // aria: azzurra con la distanza, più densa in basso, fino a confondersi con l'orizzonte
  vec3 V=normalize(w-eye);
  float haze=1.-exp(-max(0.,dist-1.5)*mix(.15,.065,clamp(w.y*.8,0.,1.)));
  float end=hasFar>.5?${R}.:1.; haze=max(haze,smoothstep(.62,.97,length(w.xz)/end));
  c=mix(c,air(vec3(0.)),haze);
  c=film(c); float g=dot(c,vec3(.3,.59,.11)); o=vec4(mix(vec3(g),c,1.08),1.);
}`;
// Cielo: un triangolo che copre tutto, colorato secondo la direzione dello sguardo
const VS_SKY = `#version 300 es
uniform mat3 ray; out vec3 d;
void main(){ vec2 q=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); d=ray*vec3(q,1.); gl_Position=vec4(q,1.,1.); }`;
const FS_SKY = `#version 300 es
precision highp float; in vec3 d; out vec4 o;
${SKY}
void main(){ // un filo di grana evita le strisce nelle sfumature
  float g=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453); o=vec4(film(air(normalize(d)))+(g-.5)/120.,1.); }`;

let INDEX; // uguale per tutte le vette
function indices() {
  if (INDEX) return INDEX;
  INDEX = new Uint32Array((M - 1) * (M - 1) * 6); let k = 0;
  for (let j = 0; j < M - 1; j++) for (let i = 0; i < M - 1; i++) { const a = j * M + i; INDEX.set([a, a + M, a + 1, a + 1, a + M, a + M + 1], k); k += 6; }
  return INDEX;
}
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };

// --- disegno ------------------------------------------------------------------------
export class Relief {
  // onDraw({summit, north, front}): posizioni in pixel, per i segni sopra il disegno
  constructor(canvas, onDraw) {
    this.c = canvas; this.onDraw = onDraw; this.yaw = 180; this.pitch = this.low = 15; this.dist = DIST; this.n = 0; this.photo = 0;
    this.free = false; this.inView = true; this.res = 1; this.slow = 0; this.still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false }));
    if (!gl) return;
    this._init(); this._bind();
    // iOS può togliere la memoria grafica a una pagina in sottofondo
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.n = 0; });
    canvas.addEventListener('webglcontextrestored', () => { this._init(); this.onLost?.(); });
    new ResizeObserver(() => this.request()).observe(canvas);
    // fuori dallo schermo si ferma, per non consumare batteria
    new IntersectionObserver(([e]) => { this.inView = e.isIntersecting; this.request(); }).observe(canvas);
  }
  _init() {
    const gl = this.gl;
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const link = (vs, fs) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); return p; };
    this.sky = link(VS_SKY, FS_SKY); this.ray = gl.getUniformLocation(this.sky, 'ray');
    const pr = (this.pr = link(VS, FS)); gl.useProgram(pr);
    this.u = {}; for (const k of ['m', 'eye', 'sun', 'surf', 'photo', 'ref', 'surfFar', 'photoFar', 'photoNear', 'photoMid', 'hasNear', 'hasMid', 'trust', 'mixPhoto', 'hasRef', 'hasFar', 'base']) this.u[k] = gl.getUniformLocation(pr, k);
    gl.uniform3fv(this.u.sun, SUN.map((v) => v / Math.hypot(...SUN)));
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices(), gl.STATIC_DRAW);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.clearColor(0.055, 0.059, 0.063, 1);
    const an = gl.getExtension('EXT_texture_filter_anisotropic');
    this.tex = ['surf', 'photo', 'ref', 'surfFar', 'photoFar', 'photoNear', 'photoMid'].map((k, i) => {
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(this.u[k], i);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 200, 128]));
      for (const [p, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
      if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      gl.generateMipmap(gl.TEXTURE_2D); return t;
    });
  }
  clear() { this.n = 0; this.photo = this.photoGoal = 0; if (this.gl) this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT); }

  // from: azimut dalla cima verso chi guarda, così si parte dal versante che vedi tu
  show({ g, far }, from) {
    const gl = this.gl; let lo = Infinity;
    for (const v of g) if (v < lo) lo = v;
    const pick = (a, u, v) => { // u, v da -1 a 1
      const x = Math.min(G - 1.001, Math.max(0, (u * 0.5 + 0.5) * (G - 1))), y = Math.min(G - 1.001, Math.max(0, (v * 0.5 + 0.5) * (G - 1))), i = x | 0, j = y | 0, s = x - i, t = y - j, k = j * G + i;
      return (a[k] * (1 - s) + a[k + 1] * s) * (1 - t) + (a[k + G] * (1 - s) + a[k + G + 1] * s) * t;
    };
    const height = (this.height = (x, z) => {
      const t = far ? Math.min(1, Math.max(0, (0.98 - Math.max(Math.abs(x), Math.abs(z))) / 0.12)) : 1, k = t * t * (3 - 2 * t);
      return ((k ? pick(g, x, z) * k : 0) + (k < 1 ? pick(far, x / R, z / R) * (1 - k) : 0) - lo) / HALF;
    });
    // vertici fitti attorno alla vetta e via via più radi verso l'orizzonte
    const ax = Float32Array.from({ length: M }, (_, i) => { const t = (i / (M - 1)) * 2 - 1, a = Math.abs(t), e = (a - 0.7) / 0.3; return a <= 0.7 || !far ? t / (far ? 0.7 : 1) : Math.sign(t) * (1 + e * 0.43 + e * e * (R - 1.43)); });
    const pos = new Float32Array(M * M * 3);
    for (let j = 0, k = 0; j < M; j++) for (let i = 0; i < M; i++) { pos[k++] = ax[i]; pos[k++] = height(ax[i], ax[j]); pos[k++] = ax[j]; }
    // vetta: il punto più alto entro ~150 m dalle coordinate
    let best = -1; for (let k = 0; k < pos.length; k += 3) if (pos[k + 1] > best && Math.hypot(pos[k], pos[k + 2]) < 150 / HALF) { best = pos[k + 1]; this.top = [pos[k], best, pos[k + 2]]; }
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    for (const [i, a, half] of [[0, g, HALF], [3, far, HALF * R]]) if (a) { gl.activeTexture(gl.TEXTURE0 + i); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, G, G, 0, gl.RGBA, gl.UNSIGNED_BYTE, surface(a, half)); gl.generateMipmap(gl.TEXTURE_2D); }
    gl.uniform1f(this.u.base, lo); gl.uniform1f(this.u.hasFar, far ? 1 : 0); this.n = INDEX.length;
    this.mid = Math.max(0, best - 0.22); this.low = this.clearPitch(); this.yaw = from; this.pitch = this.low; this.dist = DIST; this.last = 0;
    this.request();
  }
  // Inclinazione più bassa da cui la vetta si vede per quasi tutto il giro, senza montagne davanti
  clearPitch() {
    for (let p = 11; p < 30; p++) {
      let hidden = 0;
      for (let a = 0; a < 360; a += 6) {
        const e = [Math.sin(a * DEG) * Math.cos(p * DEG) * DIST, this.mid + Math.sin(p * DEG) * DIST, -Math.cos(a * DEG) * Math.cos(p * DEG) * DIST];
        for (let t = 0; t < 0.95; t += 0.03) if (e[1] + (this.top[1] - e[1]) * t < this.height(e[0] * (1 - t), e[2] * (1 - t)) + 0.1 * (1 - t)) { hidden++; break; }
      }
      if (hidden <= 2) return p;
    }
    return 30;
  }
  setPhoto({ img, ref, far, near, mid, trust }) {
    const gl = this.gl;
    for (const [i, s] of [[1, img], [2, ref], [4, far], [5, near], [6, mid]]) if (s) { gl.activeTexture(gl.TEXTURE0 + i); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s); gl.generateMipmap(gl.TEXTURE_2D); s.width = s.height = 0; }
    gl.uniform1f(this.u.hasRef, ref ? 1 : 0); gl.uniform1f(this.u.hasNear, near ? 1 : 0); gl.uniform1f(this.u.hasMid, mid ? 1 : 0); gl.uniform1f(this.u.trust, trust); this.photoGoal = 1; this.request();
  }
  // free: lo muove l'utente. Altrimenti gira piano da solo.
  setFree(on) { this.free = on; this.ease = this.n > 0; this.last = 0; this.request(); }
  request() { if (this.n && !this._raf) this._raf = requestAnimationFrame((t) => { this._raf = 0; this.step(t); this.draw(); }); }
  step(t) {
    const dt = this.last ? Math.min(0.1, (t - this.last) / 1000) : 0; this.last = t;
    if (!this.inView) { this.last = 0; return; }
    // telefono lento: meno pixel, così il giro resta fluido
    if (dt) { this.slow = Math.max(0, this.slow + (dt > 0.04 ? 1 : -1)); if (this.slow > 15 && this.res > 0.55) { this.res *= 0.8; this.slow = 0; } }
    const spin = !this.free && !this.still, goal = this.free ? FULL_D : DIST, fade = this.photo < this.photoGoal;
    if (spin) this.yaw = (this.yaw + SPIN * dt) % 360;
    if (fade) this.photo = Math.min(1, this.photo + dt * 1.6); // la foto compare sfumando
    // passando da pagina a schermo intero e viceversa l'inquadratura cambia con dolcezza
    if (this.ease) {
      const k = this.still ? 1 : 1 - Math.exp(-5 * dt);
      this.pitch += (this.low - this.pitch) * k; this.dist += (goal - this.dist) * k;
      this.ease = Math.abs(this.low - this.pitch) > 0.05 || Math.abs(goal - this.dist) > 0.01;
    }
    if (spin || this.ease || fade) this.request(); else this.last = 0;
  }
  draw() {
    const gl = this.gl, c = this.c, dpr = Math.min(devicePixelRatio || 1, 2) * this.res, w = c.clientWidth, h = c.clientHeight;
    if (!w || !this.n) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    gl.viewport(0, 0, c.width, c.height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const a = this.yaw * DEG, p = this.pitch * DEG, cp = Math.cos(p), d = this.dist;
    const back = [Math.sin(a) * cp, Math.sin(p), -Math.cos(a) * cp]; // dal centro verso l'occhio
    const eye = [back[0] * d, back[1] * d + this.mid, back[2] * d];
    eye[1] = Math.max(eye[1], this.height(eye[0], eye[2]) + 0.07); // mai sotto terra
    const right = [Math.cos(a), 0, Math.sin(a)].map((v) => -v); // orizzontale, a destra di chi guarda
    const up = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
    const dot = (u) => -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]);
    const V = new Float32Array([right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, dot(right), dot(up), dot(back), 1]);
    const f = 1 / Math.tan(17 * DEG), asp = w / h, fx = asp < 1.35 ? f : (f * 1.35) / asp, fy = fx * asp, nr = 0.04, fr = 24;
    const lift = asp < 0.7 ? 0.16 : 0; // in verticale la vetta sta a metà schermo, con meno primo piano
    const P = new Float32Array([fx, 0, 0, 0, 0, fy, 0, 0, 0, lift, (fr + nr) / (nr - fr), -1, 0, 0, (2 * fr * nr) / (nr - fr), 0]);
    const m = mul(P, V), u = this.u;
    gl.uniformMatrix4fv(u.m, false, m); gl.uniform3fv(u.eye, eye); gl.uniform1f(u.mixPhoto, this.photo);
    gl.drawElements(gl.TRIANGLES, this.n, gl.UNSIGNED_INT, 0);
    gl.useProgram(this.sky); gl.uniformMatrix3fv(this.ray, false, [...right.map((v) => v / fx), ...up.map((v) => v / fy), ...back.map((v, i) => -v + (up[i] * lift) / fy)]);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.useProgram(this.pr);
    const px = ([x, y, z]) => { const q = m[3] * x + m[7] * y + m[11] * z + m[15]; return [((m[0] * x + m[4] * y + m[8] * z + m[12]) / q + 1) * 0.5 * w, (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / q) * 0.5 * h]; };
    this.onDraw?.({ summit: px(this.top), north: px([0, this.height(0, -1.04) + 0.03, -1.04]), front: back[2] < -0.1 });
  }
  _bind() {
    const c = this.c, pts = new Map(); let pinch = 0;
    const zoom = (k) => { this.dist = Math.min(MAX_D, Math.max(MIN_D, this.dist * k)); };
    c.addEventListener('click', () => { if (!this.free) this.onTap?.(); });
    c.addEventListener('pointerdown', (e) => { if (!this.free) return; this.ease = false; pts.set(e.pointerId, [e.clientX, e.clientY]); c.setPointerCapture(e.pointerId); pinch = 0; });
    c.addEventListener('pointermove', (e) => {
      const o = pts.get(e.pointerId); if (!o) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) zoom(pinch / d);
        pinch = d;
      } else {
        const k = Math.min(1, this.dist / FULL_D); // da vicino gira più piano
        this.yaw = (this.yaw + (e.clientX - o[0]) * 0.45 * k + 360) % 360;
        this.pitch = Math.min(80, Math.max(5, this.pitch + (e.clientY - o[1]) * 0.3 * k));
      }
      this.request();
    });
    const up = (e) => { pts.delete(e.pointerId); pinch = 0; };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => { if (!this.free) return; e.preventDefault(); zoom(1 + e.deltaY * 0.0015); this.request(); }, { passive: false });
  }
}
