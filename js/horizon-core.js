// Calcolo dell'orizzonte (sagoma delle creste) e della visibilità delle cime.
// Stesso principio di PeakVisor: dal punto in cui ti trovi si "lanciano" raggi sul
// modello del terreno in tutte le direzioni, con curvatura terrestre e rifrazione.
import { R_EARTH, R_EFF, DEG, haversine, bearing } from './geo.js';
import { MAX_DIST } from './dem.js';

export const BINS = 3600;          // 0.1° per colonna
export const MAX_RIDGES = 16;      // creste memorizzate per direzione
const MIN_DIP = 0.12 * DEG;        // calo minimo per separare due creste

// Distanze campionate: passo fine vicino, poi crescita geometrica
export function sampleDistances(maxDist = MAX_DIST) {
  const out = [];
  let d = 25;
  while (d < maxDist) {
    out.push(d);
    d += Math.max(25, d * 0.011);
  }
  out.push(maxDist);
  return Float64Array.from(out);
}

export function computeHorizon(store, lat, lon, h0, { maxDist = MAX_DIST, onProgress } = {}) {
  const dists = sampleDistances(maxDist);
  const n = dists.length;
  const sinD = new Float64Array(n), cosD = new Float64Array(n), drop = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = dists[i] / R_EARTH;
    sinD[i] = Math.sin(a); cosD[i] = Math.cos(a);
    drop[i] = (dists[i] * dists[i]) / (2 * R_EFF);
  }
  const p1 = lat * DEG, sp1 = Math.sin(p1), cp1 = Math.cos(p1), l1 = lon * DEG;

  const horizon = new Float32Array(BINS);
  const horizonDist = new Float32Array(BINS);
  const rCount = new Uint8Array(BINS);
  const rAng = new Float32Array(BINS * MAX_RIDGES);
  const rDist = new Float32Array(BINS * MAX_RIDGES);

  for (let b = 0; b < BINS; b++) {
    const t = (b * 360 / BINS) * DEG, st = Math.sin(t), ct = Math.cos(t);
    let maxA = -Math.PI / 2, inRun = false, topA = 0, topD = 0, cnt = 0;
    const base = b * MAX_RIDGES;
    for (let i = 0; i < n; i++) {
      const sp2 = sp1 * cosD[i] + cp1 * sinD[i] * ct;
      const p2 = Math.asin(sp2);
      const l2 = l1 + Math.atan2(st * sinD[i] * cp1, cosD[i] - sp1 * sp2);
      const h = store.elev(p2 / DEG, l2 / DEG, dists[i]);
      if (h !== h) continue;
      const a = Math.atan2(h - h0 - drop[i], dists[i]);
      if (a > maxA) {
        maxA = a; inRun = true; topA = a; topD = dists[i];
      } else if (inRun && a < maxA - MIN_DIP) {
        // fine di un tratto visibile: il suo culmine è una cresta
        if (cnt < MAX_RIDGES) { rAng[base + cnt] = topA / DEG; rDist[base + cnt] = topD; cnt++; }
        else { rAng[base + MAX_RIDGES - 1] = topA / DEG; rDist[base + MAX_RIDGES - 1] = topD; }
        inRun = false;
      }
    }
    if (inRun) {
      const k = cnt < MAX_RIDGES ? cnt++ : MAX_RIDGES - 1;
      rAng[base + k] = topA / DEG; rDist[base + k] = topD;
    }
    rCount[b] = cnt;
    horizon[b] = maxA / DEG;
    horizonDist[b] = topD;
    if (onProgress && (b & 127) === 0) onProgress(b / BINS);
  }
  return { horizon, horizonDist, rCount, rAng, rDist };
}

// Visibilità di una singola cima: il raggio verso la vetta non deve essere ostruito.
export function peakVisibility(store, lat, lon, h0, peak, tolDeg = 0.08) {
  const d = haversine(lat, lon, peak.lat, peak.lon);
  if (d < 150 || d > MAX_DIST) return null;
  const az = bearing(lat, lon, peak.lat, peak.lon);
  let h = peak.ele;
  const demH = store.elev(peak.lat, peak.lon, d);
  if (!(h > 0)) h = demH;
  if (!(h === h)) return null;
  const peakA = Math.atan2(h - h0 - (d * d) / (2 * R_EFF), d);

  const t = az * DEG, st = Math.sin(t), ct = Math.cos(t);
  const p1 = lat * DEG, sp1 = Math.sin(p1), cp1 = Math.cos(p1), l1 = lon * DEG;
  let maxA = -Math.PI / 2, total = 0, have = 0;
  const stop = d * 0.985;
  for (let s = 25; s < stop; s += Math.max(25, s * 0.011)) {
    const a0 = s / R_EARTH, sd = Math.sin(a0), cd = Math.cos(a0);
    const sp2 = sp1 * cd + cp1 * sd * ct;
    const p2 = Math.asin(sp2);
    const l2 = l1 + Math.atan2(st * sd * cp1, cd - sp1 * sp2);
    total++;
    const hh = store.elev(p2 / DEG, l2 / DEG, s);
    if (hh !== hh) continue;
    have++;
    const a = Math.atan2(hh - h0 - (s * s) / (2 * R_EFF), s);
    if (a > maxA) maxA = a;
  }
  if (total > 0 && have / total < 0.8) return null; // dati del terreno insufficienti
  const margin = (peakA - maxA) / DEG;
  return { az, el: peakA / DEG, dist: d, h, visible: margin >= -tolDeg, margin };
}
