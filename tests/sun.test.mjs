// node tests/sun.test.mjs : orari di Torino confrontati con quelli noti, e ostacolo sintetico
import { sunDay, sunAt } from '../js/sun.js';
process.env.TZ = 'Europe/Rome';
const hm = (e) => new Date(e.t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
const mins = (s) => { const [h, m] = s.split(':'); return h * 60 + +m; };
let bad = 0; const near = (what, got, want, tol) => { const ok = Math.abs(got - want) <= tol; if (!ok) bad++; console.log(ok ? 'ok ' : 'NO ', what, got, 'atteso', want); };
for (const [d, up, down, top] of [[[2025, 11, 15], '08:00', '16:48', 21.7], [[2026, 5, 21], '05:43', '21:20', 68.4], [[2026, 2, 20], '06:32', '18:40', 44.8]]) {
  const m = sunDay(new Date(...d).getTime(), 45.0703, 7.6869, null);
  console.log(hm(m.rise), hm(m.set), hm(m.noon));
  near('alba', mins(hm(m.rise)), mins(up), 3); near('tramonto', mins(hm(m.set)), mins(down), 3); near('altezza massima', +m.noon.el.toFixed(2), top, 0.4);
}
// muro alto 10° a sud-ovest: il sole sparisce prima
const wall = new Float32Array(3600); for (let i = 1800; i < 2700; i++) wall[i] = 10;
const m = sunDay(new Date(2025, 11, 15).getTime(), 45.0703, 7.6869, wall);
near('elevazione quando sparisce', +m.vanish.el.toFixed(1), 9.8, 0.3); if (!(m.vanish.t < m.set.t - 30 * 60000)) bad++;
near('sole a mezzanotte', sunAt(Date.UTC(2025, 11, 15, 23, 30), 45.07, 7.69).el < -60 ? 1 : 0, 1, 0);
console.log(bad ? `ERRORI: ${bad}` : 'OK'); process.exit(bad ? 1 : 0);
