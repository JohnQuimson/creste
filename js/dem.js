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

// Ordine di preferenza dei livelli in base alla distanza dall'osservatore
function prefFor(d) {
  if (d < 11000) return [12, 10, 9, 8];
  if (d < 48000) return [10, 9, 12, 8];
  if (d < 115000) return [9, 8, 10];
  return [8, 9];
}

export class TileStore {
  constructor() { this.tiles = new Map(); } // "z/x/y" -> Int16Array(65536) | null
  key(z, x, y) { return `${z}/${x}/${y}`; }
  has(z, x, y) { return this.tiles.has(this.key(z, x, y)); }
  set(z, x, y, data) { this.tiles.set(this.key(z, x, y), data); }

  sampleZ(lat, lon, z) {
    const px = lon2px(lon, z), py = lat2px(lat, z);
    const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
    const t = this.tiles.get(`${z}/${tx}/${ty}`);
    if (!t) return NaN;
    let fx = px - tx * 256 - 0.5, fy = py - ty * 256 - 0.5;
    if (fx < 0) fx = 0; if (fy < 0) fy = 0;
    if (fx > 254.999) fx = 254.999; if (fy > 254.999) fy = 254.999;
    const ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy;
    const i = iy * 256 + ix;
    const a = t[i], b = t[i + 1], c = t[i + 256], d = t[i + 257];
    return (a * (1 - ax) + b * ax) * (1 - ay) + (c * (1 - ax) + d * ax) * ay;
  }

  // quota al punto, scegliendo il livello migliore per quella distanza
  elev(lat, lon, dist) {
    const pref = prefFor(dist);
    for (let k = 0; k < pref.length; k++) {
      const v = this.sampleZ(lat, lon, pref[k]);
      if (v === v) return v; // non NaN
    }
    return NaN;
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

// Solo browser/worker: blob PNG -> Int16Array
export async function decodePngBlob(blob) {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(256, 256);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  bmp.close?.();
  return decodeTerrarium(ctx.getImageData(0, 0, 256, 256).data);
}
