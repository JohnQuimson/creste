// Disegno condiviso tra vista fotocamera e panorama: creste, orizzonte, etichette delle cime.
import { BINS, MAX_RIDGES } from './horizon-core.js';
import { fmtKm } from './geo.js';

const BANDS = [3000, 10000, 30000, 80000, Infinity];

export function drawRidges(ctx, hz, project, az0, az1, style) {
  const step = 360 / BINS;
  let b0 = Math.floor(az0 / step), b1 = Math.ceil(az1 / step);
  if (b1 - b0 > BINS) b1 = b0 + BINS;
  const paths = BANDS.map(() => new Path2D());
  const horizonPath = new Path2D();
  let hzStarted = false;
  const hzPts = [];

  for (let bb = b0; bb < b1; bb++) {
    const b = ((bb % BINS) + BINS) % BINS, nb = (b + 1) % BINS;
    const az = bb * step, azN = az + step;
    const c = hz.rCount[b], cn = hz.rCount[nb];
    for (let j = 0; j < c; j++) {
      const d = hz.rDist[b * MAX_RIDGES + j], a = hz.rAng[b * MAX_RIDGES + j];
      // cerca la stessa cresta nella colonna accanto (distanza simile)
      let best = -1, bestErr = 0.12;
      for (let k = 0; k < cn; k++) {
        const dn = hz.rDist[nb * MAX_RIDGES + k];
        const err = Math.abs(dn - d) / d;
        if (err < bestErr && Math.abs(hz.rAng[nb * MAX_RIDGES + k] - a) < 1.2) { bestErr = err; best = k; }
      }
      if (best < 0) continue;
      const p = project(az, a), q = project(azN, hz.rAng[nb * MAX_RIDGES + best]);
      if (!p || !q || Math.abs(p[0] - q[0]) > 60) continue;
      const band = BANDS.findIndex((x) => d < x);
      paths[band].moveTo(p[0], p[1]); paths[band].lineTo(q[0], q[1]);
    }
    const hp = project(az, hz.horizon[b]);
    if (hp) {
      if (!hzStarted) { horizonPath.moveTo(hp[0], hp[1]); hzStarted = true; } else horizonPath.lineTo(hp[0], hp[1]);
      hzPts.push(hp);
    } else hzStarted = false;
  }

  if (style.fill && hzPts.length > 1) {
    const f = new Path2D();
    f.moveTo(hzPts[0][0], style.bottom);
    for (const p of hzPts) f.lineTo(p[0], p[1]);
    f.lineTo(hzPts[hzPts.length - 1][0], style.bottom);
    f.closePath();
    ctx.fillStyle = style.fill;
    ctx.fill(f);
  }
  ctx.lineCap = 'round';
  for (let i = BANDS.length - 1; i >= 0; i--) {
    ctx.strokeStyle = style.bands[i];
    ctx.lineWidth = style.widths[i];
    ctx.stroke(paths[i]);
  }
  ctx.strokeStyle = style.horizon;
  ctx.lineWidth = style.horizonWidth;
  ctx.stroke(horizonPath);
}

export function importance(p) {
  return (p.top ? 5000 : 0) + (p.ele || 0) - (p.dist / 1000) * 9;
}

// Etichette a righe sopra l'orizzonte, senza sovrapposizioni. Ritorna le aree toccabili.
export function drawLabels(ctx, peaks, project, opt) {
  const { W, top = 70, rowH = 40, maxRows = 7, selectedId } = opt;
  const items = [];
  for (const p of peaks) {
    const s = project(p.az, p.el);
    if (!s || s[0] < -20 || s[0] > W + 20) continue;
    items.push({ p, x: s[0], y: s[1] });
  }
  items.sort((a, b) => importance(b.p) - importance(a.p));
  const rows = Array.from({ length: maxRows }, () => []);
  const placed = [];
  ctx.font = '600 16px "Barlow Condensed", system-ui, sans-serif';
  for (const it of items) {
    const name = it.p.name.length > 26 ? it.p.name.slice(0, 25) + '…' : it.p.name;
    ctx.font = '600 16px "Barlow Condensed", system-ui, sans-serif';
    const wName = ctx.measureText(name).width;
    ctx.font = '400 11px "IBM Plex Mono", ui-monospace, monospace';
    const wSub = ctx.measureText(subText(it.p)).width;
    const w = Math.max(wName, wSub) + 16;
    let lx = Math.min(Math.max(it.x - w / 2, 6), W - w - 6);
    for (let r = 0; r < maxRows; r++) {
      const ly = top + r * rowH;
      if (ly + rowH > it.y - 8) break;
      if (rows[r].some((o) => lx < o.x1 + 6 && lx + w > o.x0 - 6)) continue;
      rows[r].push({ x0: lx, x1: lx + w });
      placed.push({ ...it, name, lx, ly, w });
      break;
    }
  }
  // linee guida prima, poi i cartellini
  for (const L of placed) {
    const sel = L.p.id === selectedId;
    ctx.strokeStyle = sel ? '#ff5a4a' : 'rgba(255,255,255,.75)';
    ctx.lineWidth = sel ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(L.x, L.ly + 34); ctx.lineTo(L.x, L.y - 4);
    ctx.stroke();
    // segnavia bianco-rosso-bianco sulla vetta
    ctx.fillStyle = '#fff'; ctx.fillRect(L.x - 3, L.y - 4, 6, 8);
    ctx.fillStyle = '#d62a1e'; ctx.fillRect(L.x - 3, L.y - 1.5, 6, 3);
  }
  const hits = [];
  for (const L of placed) {
    const sel = L.p.id === selectedId;
    ctx.fillStyle = sel ? 'rgba(214,42,30,.92)' : 'rgba(14,15,16,.62)';
    roundRect(ctx, L.lx, L.ly, L.w, 34, 3); ctx.fill();
    if (L.p.top && !sel) { ctx.fillStyle = '#d62a1e'; ctx.fillRect(L.lx, L.ly, 3, 34); }
    ctx.fillStyle = '#f4efe6';
    ctx.font = '600 16px "Barlow Condensed", system-ui, sans-serif';
    ctx.fillText(L.name, L.lx + 8, L.ly + 16);
    ctx.font = '400 11px "IBM Plex Mono", ui-monospace, monospace';
    ctx.fillStyle = sel ? '#fff' : 'rgba(244,239,230,.72)';
    ctx.fillText(subText(L.p), L.lx + 8, L.ly + 29);
    hits.push({ x0: L.lx, y0: L.ly, x1: L.lx + L.w, y1: L.y + 6, peak: L.p });
  }
  return { hits, hidden: items.length - placed.length };
}

function subText(p) {
  const h = p.ele > 0 ? p.ele : p.h;
  return `${Math.round(h).toLocaleString('it-IT')} m · ${fmtKm(p.dist)}`;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
