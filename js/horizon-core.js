// Calcolo dell'orizzonte (sagoma delle creste) e della visibilità delle cime.
// Stesso principio di PeakVisor: dal punto in cui ti trovi si "lanciano" raggi sul
// modello del terreno in tutte le direzioni, con curvatura terrestre e rifrazione.
import { R_EARTH, R_EFF, DEG, haversine, bearing, destination, lon2px, lat2px } from './geo.js';
import { MAX_DIST, fineZoom } from './dem.js';

export const BINS = 3600;          // 0.1° per colonna, nel primo calcolo
export const RIDGE_BINS = 7200, SKY_BINS = 14400; // creste e linea del cielo rifinite: 0,05° e 0,025°
export const MAX_RIDGES = 16;      // creste memorizzate per direzione
const MIN_DIP = 0.12 * DEG;        // calo minimo per separare due creste

// Quanto il terreno grossolano può sbagliare, visto da lontano: sotto questo margine un tratto
// nascosto potrebbe in realtà spuntare, quindi va ricalcolato col terreno fine. In pianura
// l'errore è di pochi metri, fra le montagne cresce con il dislivello attorno.
const slack = (d, relief) => Math.min((d < 3000 ? 12 : 1.5) * DEG, Math.min(180, 6 + relief * 0.4) / d + 0.02 * DEG);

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
  // tratti da rifinire lungo ogni raggio: 1 = forse visibile, 2 = forse sulla linea del cielo
  const flags = new Uint8Array(BINS * n), prof = new Float64Array(n), hs = new Float64Array(n);

  for (let b = 0; b < BINS; b++) {
    const t = (b * 360 / BINS) * DEG, st = Math.sin(t), ct = Math.cos(t);
    let maxA = -Math.PI / 2, inRun = false, topA = 0, topD = 0, cnt = 0;
    const base = b * MAX_RIDGES;
    for (let i = 0; i < n; i++) {
      const sp2 = sp1 * cosD[i] + cp1 * sinD[i] * ct;
      const p2 = Math.asin(sp2);
      const l2 = l1 + Math.atan2(st * sinD[i] * cp1, cosD[i] - sp1 * sp2);
      const h = store.elev(p2 / DEG, l2 / DEG, dists[i]);
      prof[i] = -9; hs[i] = h;
      if (h !== h) continue;
      const a = Math.atan2(h - h0 - drop[i], dists[i]);
      prof[i] = a;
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
    for (let i = 0, run = -9; i < n; i++) {
      if (prof[i] === -9) continue;
      let lo = hs[i], hi = lo;
      for (let k = Math.max(0, i - 2); k <= i + 2 && k < n; k++) { if (hs[k] < lo) lo = hs[k]; if (hs[k] > hi) hi = hs[k]; }
      if (prof[i] > run) run = prof[i];
      const s = prof[i] + slack(dists[i], hi - lo);
      if (s > maxA) flags[b * n + i] = 2; else if (s > run) flags[b * n + i] = 1;
    }
    rCount[b] = cnt;
    horizon[b] = maxA / DEG;
    horizonDist[b] = topD;
    if (onProgress && (b & 127) === 0) onProgress(b / BINS);
  }
  return { horizon, horizonDist, rCount, rAng, rDist, flags, dists };
}

// Pezzi di terreno fine che servono, dai più importanti: prima la linea del cielo, poi le altre creste
export function fineTiles({ flags, dists }, lat, lon, max) {
  const score = new Map(), n = dists.length;
  for (let b = 0; b < BINS; b += 2) for (let i = 0; i < n; i++) {
    const f = flags[b * n + i]; if (!f) continue;
    const z = fineZoom(dists[i]), [la, lo] = destination(lat, lon, (b * 360) / BINS, dists[i]);
    const k = `${z}/${Math.floor(lon2px(lo, z) / 256)}/${Math.floor(lat2px(la, z) / 256)}`;
    score.set(k, (score.get(k) || 0) + (f === 2 ? 4 : 1));
  }
  return [...score].sort((a, b) => b[1] - a[1]).slice(0, max).map(([k]) => k.split('/').map(Number));
}

