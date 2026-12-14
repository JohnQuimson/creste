// Fotocamera, GPS e orientamento del telefono -> base della camera nel sistema ENU.
import { DEG } from './geo.js';

export async function startCamera(video) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  });
  video.srcObject = stream;
  await video.play();
  return stream;
}

export function stopCamera(video) {
  const st = video.srcObject;
  if (st) st.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
}

export async function requestOrientationPermission() {
  const D = window.DeviceOrientationEvent;
  if (D && typeof D.requestPermission === 'function') {
    const r = await D.requestPermission();
    if (r !== 'granted') throw new Error('Permesso sensori negato');
  }
}

const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Converte alpha/beta/gamma (W3C, alpha riferito al nord) nei versori del dispositivo
function deviceAxes(alpha, beta, gamma) {
  const a = alpha * DEG, b = beta * DEG, g = gamma * DEG;
  const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
  const right = [cA * cG - sA * sB * sG, cG * sA + cA * sB * sG, -cB * sG];
  const up = [-cB * sA, cA * cB, sB];
  const back = [cG * sA * sB + cA * sG, sA * sG - cA * cG * sB, cB * cG]; // asse +Z (verso l'utente)
  return { right, up, fwd: [-back[0], -back[1], -back[2]] };
}

export class Orientation {
  constructor() {
    this.f = null; this.u = null;
    this.absolute = false;
    this.listeners = new Set();
    this.smoothing = 0.22;
    this._onAbs = (e) => this._handle(e, true);
    this._onRel = (e) => this._handle(e, false);
  }
  start() {
    if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', this._onAbs);
    window.addEventListener('deviceorientation', this._onRel);
  }
  stop() {
    window.removeEventListener('deviceorientationabsolute', this._onAbs);
    window.removeEventListener('deviceorientation', this._onRel);
  }
  _handle(e, isAbs) {
    if (e.alpha == null || e.beta == null) return;
    let alpha = e.alpha;
    if (!isAbs) {
      if (typeof e.webkitCompassHeading === 'number') alpha = 360 - e.webkitCompassHeading; // iOS
      else if (!e.absolute) { if (this.absolute) return; } // Android: preferiamo l'evento assoluto
    }
    if (isAbs || typeof e.webkitCompassHeading === 'number' || e.absolute) this.absolute = true;

    const ax = deviceAxes(alpha, e.beta, e.gamma || 0);
    // rotazione dello schermo (portrait/landscape)
    const ang = ((screen.orientation?.angle ?? window.orientation ?? 0) * DEG);
    const c = Math.cos(ang), s = Math.sin(ang);
    // "su" dello schermo; la destra si ricava poi come f × u
    const su = [s * ax.right[0] + c * ax.up[0], s * ax.right[1] + c * ax.up[1], s * ax.right[2] + c * ax.up[2]];
    if (!this.f) { this.f = ax.fwd; this.u = su; }
    else {
      const k = this.smoothing;
      // evita di mediare attraverso il salto 0/360 su vettori: lavorando in 3D non serve
      this.f = norm(this.f.map((v, i) => v + (ax.fwd[i] - v) * k));
      this.u = norm(this.u.map((v, i) => v + (su[i] - v) * k));
    }
    for (const fn of this.listeners) fn();
  }
  // Base camera con correzioni (gradi): heading (+ declinazione) e pitch
  basis(headingOffset = 0, pitchOffset = 0) {
    if (!this.f) return null;
    let f = this.f, u = this.u;
    const h = headingOffset * DEG, ch = Math.cos(h), sh = Math.sin(h);
    const rotZ = (v) => [v[0] * ch + v[1] * sh, -v[0] * sh + v[1] * ch, v[2]];
    f = rotZ(f); u = rotZ(u);
    let r = norm(cross(f, u));
    u = norm(cross(r, f));
    const p = pitchOffset * DEG, cp = Math.cos(p), sp = Math.sin(p);
    const f2 = norm([f[0] * cp + u[0] * sp, f[1] * cp + u[1] * sp, f[2] * cp + u[2] * sp]);
    const u2 = norm([u[0] * cp - f[0] * sp, u[1] * cp - f[1] * sp, u[2] * cp - f[2] * sp]);
    r = norm(cross(f2, u2));
    return { f: f2, u: u2, r };
  }
}

export function watchGPS(onPos, onErr) {
  if (!navigator.geolocation) { onErr?.(new Error('GPS non disponibile')); return () => {}; }
  const id = navigator.geolocation.watchPosition(
    (p) => onPos({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, alt: p.coords.altitude }),
    (e) => onErr?.(e),
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}
