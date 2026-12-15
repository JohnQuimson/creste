// Vista fotocamera in realtà aumentata + allineamento automatico sulla linea del cielo.
import { DEG, dirVec, vecToAzEl, angDiff } from './geo.js';
import { BINS } from './horizon-core.js';
import { dot } from './sensors.js';
import { drawRidges, drawLabels, importance, hitAt } from './render.js';

export const MAX_ZOOM = 8;
const CARD8 = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];

export class ARView {
  constructor({ video, canvas, orientation, settings, onTapPeak, onZoom, bottomInset }) {
    Object.assign(this, { video, canvas, orientation, settings, onTapPeak, onZoom, bottomInset });
    this.zoom = 1;
    this.ctx = canvas.getContext('2d');
    this.hz = null; this.peaks = []; this.hits = []; this.selectedId = null;
    this.active = false; this._raf = 0;
    this.sample = document.createElement('canvas');
    this.sctx = this.sample.getContext('2d', { willReadFrequently: true });
    orientation.listeners.add(() => this.request());
    this._bindGestures();
    addEventListener('resize', () => this.request());
  }

  setData(hz, peaks) { this.hz = hz; this.peaks = peaks; this.request(); }
  setActive(on) { this.active = on; if (on) this.request(); }
  // Zoom digitale: ingrandisce il video attorno al centro e moltiplica la focale, così
  // disegno e immagine restano sovrapposti.
  setZoom(z) {
    this.zoom = Math.min(MAX_ZOOM, Math.max(1, z));
    this.video.style.transform = this.zoom > 1.001 ? `scale(${this.zoom})` : '';
    this.onZoom?.(this.zoom);
    this.request();
  }

