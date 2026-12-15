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

const wrap180 = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
// rotazione attorno alla verticale: +deg sposta la direzione in senso orario (verso est)
const rotZ = (v, deg) => {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  return [v[0] * c + v[1] * s, -v[0] * s + v[1] * c, v[2]];
};

export class Orientation {
  constructor() {
    this.f = null; this.u = null;
    this.absolute = false;
    this.listeners = new Set();
    this.yaw = null;      // iOS: scostamento fra lo zero del giroscopio e il nord della bussola
    this._yawOut = 0;     // letture di bussola consecutive molto diverse (per riallinearsi)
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
    const ios = !isAbs && typeof e.webkitCompassHeading === 'number';
    if (!isAbs && !ios && !e.absolute && this.absolute) return; // Android: preferiamo l'evento assoluto
    if (isAbs || ios || e.absolute) this.absolute = true;

    // alpha/beta/gamma vanno usati sempre insieme: sono una sola rotazione. Col telefono
    // in verticale iOS divide il giro fra alpha e gamma in modo instabile, quindi non si
    // può sostituire alpha con la bussola (dava errori di 2×gamma e salti).
    const ax = deviceAxes(e.alpha, e.beta, e.gamma || 0);
    // rotazione dello schermo (portrait/landscape)
    const ang = ((screen.orientation?.angle ?? window.orientation ?? 0) * DEG);
    const c = Math.cos(ang), s = Math.sin(ang);
    // "su" dello schermo; la destra si ricava poi come f × u
    let fwd = ax.fwd;
    let su = [s * ax.right[0] + c * ax.up[0], s * ax.right[1] + c * ax.up[1], s * ax.right[2] + c * ax.up[2]];

    if (ios) {
      // iOS: il giroscopio ha lo zero di alpha in una direzione qualsiasi. La bussola dà il
      // nord: ne ricavo solo lo scostamento, filtrato lentamente (la bussola è rumorosa).
      // Riferimento della bussola: il dorso col telefono in verticale, la cima da piatto.
      const ref = Math.abs(fwd[2]) < 0.7 ? fwd : Math.abs(ax.up[2]) < 0.45 ? ax.up : null;
      if (ref && !(e.webkitCompassAccuracy < 0)) this._updateYaw(wrap180(e.webkitCompassHeading - Math.atan2(ref[0], ref[1]) / DEG));
      if (this.yaw == null) return;
      fwd = rotZ(fwd, this.yaw); su = rotZ(su, this.yaw);
    }

    if (!this.f) { this.f = fwd; this.u = su; }
    else {
      // filtro adattivo: smorza il tremolio da fermo, segue subito i movimenti veri
      const moved = Math.acos(Math.min(1, dot(this.f, fwd))) / DEG;
      const k = Math.min(0.85, 0.12 + moved / 6);
      this.f = norm(this.f.map((v, i) => v + (fwd[i] - v) * k));
      this.u = norm(this.u.map((v, i) => v + (su[i] - v) * k));
    }
    for (const fn of this.listeners) fn();
  }

  _updateYaw(off) {
    if (this.yaw == null) { this.yaw = off; return; }
    const d = wrap180(off - this.yaw);
    if (Math.abs(d) > 25) {
      // una lettura isolata molto diversa è un disturbo; se dura (~1 s) la bussola ha
      // ragione (ricalibrata o telefono ruotato molto in fretta): mi riallineo
      if (++this._yawOut < 40) return;
      this.yaw = off; this._yawOut = 0; return;
    }
    this._yawOut = 0;
    this.yaw = wrap180(this.yaw + d * 0.03);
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