// Secondo calcolo, molto più fitto ma solo nei tratti segnati dal primo
export function refineHorizon(store, lat, lon, h0, { flags, dists }, { onProgress } = {}) {
  const n = dists.length, p1 = lat * DEG, sp1 = Math.sin(p1), cp1 = Math.cos(p1), l1 = lon * DEG;
  const lo = dists.map((d, i) => (i ? (d + dists[i - 1]) / 2 : d)), hi = dists.map((d, i) => (i < n - 1 ? (d + dists[i + 1]) / 2 : d));
  let st = 0, ct = 1, seg = -1, u0 = 0, v0 = 0, du = 0, dv = 0;
  // il punto a distanza d sul raggio, in coordinate Mercator 0..1
  const at = (d) => {
    const a = d / R_EARTH, sd = Math.sin(a), cd = Math.cos(a), sp2 = sp1 * cd + cp1 * sd * ct;
    return [(l1 + Math.atan2(st * sd * cp1, cd - sp1 * sp2)) / (2 * Math.PI) + 0.5, 0.5 - Math.atanh(sp2) / (2 * Math.PI)];
  };
  // tangente dell'angolo a cui si vede il terreno a distanza d, nel tratto i (breve: si va in linea retta)
  const ang = (d, i) => {
    if (i !== seg) { seg = i; const p = at(lo[i]), q = at(hi[i]), l = hi[i] - lo[i] || 1; du = (q[0] - p[0]) / l; dv = (q[1] - p[1]) / l; u0 = p[0] - du * lo[i]; v0 = p[1] - dv * lo[i]; }
    const h = store.elevXY(u0 + du * d, v0 + dv * d, d);
    return h === h ? (h - h0) / d - d / (2 * R_EFF) : -99;
  };
  const deg = (t) => Math.atan(t) / DEG;
  // segni dei due raggi del primo calcolo fra cui cade questo
  const ray = (b, bins) => {
    const x = (b * BINS) / bins, i = Math.floor(x), j = Math.ceil(x) % BINS, t = ((b * 360) / bins) * DEG; st = Math.sin(t); ct = Math.cos(t); seg = -1;
    return (k) => Math.max(flags[i * n + k], flags[j * n + k]);
  };

  const horizon = new Float32Array(SKY_BINS), horizonDist = new Float32Array(SKY_BINS);
  for (let b = 0; b < SKY_BINS; b++) {
    const flag = ray(b, SKY_BINS); let top = -99, topD = 0, topI = 0;
    for (let i = 0; i < n; i++) if (flag(i) === 2) for (let d = lo[i], s = Math.max(8, d * 0.0008); d < hi[i]; d += s) { const a = ang(d, i); if (a > top) { top = a; topD = d; topI = i; } }
    for (let k = -3, s = Math.max(8, topD * 0.0008), c = topD; k <= 3; k++) if (k) { const a = ang(c + (k * s) / 4, topI); if (a > top) { top = a; topD = c + (k * s) / 4; } } // punte strette
    horizon[b] = deg(top); horizonDist[b] = topD;
    if (onProgress && (b & 511) === 0) onProgress((0.5 * b) / SKY_BINS);
  }

  const rCount = new Uint8Array(RIDGE_BINS), rAng = new Float32Array(RIDGE_BINS * MAX_RIDGES), rDist = new Float32Array(RIDGE_BINS * MAX_RIDGES);
  for (let b = 0; b < RIDGE_BINS; b++) {
    const flag = ray(b, RIDGE_BINS), base = b * MAX_RIDGES; let maxA = -99, inRun = false, topD = 0, topI = 0, cnt = 0;
    const close = () => { // culmine di un tratto visibile, cercato meglio attorno al campione più alto
      if (!inRun) return; inRun = false;
      const s = Math.max(20, topD * 0.004); let a = maxA;
      for (let k = -3; k <= 3; k++) if (k) a = Math.max(a, ang(topD + (k * s) / 4, topI));
      maxA = a; const k = cnt < MAX_RIDGES ? cnt++ : MAX_RIDGES - 1; rAng[base + k] = deg(a); rDist[base + k] = topD;
    };
    for (let i = 0; i < n; i++) {
      if (!flag(i)) { close(); continue; }
      for (let d = lo[i], s = Math.max(20, d * 0.004); d < hi[i]; d += s) {
        const a = ang(d, i);
        if (a > maxA) { maxA = a; topD = d; topI = i; inRun = true; } else if (a > -99 && a < maxA - MIN_DIP * (1 + maxA * maxA)) close();
      }
    }
    close(); rCount[b] = cnt;
    if (onProgress && (b & 255) === 0) onProgress(0.5 + (0.5 * b) / RIDGE_BINS);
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
  return { az, el: peakA / DEG, dist: d, h, visible: margin >= -tolDeg - 6 / d / DEG, margin }; // 6 m di tolleranza: OSM e rilievi non coincidono al metro
}