  request() { if (this.active && !this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); }); }

  camera() {
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    const live = this.settings.camera && this.video.videoWidth;
    const vw = live ? this.video.videoWidth : W, vh = live ? this.video.videoHeight : H;
    const fovLong = this.settings.fov * DEG;
    const s = Math.max(W / vw, H / vh) * this.zoom;
    const focal = (Math.max(vw, vh) / 2 / Math.tan(fovLong / 2)) * s;
    const B = this.orientation.basis(this.settings.headingOffset + this.settings.declination, this.settings.pitchOffset);
    return { W, H, vw, vh, s, focal, B };
  }

  projector(cam) {
    const { W, H, focal, B } = cam;
    return (az, el) => {
      const v = dirVec(az, el);
      const z = dot(v, B.f);
      if (z < 0.08) return null;
      return [W / 2 + (dot(v, B.r) / z) * focal, H / 2 - (dot(v, B.u) / z) * focal];
    };
  }

  draw() {
    const c = this.canvas, dpr = Math.min(devicePixelRatio || 1, 2);
    const W = c.clientWidth, H = c.clientHeight;
    if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const virtual = !this.settings.camera;
    if (virtual) {
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, '#141d26'); sky.addColorStop(1, '#3f4c57');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    }
    const cam = this.camera();
    if (!cam.B) return;
    const [heading, pitch] = vecToAzEl(cam.B.f);
    const ribbonY = H - (this.bottomInset?.() ?? 0) - 44;
    if (!this.hz) { this.drawCompass(ctx, cam, heading, pitch, W, ribbonY); return; }
    const project = this.projector(cam);
    const half = Math.atan(Math.hypot(W, H) / 2 / cam.focal) / DEG + 4;
    const span = Math.abs(pitch) > 60 ? 180 : Math.min(180, half / Math.cos(Math.min(80, Math.abs(pitch)) * DEG));
    if (this.settings.ridges || virtual) {
      drawRidges(ctx, this.hz, project, heading - span, heading + span, {
        fill: virtual ? '#14181b' : null, bottom: H * 4,
        bands: ['rgba(255,255,255,.9)', 'rgba(255,255,255,.7)', 'rgba(255,255,255,.5)', 'rgba(255,255,255,.34)', 'rgba(255,255,255,.22)'],
        widths: [1.8, 1.4, 1.2, 1, 1],
        horizon: 'rgba(255,214,140,.95)', horizonWidth: 2.2,
      });
    }
    const { hits } = drawLabels(ctx, this.peaks, project, { W, H: ribbonY - 10, top: 64, selectedId: this.selectedId });
    this.hits = hits.concat(this.drawPointers(ctx, project, heading, W, H, ribbonY));
    this.drawCompass(ctx, cam, heading, pitch, W, ribbonY);
  }

  // Bussola a righello in basso, alla scala vera dell'inquadratura (segue lo zoom)
  drawCompass(ctx, cam, heading, pitch, W, y) {
    const ppd = cam.focal * DEG; // pixel per grado al centro
    const step = ppd > 22 ? 1 : ppd > 9 ? 5 : 10, label = ppd > 22 ? 5 : ppd > 9 ? 15 : 30;
    const g = ctx.createLinearGradient(0, y - 6, 0, y + 40);
    g.addColorStop(0, 'rgba(14,15,16,0)'); g.addColorStop(0.35, 'rgba(14,15,16,.55)'); g.addColorStop(1, 'rgba(14,15,16,.7)');
    ctx.fillStyle = g; ctx.fillRect(0, y - 6, W, 50);
    ctx.textAlign = 'center';
    ctx.font = '500 10.5px "IBM Plex Mono", ui-monospace, monospace';
    const half = W / 2 / ppd + step;
    for (let a = Math.ceil((heading - half) / step) * step; a <= heading + half; a += step) {
      const x = W / 2 + (a - heading) * ppd, n = ((Math.round(a) % 360) + 360) % 360;
      if (Math.abs(x - W / 2) < 34) continue; // spazio per la lettura centrale
      const card = n % 45 === 0, lab = n % label === 0;
      ctx.fillStyle = card ? '#f4efe6' : lab ? 'rgba(244,239,230,.7)' : 'rgba(244,239,230,.35)';
      ctx.fillRect(x - 0.5, y, 1, card ? 9 : lab ? 6 : 4);
      if (card) { ctx.font = '600 13px "Barlow Condensed", system-ui, sans-serif'; ctx.fillText(CARD8[n / 45], x, y + 23); ctx.font = '500 10.5px "IBM Plex Mono", ui-monospace, monospace'; }
      else if (lab) ctx.fillText(String(n), x, y + 22);
    }
    // lettura centrale: direzione e inclinazione
    const n = ((Math.round(heading) % 360) + 360) % 360;
    ctx.fillStyle = '#d62a1e'; ctx.fillRect(W / 2 - 1, y - 4, 2, 12);
    ctx.fillStyle = '#f4efe6';
    ctx.font = '500 14px "IBM Plex Mono", ui-monospace, monospace'; ctx.fillText(`${n}°`, W / 2, y + 24);
    ctx.fillStyle = 'rgba(244,239,230,.6)';
    ctx.font = '400 10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.fillText(`${pitch >= 0 ? '+' : ''}${pitch.toFixed(0)}°`, W / 2, y + 37);
    ctx.textAlign = 'left';
  }

  // Frecce ai bordi verso le cime più importanti fuori inquadratura (al massimo 2 per lato)
  drawPointers(ctx, project, heading, W, H, ribbonY) {
    const main = [...this.peaks].sort((a, b) => importance(b) - importance(a)).slice(0, 8);
    const sides = { l: [], r: [] };
    for (const p of main) {
      const s = project(p.az, p.el);
      if (s && s[0] >= 0 && s[0] <= W && s[1] >= 0 && s[1] <= H) continue;
      const d = angDiff(p.az, heading);
      (d < 0 ? sides.l : sides.r).push({ p, d });
    }
    const hits = [];
    ctx.textBaseline = 'middle';
    for (const side of ['l', 'r']) {
      sides[side].sort((a, b) => Math.abs(a.d) - Math.abs(b.d)).slice(0, 2).forEach((it, i) => {
        const y = ribbonY - 82 - i * 30; // sopra la bussola e il pulsante zoom
        const label = it.p.name.length > 16 ? it.p.name.slice(0, 15) + '…' : it.p.name;
        const deg = `${Math.round(Math.abs(it.d))}°`;
        ctx.font = '600 14px "Barlow Condensed", system-ui, sans-serif';
        const wl = ctx.measureText(label).width;
        ctx.font = '400 10px "IBM Plex Mono", ui-monospace, monospace';
        const wd = ctx.measureText(deg).width;
        const w = wl + wd + 30;
        const x = side === 'l' ? 6 : W - 6 - w;
        ctx.fillStyle = 'rgba(14,15,16,.62)';
        ctx.fillRect(x, y, w, 24);
        ctx.fillStyle = it.p.top ? '#d62a1e' : '#f1d49b';
        ctx.beginPath();
        if (side === 'l') { ctx.moveTo(x + 5, y + 12); ctx.lineTo(x + 12, y + 6); ctx.lineTo(x + 12, y + 18); }
        else { ctx.moveTo(x + w - 5, y + 12); ctx.lineTo(x + w - 12, y + 6); ctx.lineTo(x + w - 12, y + 18); }
        ctx.fill();
        const tx = side === 'l' ? x + 17 : x + 7;
        ctx.fillStyle = '#f4efe6';
        ctx.font = '600 14px "Barlow Condensed", system-ui, sans-serif';
        ctx.fillText(label, tx, y + 13);
        ctx.fillStyle = 'rgba(244,239,230,.6)';
        ctx.font = '400 10px "IBM Plex Mono", ui-monospace, monospace';
        ctx.fillText(deg, tx + wl + 5, y + 13);
        hits.push({ x0: x, y0: y, x1: x + w, y1: y + 24, peak: it.p });
      });
    }
    ctx.textBaseline = 'alphabetic';
    return hits;
  }

  // --- allineamento automatico -------------------------------------------------
  // Trova la linea cielo/montagna nell'immagine e cerca la correzione di bussola e
  // inclinazione che la sovrappone meglio all'orizzonte calcolato dal terreno.
  autoAlign() {
    if (!this.settings.camera) return { ok: false, reason: 'Con la fotocamera spenta non c\'è nulla da allineare' };
    if (!this.hz || !this.video.videoWidth) return { ok: false, reason: 'Nessun dato' };
    const cam = this.camera();
    if (!cam.B) return { ok: false, reason: 'Sensori non pronti' };
    const sw = 160, sh = Math.round((160 * cam.vh) / cam.vw);
    this.sample.width = sw; this.sample.height = sh;
    this.sctx.drawImage(this.video, 0, 0, sw, sh);
    const px = this.sctx.getImageData(0, 0, sw, sh).data;
    const obs = [];
    const L = new Float32Array(sh), P = new Float32Array(sh + 1);
    for (let x = 0; x < sw; x++) {
      for (let y = 0; y < sh; y++) {
        const i = (y * sw + x) * 4;
        L[y] = 0.25 * px[i] + 0.55 * px[i + 1] + 0.2 * px[i + 2] + (px[i + 2] > px[i] ? 12 : 0);
        P[y + 1] = P[y] + L[y];
      }
      let best = -1, bestS = 22;
      for (let y = 3; y < sh - 3; y++) {
        const g = L[y - 2] + L[y - 1] - L[y + 1] - L[y + 2];
        const above = P[y] / y, below = (P[sh] - P[y]) / (sh - y);
        const s = g + 0.25 * (above - below);
        if (s > bestS) { bestS = s; best = y; }
      }
      if (best < 0) continue;
      const vx = ((x + 0.5) * cam.vw) / sw, vy = (best * cam.vh) / sh;
      const sx = (vx - cam.vw / 2) * cam.s + cam.W / 2, sy = (vy - cam.vh / 2) * cam.s + cam.H / 2;
      if (sx < 0 || sx > cam.W || sy < 0 || sy > cam.H) continue;
      const X = sx - cam.W / 2, Y = cam.H / 2 - sy, B = cam.B, F = cam.focal;
      const v = [B.f[0] * F + B.r[0] * X + B.u[0] * Y, B.f[1] * F + B.r[1] * X + B.u[1] * Y, B.f[2] * F + B.r[2] * X + B.u[2] * Y];
      const l = Math.hypot(...v);
      obs.push(vecToAzEl([v[0] / l, v[1] / l, v[2] / l]));
    }
    if (obs.length < 30) return { ok: false, reason: 'Linea del cielo poco chiara' };
    const Hz = this.hz.horizon;
    const hAt = (az) => {
      const f = ((((az % 360) + 360) % 360) * BINS) / 360, i = Math.floor(f) % BINS, t = f - Math.floor(f);
      return Hz[i] * (1 - t) + Hz[(i + 1) % BINS] * t;
    };
    const cost = (dh, dp) => {
      let s = 0;
      for (const [az, el] of obs) s += Math.min(Math.abs(el + dp - hAt(az + dh)), 1.2);
      return s / obs.length;
    };
    const base = cost(0, 0);
    let best = { dh: 0, dp: 0, c: base };
    for (let dh = -15; dh <= 15; dh += 0.5) for (let dp = -8; dp <= 8; dp += 0.5) {
      const c0 = cost(dh, dp); if (c0 < best.c) best = { dh, dp, c: c0 };
    }
    for (let dh = best.dh - 0.5; dh <= best.dh + 0.5; dh += 0.1) for (let dp = best.dp - 0.5; dp <= best.dp + 0.5; dp += 0.1) {
      const c0 = cost(dh, dp); if (c0 < best.c) best = { dh, dp, c: c0 };
    }
    if (best.c > 0.6) return { ok: false, reason: 'Corrispondenza troppo debole' };
    this.settings.headingOffset += best.dh;
    this.settings.pitchOffset += best.dp;
    this.request();
    return { ok: true, dh: best.dh, dp: best.dp, err: best.c };
  }

  // Un dito: corregge a mano bussola e inclinazione. Due dita: zoom. Tocco: scheda cima.
  _bindGestures() {
    const c = this.canvas, pts = new Map();
    let last = null, moved = false, pinch0 = null, zoom0 = 1;
    c.addEventListener('pointerdown', (e) => {
      pts.set(e.pointerId, [e.clientX, e.clientY]); c.setPointerCapture(e.pointerId);
      if (pts.size === 1) { last = [e.clientX, e.clientY]; moved = false; }
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); zoom0 = this.zoom; moved = true; }
    });
    c.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size >= 2) {
        const [a, b] = [...pts.values()];
        if (pinch0) this.setZoom(zoom0 * (Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch0));
        return;
      }
      if (!last || pinch0) return;
      const dx = e.clientX - last[0], dy = e.clientY - last[1];
      if (!moved && Math.hypot(dx, dy) < 8) return;
      moved = true;
      const f = this.camera().focal;
      this.settings.headingOffset -= Math.atan(dx / f) / DEG;
      this.settings.pitchOffset += Math.atan(dy / f) / DEG;
      last = [e.clientX, e.clientY];
      this.onDrag?.();
      this.request();
    });
    const up = (e) => {
      if (!pts.delete(e.pointerId)) return;
      if (pts.size > 0) { last = null; return; } // si alza un dito dello zoom: niente trascinamento
      if (!moved) {
        const r = c.getBoundingClientRect();
        const h = hitAt(this.hits, e.clientX - r.left, e.clientY - r.top);
        this.selectedId = h ? h.peak.id : null;
        this.onTapPeak?.(h?.peak || null);
        this.request();
      } else if (!pinch0) this.settings.save?.();
      last = null; pinch0 = null;
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.setZoom(this.zoom * (1 - e.deltaY * 0.0015)); }, { passive: false });
  }
}
