// Disegno condiviso della vista Inquadra: creste, orizzonte, etichette delle cime.
import { BINS, MAX_RIDGES } from './horizon-core.js';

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

// Poligono con gli angoli arrotondati
export function roundPoly(ctx, pts, r) {
  const n = pts.length, [a, b] = [pts[n - 1], pts[0]];
  ctx.beginPath(); ctx.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; ctx.arcTo(p[0], p[1], q[0], q[1], Array.isArray(r) ? r[i] : r); }
  ctx.closePath();
}

export function importance(p) {
  return (p.top ? 5000 : 0) + (p.ele || 0) - (p.dist / 1000) * 9;
}

// Etichette diagonali: partono da una linea comune sopra le creste e salgono verso destra,
// ognuna legata con un filo alla sua cima. Inclinate ne stanno molte di più senza
// accavallarsi. Ritorna le aree toccabili (vedi hitAt).
const TAG_A = (-52 * Math.PI) / 180;           // inclinazione dei cartellini
const TIP = 10;                                // punta del cartello, rivolta alla cima
const TAG_T = 26;                              // spessore del cartellino
const SIN = Math.abs(Math.sin(TAG_A)), COS = Math.cos(TAG_A);
const MIN_DX = Math.ceil((TAG_T + 3) / SIN);   // distanza minima fra due cime etichettate
const F_NAME = '600 16px "Barlow Condensed", system-ui, sans-serif';
const F_ELE = '500 12px "IBM Plex Mono", ui-monospace, monospace';

export function drawLabels(ctx, peaks, project, opt) {
  const { W, H = Infinity, top = 70, selectedId } = opt;
  const items = [];
  for (const p of peaks) {
    const s = project(p.az, p.el);
    if (!s || s[0] < 6 || s[0] > W - 24 || s[1] < top + 30 || s[1] > H) continue;
    items.push({ p, x: s[0], y: s[1] });
  }
  // la cima selezionata ha sempre il posto, poi le più importanti
  items.sort((a, b) => (b.p.id === selectedId) - (a.p.id === selectedId) || importance(b.p) - importance(a.p));
  const placed = [];
  for (const it of items) if (!placed.some((o) => Math.abs(o.x - it.x) < MIN_DX)) placed.push(it);
  if (!placed.length) return { hits: [], hidden: items.length };

  // linea di partenza comune poco sopra la cima più alta sullo schermo; i nomi si
  // accorciano se lo spazio fino al bordo alto non basta
  const by = Math.max(top + 70, Math.min(...placed.map((L) => L.y)) - 34);
  const maxW = Math.max(96, (by - top) / SIN);
  for (const L of placed) {
    const ele = L.p.ele > 0 ? L.p.ele : L.p.h;
    L.ele = `${Math.round(ele).toLocaleString('it-IT')} m`;
    ctx.font = F_ELE; L.wEle = ctx.measureText(L.ele).width + 14;
    ctx.font = F_NAME;
    // vicino al bordo destro il cartellino si accorcia per restare nello schermo
    const lim = Math.min(maxW, (W - 4 - L.x) / COS);
    const fixed = L.wEle + TIP + 8;
    let name = L.p.name;
    while (name.length > 4 && ctx.measureText(name).width + fixed > lim) name = name.slice(0, -2).trimEnd() + '…';
    L.cut = name !== L.p.name && name.length < Math.min(9, L.p.name.length * 0.6);
    L.name = name; L.w = ctx.measureText(name).width + fixed;
  }
  // un nome ridotto a tre lettere non serve a nessuno: meglio solo il segno sulla vetta
  const tags = placed.filter((L) => !L.cut || L.p.id === selectedId);

  // fili e segnavia sulla vetta, poi i cartellini sopra
  for (const L of placed) {
    const sel = L.p.id === selectedId;
    if (tags.includes(L)) {
      ctx.strokeStyle = sel ? '#ff5a4a' : 'rgba(244,239,230,.6)';
      ctx.lineWidth = sel ? 2 : 1;
      ctx.beginPath(); ctx.moveTo(L.x, by); ctx.lineTo(L.x, L.y - 5);
      const [c, w] = [ctx.strokeStyle, ctx.lineWidth]; // bordo scuro: il filo si legge anche sul cielo chiaro
      ctx.strokeStyle = 'rgba(14,15,16,.4)'; ctx.lineWidth = w + 2; ctx.stroke();
      ctx.strokeStyle = c; ctx.lineWidth = w; ctx.stroke();
    }
    ctx.fillStyle = '#fff'; ctx.fillRect(L.x - 3, L.y - 4, 6, 8);
    ctx.fillStyle = '#d62a1e'; ctx.fillRect(L.x - 3, L.y - 1.5, 6, 3);
  }
  const hits = [];
  ctx.textBaseline = 'middle';
  for (const L of tags) {
    const sel = L.p.id === selectedId, T = TAG_T / 2;
    ctx.save();
    ctx.translate(L.x, by); ctx.rotate(TAG_A);
    // cartello da sentiero: tavoletta chiara con la punta verso la cima; punta rossa per le
    // 10 grandi, tutto rosso per la vetta cercata
    roundPoly(ctx, [[0, 0], [TIP, -T], [L.w, -T], [L.w, T], [TIP, T]], [2, 5, 9, 9, 5]);
    ctx.fillStyle = sel ? '#d62a1e' : '#f4efe6'; ctx.fill();
    if (L.p.top && !sel) {
      ctx.save(); ctx.clip(); ctx.fillStyle = '#d62a1e'; ctx.fillRect(0, -T, TIP, TAG_T); ctx.restore();
    }
    ctx.fillStyle = sel ? '#fff' : '#0e0f10';
    ctx.font = F_NAME; ctx.fillText(L.name, TIP + 5, 1);
    ctx.fillStyle = sel ? '#fff' : 'rgba(14,15,16,.72)';
    ctx.font = F_ELE; ctx.fillText(L.ele, L.w - L.wEle + 6, 1);
    ctx.restore();
    const x = L.x, y = L.y, w = L.w;
    hits.push({
      peak: L.p,
      inside(px, py) {
        const dx = px - x, dy = py - by;
        const u = dx * COS + dy * Math.sin(TAG_A), v = -dx * Math.sin(TAG_A) + dy * COS; // nel sistema del cartellino
        if (u >= -6 && u <= w + 6 && Math.abs(v) <= TAG_T / 2 + 6) return true;
        return Math.abs(dx) <= 12 && py >= by && py <= y + 10; // filo e vetta
      },
    });
  }
  ctx.textBaseline = 'alphabetic';
  return { hits, hidden: items.length - placed.length };
}

// Trova l'area toccata: cartellini diagonali (inside) o rettangoli (x0..y1).
export function hitAt(hits, x, y) {
  return hits.find((h) => (h.inside ? h.inside(x, y) : x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1));
}
