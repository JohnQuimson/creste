// Vista fotocamera in realtà aumentata + allineamento automatico sulla linea del cielo.
import { DEG, dirVec, vecToAzEl } from './geo.js';
import { BINS } from './horizon-core.js';
import { dot } from './sensors.js';
import { drawRidges, drawLabels } from './render.js';

export class ARView {
  constructor({ video, canvas, orientation, settings, onTapPeak, onHeading }) {
    Object.assign(this, { video, canvas, orientation, settings, onTapPeak, onHeading });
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
  request() { if (this.active && !this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); }); }

  camera() {
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    const vw = this.video.videoWidth || 1280, vh = this.video.videoHeight || 720;
    const fovLong = this.settings.fov * DEG;
    const s = Math.max(W / vw, H / vh);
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
    const cam = this.camera();
    if (!cam.B) return;
    const [heading, pitch] = vecToAzEl(cam.B.f);
    this.onHeading?.(heading, pitch);
    if (!this.hz) return;
    const project = this.projector(cam);
    const half = Math.atan(Math.hypot(W, H) / 2 / cam.focal) / DEG + 4;
    const span = Math.abs(pitch) > 60 ? 180 : Math.min(180, half / Math.cos(Math.min(80, Math.abs(pitch)) * DEG));
    if (this.settings.ridges) {
      drawRidges(ctx, this.hz, project, heading - span, heading + span, {
        bands: ['rgba(255,255,255,.95)', 'rgba(255,255,255,.8)', 'rgba(255,255,255,.62)', 'rgba(255,255,255,.45)', 'rgba(255,255,255,.3)'],
        widths: [2, 1.6, 1.3, 1.1, 1],
        horizon: 'rgba(255,214,140,.95)', horizonWidth: 2.2,
      });
    }
    const { hits } = drawLabels(ctx, this.peaks, project, { W, top: 86, selectedId: this.selectedId });
    this.hits = hits;
  }

  // --- allineamento automatico -------------------------------------------------
  // Trova la linea cielo/montagna nell'immagine e cerca la correzione di bussola e
  // inclinazione che la sovrappone meglio all'orizzonte calcolato dal terreno.
  autoAlign() {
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

  _bindGestures() {
    let last = null, moved = false;
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => { last = [e.clientX, e.clientY]; moved = false; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => {
      if (!last) return;
      const dx = e.clientX - last[0], dy = e.clientY - last[1];
      if (!moved && Math.hypot(dx, dy) < 8) return;
      moved = true;
      const f = this.camera().focal;
      this.settings.headingOffset -= Math.atan(dx / f) / DEG;
      this.settings.pitchOffset += Math.atan(dy / f) / DEG;
      last = [e.clientX, e.clientY];
      this.request();
    });
    c.addEventListener('pointerup', (e) => {
      if (!moved) {
        const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        const h = this.hits.find((h) => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1);
        this.selectedId = h ? h.peak.id : null;
        this.onTapPeak?.(h?.peak || null);
        this.request();
      } else this.settings.save?.();
      last = null;
    });
  }
}
