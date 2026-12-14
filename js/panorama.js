// Panorama a 360° calcolato dal terreno, senza fotocamera: trascina per girarti.
import { angDiff } from './geo.js';
import { BINS } from './horizon-core.js';
import { drawRidges, drawLabels } from './render.js';

const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];

export class Panorama {
  constructor({ canvas, settings, onTapPeak }) {
    Object.assign(this, { canvas, settings, onTapPeak });
    this.ctx = canvas.getContext('2d');
    this.hz = null; this.peaks = []; this.hits = [];
    this.az = 0; this.fov = 70; this.selectedId = null; this.active = false;
    this._bind();
    addEventListener('resize', () => this.request());
  }
  setData(hz, peaks) {
    this.hz = hz; this.peaks = peaks;
    // parti guardando la cima più alta visibile
    const best = [...peaks].sort((a, b) => (b.ele || 0) - (a.ele || 0))[0];
    if (best) this.az = best.az;
    this.request();
  }
  setActive(on) { this.active = on; if (on) this.request(); }
  lookAt(az) { this.az = az; this.request(); }
  request() { if (this.active && !this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); }); }

  refEl() {
    const H = this.hz.horizon; let s = 0, n = 0;
    for (let a = -this.fov / 2; a <= this.fov / 2; a += 1) {
      const i = Math.round(((((this.az + a) % 360) + 360) % 360) * BINS / 360) % BINS; s += H[i]; n++;
    }
    return s / n;
  }

  draw() {
    const c = this.canvas, dpr = Math.min(devicePixelRatio || 1, 2);
    const W = c.clientWidth, H = c.clientHeight;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#1b2733'); sky.addColorStop(0.62, '#4f5f6b'); sky.addColorStop(1, '#2a2f33');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    if (!this.hz) return;
    const ppd = W / this.fov, ref = this.refEl(), cy = H * 0.6;
    const project = (az, el) => [W / 2 + angDiff(az, this.az) * ppd, cy - (el - ref) * ppd];
    drawRidges(ctx, this.hz, project, this.az - this.fov / 2 - 1, this.az + this.fov / 2 + 1, {
      fill: '#15191c', bottom: H,
      bands: ['rgba(236,229,216,.9)', 'rgba(236,229,216,.72)', 'rgba(236,229,216,.55)', 'rgba(236,229,216,.4)', 'rgba(236,229,216,.28)'],
      widths: [1.6, 1.4, 1.2, 1, 1],
      horizon: '#f1d49b', horizonWidth: 1.8,
    });
    // bussola in basso
    ctx.font = '500 11px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    const y = H - 92;
    for (let a = Math.ceil((this.az - this.fov / 2) / 5) * 5; a <= this.az + this.fov / 2; a += 5) {
      const x = W / 2 + (a - this.az) * ppd, n = ((a % 360) + 360) % 360;
      const major = n % 45 === 0;
      ctx.fillStyle = major ? '#f4efe6' : 'rgba(244,239,230,.45)';
      ctx.fillRect(x - 0.5, y, 1, major ? 10 : 5);
      if (major) ctx.fillText(CARD[n / 45], x, y + 24);
      else if (n % 15 === 0) ctx.fillText(String(n), x, y + 22);
    }
    ctx.textAlign = 'left';
    const { hits } = drawLabels(ctx, this.peaks, project, { W, top: 86, selectedId: this.selectedId });
    this.hits = hits;
  }

  _bind() {
    const c = this.canvas, pts = new Map();
    let moved = false, pinch0 = null;
    c.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, [e.clientX, e.clientY]); moved = false; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => {
      const prev = pts.get(e.pointerId); if (!prev) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch0) this.fov = Math.min(140, Math.max(12, this.fov * (pinch0 / d)));
        pinch0 = d; moved = true; this.request(); return;
      }
      const dx = e.clientX - prev[0];
      if (Math.abs(dx) > 1) moved = true;
      this.az = (this.az - dx * (this.fov / c.clientWidth) + 360) % 360;
      this.request();
    });
    const up = (e) => {
      pts.delete(e.pointerId); if (pts.size < 2) pinch0 = null;
      if (!moved && pts.size === 0) {
        const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        const h = this.hits.find((h) => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1);
        this.selectedId = h ? h.peak.id : null; this.onTapPeak?.(h?.peak || null); this.request();
      }
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) this.fov = Math.min(140, Math.max(12, this.fov * (1 + e.deltaY * 0.0015)));
      else this.az = (this.az + e.deltaX * (this.fov / c.clientWidth) + 360) % 360;
      this.request();
    }, { passive: false });
  }
}
