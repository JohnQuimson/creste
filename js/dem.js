// Modello digitale del terreno: tile "Terrarium" (AWS Open Data / Mapzen), multi-zoom.
import { lon2px, lat2px, tilesAround } from './geo.js';

export const DEM_CACHE = 'creste-dem-v1';
export const demUrl = (z, x, y) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

// Livelli di dettaglio: più vicino = più preciso.
// z12 ≈ 27 m/pixel, z10 ≈ 108 m, z9 ≈ 216 m, z8 ≈ 430 m (alle nostre latitudini)
export const LEVELS = [
  { z: 12, r: 12000 },
  { z: 10, r: 50000 },
  { z: 9, r: 120000 },
  { z: 8, r: 250000 },
];
export const MAX_DIST = 250000;

export function tilesForObserver(lat, lon, levels = LEVELS) {
  const out = [];
  for (const L of levels) out.push(...tilesAround(L.z, lat, lon, L.r));
  return out;
}

// Terreno fine (Mapterhorn, rilievi ufficiali): si scarica solo dove passano le creste visibili.
// z13 ≈ 7 m/pixel, z12 ≈ 14 m, z11 ≈ 27 m, z10 ≈ 54 m: circa 0,04° visti da dove sei
export const FINE_CACHE = 'creste-sky-v1';
export const fineUrl = (z, x, y) => `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`;
export const fineZoom = (d) => (d < 10000 ? 13 : d < 25000 ? 12 : d < 80000 ? 11 : 10);
const FS = 512, STEP = 6; // pixel per lato; quote salvate a sesti di metro, per stare in 16 bit

// Ordine di preferenza dei livelli in base alla distanza dall'osservatore
const PREF = [[12, 10, 9, 8], [10, 9, 12, 8], [9, 8, 10], [8, 9]];
const prefFor = (d) => PREF[d < 11000 ? 0 : d < 48000 ? 1 : d < 115000 ? 2 : 3];

export class TileStore {
  constructor() { this.tiles = new Map(); this.fine = new Map(); this.near = []; } // "z/x/y" -> Int16Array
  key(z, x, y) { return `${z}/${x}/${y}`; }
  has(z, x, y) { return this.tiles.has(this.key(z, x, y)); }
  set(z, x, y, data) { this.near[z] = null; this.tiles.set(this.key(z, x, y), data); }

  sampleZ(lat, lon, z) { return this.sampleXY(lon2px(lon, 0) / 256, lat2px(lat, 0) / 256, z); }
  sampleXY(u, v, z) {
    const n = 256 * 2 ** z, px = u * n, py = v * n;
    const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
    let m = this.near[z]; // ultimo pezzo usato a questo livello
    if (!m || m.x !== tx || m.y !== ty) m = this.near[z] = { x: tx, y: ty, t: this.tiles.get(`${z}/${tx}/${ty}`) };
    const t = m.t;
    if (!t) return NaN;
    let fx = px - tx * 256 - 0.5, fy = py - ty * 256 - 0.5;
    if (fx < 0) fx = 0; if (fy < 0) fy = 0;
    if (fx > 254.999) fx = 254.999; if (fy > 254.999) fy = 254.999;
    const ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy;
    const i = iy * 256 + ix;
    const a = t[i], b = t[i + 1], c = t[i + 256], d = t[i + 257];
    return (a * (1 - ax) + b * ax) * (1 - ay) + (c * (1 - ax) + d * ax) * ay;
  }

  // Terreno fine da coordinate Mercator 0..1, NaN se manca
  fineXY(u, v, dist) {
    const z = fineZoom(dist), n = 2 ** z, px = u * n, py = v * n, tx = Math.floor(px), ty = Math.floor(py), id = (tx * n + ty) * 32 + z;
    if (id !== this.lastId) { this.lastId = id; this.last = this.fine.get(`${z}/${tx}/${ty}`); } // quasi sempre è lo stesso pezzo di prima
    const t = this.last;
    if (!t) return NaN;
    const fx = Math.min(FS - 1.001, Math.max(0, (px - tx) * FS - 0.5)), fy = Math.min(FS - 1.001, Math.max(0, (py - ty) * FS - 0.5));
    const ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy, i = iy * FS + ix;
    return ((t[i] * (1 - ax) + t[i + 1] * ax) * (1 - ay) + (t[i + FS] * (1 - ax) + t[i + FS + 1] * ax) * ay) / STEP;
  }
  // Come elev, per chi ha già le coordinate Mercator
  elevXY(u, v, dist) {
    if (this.fine.size) { const h = this.fineXY(u, v, dist); if (h === h) return h; }
    for (const z of prefFor(dist)) { const h = this.sampleXY(u, v, z); if (h === h) return h; }
    return NaN;
  }
  setFine(list) { this.fine = new Map(list); this.lastId = -1; }

  // quota al punto, scegliendo il livello migliore per quella distanza
  elev(lat, lon, dist) {
    return this.elevXY(lon2px(lon, 0) / 256, lat2px(lat, 0) / 256, dist);
  }
}

// Decodifica RGBA Terrarium -> metri (Int16): h = R*256 + G + B/256 - 32768
export function decodeTerrarium(rgba) {
  const out = new Int16Array(65536);
  for (let i = 0, j = 0; i < 65536; i++, j += 4) {
    out[i] = Math.round(rgba[j] * 256 + rgba[j + 1] + rgba[j + 2] / 256 - 32768);
  }
  return out;
}

export async function decodeFine(blob) {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const ctx = new OffscreenCanvas(FS, FS).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0); bmp.close?.();
  const d = ctx.getImageData(0, 0, FS, FS).data, out = new Int16Array(FS * FS);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = Math.round((d[j] * 256 + d[j + 1] + d[j + 2] / 256 - 32768) * STEP);
  return out;
}

// Solo browser/worker: blob PNG -> Int16Array
export async function decodePngBlob(blob) {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(256, 256);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  bmp.close?.();
  return decodeTerrarium(ctx.getImageData(0, 0, 256, 256).data);
}
