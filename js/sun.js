// Posizione del sole e orari della giornata, calcolati nel telefono (formule NOAA/Meeus,
// precise al centesimo di grado). Con il profilo delle montagne dice quando il sole spunta e
// sparisce davvero da dove sei, non solo il tramonto su un orizzonte libero.
import { DEG } from './geo.js';

const MIN = 60000, LIMB = 0.267; // raggio apparente del disco, in gradi

// Azimut dal nord ed elevazione apparente (con rifrazione), in gradi
export function sunAt(ms, lat, lon) {
  const T = (ms / 86400000 + 2440587.5 - 2451545) / 36525;
  const L = 280.46646 + T * (36000.76983 + T * 0.0003032), M = (357.52911 + T * (35999.05029 - 0.0001537 * T)) * DEG;
  const C = (1.914602 - T * (0.004817 + 0.000014 * T)) * Math.sin(M) + (0.019993 - 0.000101 * T) * Math.sin(2 * M) + 0.000289 * Math.sin(3 * M);
  const om = (125.04 - 1934.136 * T) * DEG, lam = (L + C - 0.00569 - 0.00478 * Math.sin(om)) * DEG;
  const eps = (23.439291 - 0.0130042 * T + 0.00256 * Math.cos(om)) * DEG;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)), dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const gmst = 280.46061837 + 360.98564736629 * (T * 36525) + 0.000387933 * T * T;
  const H = (gmst + lon) * DEG - ra, f = lat * DEG;
  const el0 = Math.asin(Math.sin(f) * Math.sin(dec) + Math.cos(f) * Math.cos(dec) * Math.cos(H)) / DEG;
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(f) - Math.sin(f) * Math.cos(H)) / DEG;
  const refr = el0 > -1 ? 1.02 / Math.tan((el0 + 10.3 / (el0 + 5.11)) * DEG) / 60 : 0;
  return { az: (az + 360) % 360, el: el0 + refr, el0 };
}

export const dayStart = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
export const addDays = (day, n) => { const d = new Date(day); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime(); };

// Elevazione del profilo delle montagne in una direzione (0 se non è ancora calcolato)
export function skylineAt(horizon, az) {
  if (!horizon) return 0;
  const n = horizon.length, x = ((((az % 360) + 360) % 360) * n) / 360, i = Math.floor(x) % n, t = x - Math.floor(x);
  return horizon[i] * (1 - t) + horizon[(i + 1) % n] * t;
}

// Giornata completa, minuto per minuto
export function sunDay(day, lat, lon, horizon) {
  const end = addDays(day, 1), path = [];
  for (let t = day; t < end; t += MIN) {
    const s = sunAt(t, lat, lon);
    s.t = t; s.up = s.el + LIMB > 0; s.lit = s.up && s.el + LIMB > skylineAt(horizon, s.az);
    path.push(s);
  }
  const cross = (test) => { const i = path.findIndex(test), j = path.findLastIndex(test); return i < 0 ? [null, null] : [path[i], path[j]]; };
  const [rise, set] = cross((s) => s.up), [dawn, dusk] = cross((s) => s.el0 > -6);
  const noon = path.reduce((a, b) => (b.el > a.el ? b : a));
  // tratti di sole diretto; i buchi di un paio di minuti dietro una punta non contano
  const lit = [];
  for (const s of path) {
    if (!s.lit) continue;
    const last = lit.at(-1);
    if (last && s.t - last[1].t <= 3 * MIN) last[1] = s; else lit.push([s, s]);
  }
  const golden = path.find((s) => s.t > noon.t && s.el < 6 && s.up) || null;
  return { day, path, rise, set, dawn, dusk, noon, lit, golden,
    appear: lit[0]?.[0] ?? null, vanish: lit.at(-1)?.[1] ?? null,
    litMs: lit.reduce((a, [x, y]) => a + y.t - x.t, 0), lengthMs: rise ? set.t - rise.t : 0 };
}

// Quando il sole passa sulla verticale di una cima: { t, above } in gradi sopra la vetta
export function sunOver(model, p) {
  const { path } = model;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], d0 = ((a.az - p.az + 540) % 360) - 180, d1 = ((b.az - p.az + 540) % 360) - 180;
    if (d0 <= 0 && d1 > 0 && d1 - d0 < 5 && b.lit) return { t: b.t, above: b.el - p.el };
  }
  return null;
}
