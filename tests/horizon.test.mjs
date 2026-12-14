import { computeHorizon, peakVisibility, BINS, MAX_RIDGES } from '../js/horizon-core.js';
import { destination, haversine } from '../js/geo.js';
const O = [45, 7];
const mk = (brg, dist, h, r) => { const [la, lo] = destination(O[0], O[1], brg, dist); return { lat: la, lon: lo, h, r }; };
const mounts = [mk(0, 20000, 3000, 5000), mk(0, 40000, 2800, 5000), mk(90, 30000, 3500, 6000)];
const store = { elev(lat, lon) { let h = 400; for (const m of mounts) { const d = haversine(lat, lon, m.lat, m.lon); if (d < m.r) h = Math.max(h, 400 + (m.h - 400) * (1 - d / m.r)); } return h; } };
const t = Date.now();
const hz = computeHorizon(store, O[0], O[1], 402);
console.log('ms', Date.now() - t);
console.log('N horizon', hz.horizon[0].toFixed(2), 'dist', hz.horizonDist[0], 'ridges', hz.rCount[0], [...hz.rAng.slice(0, hz.rCount[0])].map(x=>x.toFixed(2)));
console.log('E horizon', hz.horizon[900].toFixed(2), 'dist', hz.horizonDist[900]);
console.log('S horizon', hz.horizon[1800].toFixed(2));
for (const m of mounts) { const v = peakVisibility(store, O[0], O[1], 402, { lat: m.lat, lon: m.lon, ele: m.h }); console.log(m.h, v.visible, v.el.toFixed(2), v.margin.toFixed(3)); }
