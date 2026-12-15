// Geometria di base: sfera terrestre, tile Web Mercator, vettori di direzione.
export const R_EARTH = 6371008.8;
export const REFRACTION_K = 0.13; // coefficiente di rifrazione atmosferica standard
export const R_EFF = R_EARTH / (1 - REFRACTION_K);
export const DEG = Math.PI / 180;

export function haversine(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG, p2 = lat2 * DEG;
  const dp = p2 - p1, dl = (lon2 - lon1) * DEG;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Azimut iniziale in gradi (0 = nord, senso orario)
export function bearing(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG, p2 = lat2 * DEG, dl = (lon2 - lon1) * DEG;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) / DEG + 360) % 360;
}

export function destination(lat, lon, brgDeg, dist) {
  const d = dist / R_EARTH, t = brgDeg * DEG, p1 = lat * DEG, l1 = lon * DEG;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
  const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 / DEG, l2 / DEG];
}

// Angolo di elevazione (radianti) di un punto a quota h, distanza d, visto da quota h0,
// tenendo conto di curvatura terrestre e rifrazione.
export function elevAngle(h, h0, d) {
  return Math.atan2(h - h0 - (d * d) / (2 * R_EFF), d);
}

// --- Tile Web Mercator ---
export function lon2px(lon, z) { return ((lon + 180) / 360) * 256 * 2 ** z; }
export function lat2px(lat, z) {
  const r = lat * DEG;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 256 * 2 ** z;
}

export function tilesForBBox(z, s, w, n, e) {
  const x0 = Math.floor(lon2px(w, z) / 256), x1 = Math.floor(lon2px(e, z) / 256);
  const y0 = Math.floor(lat2px(n, z) / 256), y1 = Math.floor(lat2px(s, z) / 256);
  const out = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([z, x, y]);
  return out;
}

export function bboxAround(lat, lon, radius) {
  const dLat = radius / 111320;
  const dLon = radius / (111320 * Math.cos(lat * DEG));
  return [lat - dLat, lon - dLon, lat + dLat, lon + dLon]; // s, w, n, e
}

export function tilesAround(z, lat, lon, radius) {
  const [s, w, n, e] = bboxAround(lat, lon, radius);
  return tilesForBBox(z, s, w, n, e);
}

// Come tilesAround, ma solo i tile che toccano davvero il cerchio (niente angoli sprecati)
export function tilesInCircle(z, lat, lon, radius) {
  const px = lon2px(lon, z) / 256, py = lat2px(lat, z) / 256;
  const r = radius / ((2 * Math.PI * R_EARTH * Math.cos(lat * DEG)) / 2 ** z);
  return tilesAround(z, lat, lon, radius).filter(([, x, y]) => {
    const dx = Math.max(x - px, 0, px - x - 1), dy = Math.max(y - py, 0, py - y - 1);
    return dx * dx + dy * dy <= r * r;
  });
}

// Direzione (azimut/elevazione in gradi) -> vettore unitario ENU (x est, y nord, z su)
export function dirVec(azDeg, elDeg) {
  const a = azDeg * DEG, e = elDeg * DEG, c = Math.cos(e);
  return [Math.sin(a) * c, Math.cos(a) * c, Math.sin(e)];
}
export function vecToAzEl(v) {
  const az = (Math.atan2(v[0], v[1]) / DEG + 360) % 360;
  const el = Math.asin(Math.max(-1, Math.min(1, v[2]))) / DEG;
  return [az, el];
}

export function angDiff(a, b) { // a-b in [-180,180)
  return ((a - b + 540) % 360) - 180;
}

export function fmtKm(m) {
  if (m < 1000) return `${Math.round(m)} m`;
  const km = m / 1000;
  return `${km.toLocaleString('it-IT', { maximumFractionDigits: km < 20 ? 1 : 0 })} km`;
}
