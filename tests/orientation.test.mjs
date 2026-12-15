// Test dei sensori (node tests/orientation.test.mjs). Simula un iPhone: orientamento vero noto -> alpha/beta/gamma come li dà iOS (alpha con zero
// arbitrario) + webkitCompassHeading. Poi confronta dove l'app crede che punti la fotocamera.
globalThis.window = {}; globalThis.screen = { orientation: { angle: 0 } };
const { Orientation } = await import('../js/sensors.js');
let fail = 0;
const D = Math.PI / 180;
const dirVec = (az, el) => [Math.sin(az * D) * Math.cos(el * D), Math.cos(az * D) * Math.cos(el * D), Math.sin(el * D)];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const wrap = (a) => ((a + 540) % 360) - 180;

// orientamento vero -> angoli W3C (R = Rz(a)Rx(b)Ry(g), b in [-180,180), g in [-90,90))
function euler(H, P, roll, Z0) {
  const f = dirVec(H, P), u0 = dirVec(H, P + 90), r0 = cross(f, u0);
  const c = Math.cos(roll * D), s = Math.sin(roll * D);
  const up = u0.map((v, i) => v * c + r0[i] * s), right = cross(f, up), back = f.map((v) => -v);
  const M20 = right[2], M21 = up[2], M22 = back[2];
  let g = Math.atan2(-M20, M22);
  if (Math.cos(g) < 0) g = Math.atan2(M20, -M22);
  if (g >= Math.PI / 2) g -= Math.PI;
  const cB = Math.abs(Math.cos(g)) > 0.3 ? M22 / Math.cos(g) : -M20 / Math.sin(g);
  const b = Math.atan2(M21, cB);
  // alpha dal resto della matrice (stabile anche vicino alla verticale)
  const cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  // right = [cA cG - sA sB sG, sA cG + cA sB sG, ...] -> risolvo per cA, sA
  const p = cg, q = sb * sg; // right_x = cA p - sA q ; right_y = sA p + cA q
  const den = p * p + q * q;
  let cA, sA;
  if (den > 0.2) { cA = (right[0] * p + right[1] * q) / den; sA = (right[1] * p - right[0] * q) / den; }
  else { cA = up[1] / cb; sA = -up[0] / cb; }
  const a = Math.atan2(sA, cA);
  const flat = Math.abs(f[2]) > 0.75;
  const compass = ((flat ? Math.atan2(up[0], up[1]) / D : H) + 360) % 360; // iOS: dorso in verticale, cima da piatto
  return { alpha: ((a / D + Z0) % 360 + 360) % 360, beta: b / D, gamma: g / D, webkitCompassHeading: compass, webkitCompassAccuracy: 10 };
}

function run(name, path) {
  const o = new Orientation();
  let maxErr = 0, maxJump = 0, prev = null, sumErr = 0, n = 0;
  for (const [H, P, roll] of path) {
    o._handle(euler(H, P, roll, 137), false);
    const B = o.basis(0, 0);
    if (!B) continue;
    const h = Math.atan2(B.f[0], B.f[1]) / D, pt = Math.asin(B.f[2]) / D;
    n++;
    if (n < 40) { prev = h; continue; } // tempo di assestamento iniziale
    const err = Math.hypot(wrap(h - H) * Math.cos(P * D), pt - P);
    maxErr = Math.max(maxErr, err); sumErr += err;
    if (prev != null) maxJump = Math.max(maxJump, Math.abs(wrap(h - prev)));
    prev = h;
  }
  if (maxErr > 1.5 || maxJump > 1) fail++;
  console.log(`${name.padEnd(46)} errore medio ${(sumErr / (n - 39)).toFixed(1).padStart(5)}°  max ${maxErr.toFixed(1).padStart(5)}°  salto max fra due letture ${maxJump.toFixed(1).padStart(5)}°`);
}
const hold = (H, P, roll, k = 120) => Array.from({ length: k }, () => [H, P, roll]);
const turn = (P, roll) => [...hold(200, P, roll, 60), ...Array.from({ length: 600 }, (_, i) => [200 + i * 0.15, P, roll])];
run('fermo, verticale, dritto', hold(245, 0, 0));
run('fermo, verticale, storto di 8°', hold(245, 0, 8));
run('fermo, fotocamera 5° verso l\'alto, storto 5°', hold(245, 5, 5));
run('giro lento a destra, dritto', turn(2, 0));
run('giro lento a destra, storto di 6°', turn(2, 6));
run('giro lento, fotocamera 10° in alto, storto 4°', turn(10, 4));
run('alzo e abbasso la fotocamera (-20..+20°)', Array.from({ length: 800 }, (_, i) => [245, 20 * Math.sin(i / 60), 3]));
// --- con disturbi realistici: bussola ±4° (a volte un picco di 40°), giroscopio ±0,15°
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
function runNoisy(name, path) {
  const o = new Orientation();
  let n = 0, errs = [], jitter = 0, prev = null;
  for (const [H, P, roll] of path) {
    const ev = euler(H + rnd() * 0.15, P + rnd() * 0.15, roll, 137);
    ev.webkitCompassHeading = (ev.webkitCompassHeading + rnd() * 4 + (n % 97 === 50 ? 40 : 0) + 360) % 360;
    o._handle(ev, false); n++;
    const B = o.basis(0, 0); if (!B || n < 90) continue;
    const h = Math.atan2(B.f[0], B.f[1]) / D;
    errs.push(Math.abs(wrap(h - H)));
    if (prev != null) jitter = Math.max(jitter, Math.abs(wrap(h - prev) - wrap(path[Math.min(n - 1, path.length - 1)][0] - path[n - 2][0])));
    prev = h;
  }
  errs.sort((a, b) => a - b);
  if (errs[Math.floor(errs.length * 0.95)] > 2 || jitter > 1.5) fail++;
  console.log(`${name.padEnd(46)} errore tipico ${errs[errs.length >> 1].toFixed(1).padStart(4)}°  95% entro ${errs[Math.floor(errs.length * 0.95)].toFixed(1).padStart(4)}°  tremolio max ${jitter.toFixed(2)}°`);
}
console.log('--- con disturbi ---');
runNoisy('fermo, verticale, storto 5°', hold(245, 2, 5, 900));
runNoisy('giro lento, storto 5°', [...hold(200, 2, 5, 90), ...Array.from({ length: 900 }, (_, i) => [200 + i * 0.1, 2, 5])]);
runNoisy('giro veloce (90° in 1 s) e fermo', [...hold(200, 2, 5, 120), ...Array.from({ length: 60 }, (_, i) => [200 + i * 1.5, 2, 5]), ...hold(290, 2, 5, 300)]);

console.log(fail ? `NON SUPERATO: ${fail} casi` : 'OK: tutti i casi entro i limiti');
process.exit(fail ? 1 : 0);
