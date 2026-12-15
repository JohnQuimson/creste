// Disegno condiviso della vista Inquadra: creste, orizzonte, etichette delle cime.
import { MAX_RIDGES } from './horizon-core.js';

const BANDS = [3000, 10000, 30000, 80000, Infinity];

export function drawRidges(ctx, hz, project, az0, az1, style) {
  const BINS = hz.rCount.length, step = 360 / BINS;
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
      if (best < 0 || (j === c - 1 && best === cn - 1)) continue; // l'ultima è la linea del cielo, disegnata sotto
      const p = project(az, a), q = project(azN, hz.rAng[nb * MAX_RIDGES + best]);
      if (!p || !q || Math.abs(p[0] - q[0]) > 60) continue;
      const band = BANDS.findIndex((x) => d < x);
      paths[band].moveTo(p[0], p[1]); paths[band].lineTo(q[0], q[1]);
    }
  }
  // linea del cielo: più fitta delle altre creste
  const N = hz.horizon.length, st = 360 / N, e0 = Math.floor(az0 / st), e1 = Math.min(Math.ceil(az1 / st), e0 + N);
  for (let e = e0; e <= e1; e++) {
    const hp = project(e * st, hz.horizon[((e % N) + N) % N]);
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
  ctx.lineCap = ctx.lineJoin = 'round';
  for (let i = BANDS.length - 1; i >= 0; i--) {
    ctx.strokeStyle = style.bands[i];
    ctx.lineWidth = style.widths[i];
    ctx.stroke(paths[i]);
  }
  ctx.strokeStyle = 'rgba(14,15,16,.45)'; ctx.lineWidth = style.horizonWidth + 2; ctx.stroke(horizonPath); // contorno scuro: il profilo stacca anche sul cielo chiaro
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

// Percorso del sole: la linea sottile sta sotto i nomi delle vette; i segni (ore, disco, targhette
// dove spunta e dove sparisce) si disegnano dopo, sopra i nomi.
const SUN = '#ffd23f', F_SUN = '500 12px "IBM Plex Mono", ui-monospace, monospace';
const hhmm = (t) => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
export function drawSunPath(ctx, sun, project) {
  // tre tratti: già percorso, da percorrere, nascosto dalle montagne
  const segs = { past: new Path2D(), next: new Path2D(), hid: new Path2D() };
  let a = null;
  for (let i = 0; i < sun.path.length; i += 3) {
    const s = sun.path[i], b = s.up ? project(s.az, s.el) : null;
    if (a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) < 200) {
      const k = !s.lit ? 'hid' : s.t <= sun.now.t ? 'past' : 'next';
      segs[k].moveTo(a[0], a[1]); segs[k].lineTo(b[0], b[1]);
    }
    a = b;
  }
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(14,15,16,.28)'; ctx.lineWidth = 3.5; ctx.stroke(segs.next); ctx.stroke(segs.past);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = SUN; ctx.stroke(segs.next);
  ctx.strokeStyle = 'rgba(255,210,63,.5)'; ctx.stroke(segs.past);
  ctx.setLineDash([1, 5]); ctx.strokeStyle = 'rgba(255,210,63,.45)'; ctx.stroke(segs.hid); ctx.setLineDash([]);
}

// taken: aree già occupate dai nomi delle vette. Ritorna le aree toccabili del sole.
export function drawSunMarks(ctx, sun, project, { W, H, top, taken }) {
  ctx.lineCap = 'round';
  const hits = [], ends = [[sun.appear, 'Spunta'], [sun.vanish, 'Sparisce']].filter(([e]) => e);
  ctx.font = F_SUN; ctx.textBaseline = 'middle';
  const disc = project(sun.now.az, sun.now.el);
  // ore intere, finché c'è spazio fra una e l'altra
  let last = null;
  for (const s of sun.path) {
    if (!s.lit || new Date(s.t).getMinutes()) continue;
    const q = project(s.az, s.el); if (!q || q[0] < 4 || q[0] > W - 4 || q[1] < top || q[1] > H || taken.some((h) => h.inside?.(q[0], q[1]))) continue;
    ctx.fillStyle = SUN; ctx.beginPath(); ctx.arc(q[0], q[1], 3, 0, 7); ctx.fill();
    const busy = (last && Math.hypot(q[0] - last[0], q[1] - last[1]) < 52) || (disc && Math.hypot(q[0] - disc[0], q[1] - disc[1]) < 44) || ends.some(([e]) => Math.abs(e.t - s.t) < 12 * 60000);
    if (busy || q[0] > W - 46 || [4, 26, 48].some((dx) => taken.some((h) => h.inside?.(q[0] + dx, q[1] + 13)))) continue;
    last = q;
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(14,15,16,.6)'; ctx.lineJoin = 'round';
    ctx.strokeText(hhmm(s.t), q[0] + 8, q[1] + 13); ctx.fillStyle = '#fff3c4'; ctx.fillText(hhmm(s.t), q[0] + 8, q[1] + 13);
  }
  // il sole: pieno se lo vedi, solo il contorno se è dietro le montagne
  if (disc && sun.now.el > -0.27 && disc[0] > -30 && disc[0] < W + 30) {
    const [x, y] = disc, cur = sun.path.findLast((s) => s.t <= sun.now.t);
    ctx.beginPath(); ctx.arc(x, y, 11, 0, 7);
    if (cur?.lit) {
      const g = ctx.createRadialGradient(x, y, 9, x, y, 30); g.addColorStop(0, 'rgba(255,210,63,.55)'); g.addColorStop(1, 'rgba(255,210,63,0)');
      ctx.save(); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 30, 0, 7); ctx.fill(); ctx.restore();
      ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.fillStyle = SUN; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    } else { ctx.strokeStyle = SUN; ctx.lineWidth = 2; ctx.setLineDash([3, 4]); ctx.stroke(); ctx.setLineDash([]); }
    hits.push({ sun: true, x0: x - 24, x1: x + 24, y0: y - 24, y1: y + 24 });
  }
  // targhette sotto la cresta, dove non ci sono nomi di vette
  for (const [e, word] of ends) {
    const q = project(e.az, e.el); if (!q || q[0] < -20 || q[0] > W + 20 || q[1] < top || q[1] > H - 60) continue;
    const t = hhmm(e.t), wt = '600 16px "Barlow Condensed", system-ui, sans-serif';
    ctx.font = wt; const w1 = ctx.measureText(word).width; ctx.font = '500 14px "IBM Plex Mono", ui-monospace, monospace'; const w2 = ctx.measureText(t).width;
    const w = w1 + w2 + 33, h = 32, x = Math.max(8, Math.min(W - 8 - w, q[0] - w / 2)), y = q[1] + 26;
    ctx.strokeStyle = SUN; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(Math.max(x + 16, Math.min(x + w - 16, q[0])), y); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(q[0], q[1], 4, 0, 7); ctx.fill(); ctx.stroke();
    roundPoly(ctx, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], h / 2); ctx.fillStyle = SUN; ctx.fill();
    ctx.fillStyle = '#0e0f10'; ctx.fillText(t, x + w1 + 20, y + h / 2 + 1); ctx.font = wt; ctx.fillText(word, x + 13, y + h / 2 + 1);
    hits.push({ sun: true, x0: x - 8, x1: x + w + 8, y0: y - 8, y1: y + h + 8 });
  }
  ctx.textBaseline = 'alphabetic';
  return hits;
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
