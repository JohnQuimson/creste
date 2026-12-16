// Avvio e stato dell'app: posizione, sensori, calcolo dell'orizzonte, passaggio fra le schermate.
import { haversine, bearing, bboxAround, elevAngle, vecToAzEl, DEG } from './geo.js';
import { MAX_DIST } from './dem.js';
import { Orientation, startCamera, stopCamera, requestOrientationPermission, watchGPS } from './sensors.js';
import { ARView } from './ar.js';
import { listPacks, coverageAt } from './packs.js';
import { loadAllPeaks, mergeTop, fetchPeaksBBox } from './peaks.js';
import { $, toast, progress } from './ui.js';
import { Vette } from './vette.js';
import { Scheda } from './scheda.js';
import { Zone } from './zone.js';
import { Sole } from './sole.js';

// ---------------- impostazioni ----------------
const DEFAULTS = { camera: true, fov: 66, headingOffset: 0, pitchOffset: 0, declination: 3.2, ridges: true, sun: true };
const settings = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('creste-settings') || '{}'));
// da quando le montagne non si trascinano più di lato, le vecchie correzioni non valgono
if ((settings.sensorsV || 0) < 3) Object.assign(settings, { headingOffset: 0, pitchOffset: 0, declination: 3.2, sensorsV: 3 });
settings.save = () => {
  const { save, ...rest } = settings; void save;
  localStorage.setItem('creste-settings', JSON.stringify(rest));
};
settings.save();

// ---------------- stato ----------------
const state = {
  gps: null, manual: null, // {lat, lon}
  computedAt: null, computing: false, pending: null,
  peaks: mergeTop([]), livePeaksKey: null, livePeaks: [],
  result: null, visible: new Set(), view: 'ar', started: false, target: null,
};
const observer = () => state.manual || state.gps;

// Riga sotto la ricerca: dice solo ciò che serve sapere in questo punto
function renderStatus() {
  const el = $('#status'), o = observer(), online = navigator.onLine;
  let cls = '', text = '';
  if (!o) text = 'Cerco la posizione…';
  else if (sole.otherDay) { cls = 'warn'; text = `Sole del ${sole.otherDay}, torna a oggi`; }
  else if (state.manual) { cls = 'warn'; text = 'Torna alla tua posizione'; }
  else {
    const cov = coverageAt(o.lat, o.lon);
    if (cov?.pack.ok === false) { cls = 'warn'; text = 'Zona incompleta'; }
    else if (cov?.level === 3) { cls = 'ok'; text = online ? '' : 'Senza rete'; }
    else if (online) text = 'Scarica zona';
    else { cls = cov ? 'warn' : 'bad'; text = cov ? 'Senza rete, poco dettaglio' : 'Senza rete, zona non scaricata'; }
  }
  el.className = `status glass ${cls}`; el.textContent = text; el.hidden = !text;
}
$('#status').onclick = () => {
  if (sole.otherDay) { sole.now(); renderStatus(); return; }
  if (state.manual) { state.manual = null; renderStatus(); if (state.gps) compute(state.gps); else toast('Cerco la posizione…'); return; }
  const o = observer(); if (!o) return;
  setView('map'); zone.show(o.lat, o.lon);
};

// ---------------- viste ----------------
const orientation = new Orientation();
const ar = new ARView({
  video: $('#video'), canvas: $('#ar-canvas'), orientation, settings,
  onTapPeak: (p) => scheda.open(p),
  onTapSun: () => sole.open(),
  onZoom: (z) => {
    const b = $('#btn-zoom');
    b.textContent = `${(Math.round(z * 10) / 10).toLocaleString('it-IT')}×`; b.classList.toggle('on', z > 1.05);
  },
  onFrame: (f) => renderGuide(f),
  insets: () => ({ top: $('#ar-top').offsetHeight + 8, bottom: innerHeight - $('#tabs').offsetTop + 2 }),
});
$('#btn-zoom').onclick = () => ar.setZoom(ar.zoom < 1.9 ? 2 : ar.zoom < 3.9 ? 4 : 1);

const vette = new Vette({ observer, peaks: () => state.peaks, visible: () => state.visible, open: (p) => scheda.open(p) });
const allPeaks = async () => { if (!vette.all.length) await vette.load(); return vette.all; };
const scheda = new Scheda({
  place: (p) => vette.place(p), all: () => vette.all, load: allPeaks, visible: () => state.visible, ready: () => !!state.result,
  sunOver: (p) => sole.over(state.result?.peaks.find((x) => x.id === p.id)),
  ground: () => state.result?.observer.ground ?? null,
  onFind: (p) => findInAR(p),
  onMap: (p) => { setView('map'); zone.show(p.lat, p.lon, 6000); },
  onOpen: () => ar.setActive(false),
  onClose: () => ar.setActive(state.view === 'ar'),
});
const zone = new Zone({
  observer, gps: () => state.gps, all: allPeaks, onStatus: renderStatus,
  warm: (points) => worker.postMessage({ type: 'warm', points }),
  onPacks: async () => { await reloadPeaks(); renderStatus(); state.computedAt = null; maybeRecompute(); },
  onObserve: (pt) => { state.manual = pt; clearTarget(); renderStatus(); compute(pt); openAR(); },
});

const sole = new Sole({ observer: () => state.manual || state.result?.observer || state.gps, horizon: () => state.result?.horizon, peaks: () => state.result?.peaks || [], settings, onChange: (m) => ar.setSun(m), onStatus: renderStatus });

const closeSheets = () => { document.querySelectorAll('.sheet').forEach((s) => { s.hidden = true; }); sole.closed(); };
function setView(v) {
  state.view = v;
  document.querySelectorAll('.view').forEach((s) => s.classList.toggle('on', s.dataset.view === v));
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === v));
  $('#tabs').style.setProperty('--i', ['ar', 'peaks', 'map'].indexOf(v));
  closeSheets();
  ar.setActive(v === 'ar');
  const vid = $('#video');
  if (v !== 'ar' && vid.srcObject) stopCamera(vid);
  else if (v === 'ar' && settings.camera && !vid.srcObject && state.started) applyCamera();
  if (v === 'map') zone.open();
  if (v === 'peaks') vette.render();
}
const openAR = () => (state.started ? setView('ar') : startAR());
document.querySelectorAll('.tabs button').forEach((b) => { b.onclick = () => (b.dataset.tab === 'ar' ? openAR() : setView(b.dataset.tab)); });
document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => { b.parentElement.hidden = true; if (b.parentElement.id === 'sun-sheet') sole.closed(); }; });

// frecce dell'elenco: girano con il telefono e puntano alla vetta vera
orientation.listeners.add(() => {
  if (state.view !== 'peaks') return;
  const B = orientation.basis(settings.headingOffset + settings.declination); if (!B) return;
  // col telefono tenuto in piano conta dove punta il bordo alto, non il dorso
  const ref = Math.abs(B.f[2]) > 0.7 ? B.u : B.f;
  $('#peaks-list').style.setProperty('--head', vecToAzEl(ref)[0].toFixed(1));
});

// ---------------- cerca una vetta ----------------
async function openFinder() {
  $('#finder').hidden = false; $('#finder-q').value = ''; $('#finder-q').focus();
  renderFinder(); await allPeaks(); renderFinder();
}
function renderFinder() {
  const q = $('#finder-q').value.trim(), w = (p) => (p.top ? 9000 : 0) + (p.ele || 0);
  // senza testo: le più importanti che si vedono da qui
  const list = q ? vette.search(q, 30) : [...(state.result?.peaks || [])].sort((a, b) => w(b) - w(a)).slice(0, 20);
  vette.rows($('#finder-list'), list, (p) => { closeFinder(); findInAR(p); }, q ? 'Nessun risultato' : '');
}
const closeFinder = () => { $('#finder').hidden = true; $('#finder-q').blur(); };
$('#btn-find').onclick = openFinder;
$('#finder-close').onclick = closeFinder;
$('#finder-q').addEventListener('input', renderFinder);

// Guida verso una vetta: il cartello indica dov'è, anche se altre montagne la coprono
function findInAR(p) {
  state.target = p;
  if (!observer()) toast('Cerco la posizione…');
  openAR(); placeTarget();
}
function placeTarget() {
  const p = state.target, o = observer(); if (!p || !o) return;
  const seen = state.result?.peaks.find((x) => x.id === p.id);
  const dist = haversine(o.lat, o.lon, p.lat, p.lon), h0 = state.result?.observer.h ?? 0;
  ar.setTarget(seen ? { ...seen, seen: true } : { ...p, dist, az: bearing(o.lat, o.lon, p.lat, p.lon), el: p.ele > 0 ? elevAngle(p.ele, h0, dist) / DEG : 0 });
  $('#guide-name').textContent = p.name; $('#guide-text').textContent = '';
  $('#guide').dataset.dir = ''; $('#guide').hidden = false;
}
function clearTarget() { state.target = null; ar.setTarget(null); $('#guide').hidden = true; }
$('#guide-x').onclick = clearTarget;
$('#guide-sign').onclick = () => state.target && scheda.open(state.target);
function renderGuide({ turn, tilt, inView }) {
  const a = Math.abs(Math.round(turn)), dir = inView || a < 4 ? '' : turn < 0 ? 'l' : 'r';
  const text = inView ? (ar.target.seen || !state.result ? 'Eccola' : 'Coperta da altre montagne')
    : dir ? `${a}° a ${dir === 'l' ? 'sinistra' : 'destra'}` : tilt > 0 ? 'Alza il telefono' : 'Abbassa il telefono';
  if ($('#guide-text').textContent !== text) $('#guide-text').textContent = text;
  if ($('#guide').dataset.dir !== dir) $('#guide').dataset.dir = dir;
}

// ---------------- calcolo (worker) ----------------
const worker = new Worker(new URL('./horizon.worker.js', import.meta.url), { type: 'module' });
let jobId = 0;
const PHASES = { terreno: [0, 0.45], orizzonte: [0.45, 0.9], cime: [0.9, 1] };
worker.onmessage = (e) => {
  const m = e.data;
  if (m.id !== jobId || m.type === 'warmed') return;
  if (m.type === 'progress') { if (!zone.busy) { const [a, b] = PHASES[m.phase]; progress(a + (b - a) * m.p); } return; }
  state.computing = false; if (!zone.busy) progress(null);
  if (m.type === 'error') toast(m.message, 4200);
  const old = state.result;
  // spostandosi di poco si tiene il profilo fine finché non è pronto quello nuovo
  if (m.type === 'result' && (m.final || !old?.final || haversine(old.observer.lat, old.observer.lon, m.observer.lat, m.observer.lon) > 1000)) {
    state.result = m; state.visible = new Set(m.peaks.map((p) => p.id));
    ar.setData(m, m.peaks); placeTarget(); renderStatus(); sole.refresh();
    if (state.view === 'peaks') vette.render();
    if (m.final && !m.peaks.length) toast('Da qui non si vede nessuna vetta');
  }
  if (state.pending) { const p = state.pending; state.pending = null; compute(p); }
};

async function ensureLivePeaks(o) {
  // se online e il punto non è coperto da una zona, prende al volo le cime intorno
  if (coverageAt(o.lat, o.lon) || !navigator.onLine) return;
  const key = `${o.lat.toFixed(1)},${o.lon.toFixed(1)}`;
  if (state.livePeaksKey === key) return;
  try {
    state.livePeaks = await fetchPeaksBBox(bboxAround(o.lat, o.lon, 60000));
    state.livePeaksKey = key;
    await reloadPeaks();
  } catch { toast('Vette non scaricate'); }
}

async function reloadPeaks() {
  const stored = await loadAllPeaks(listPacks().map((p) => p.id));
  const byId = new Map(stored.map((p) => [p.id, p]));
  for (const p of state.livePeaks) if (!byId.has(p.id)) byId.set(p.id, p);
  state.peaks = mergeTop([...byId.values()].filter((p) => !String(p.id).startsWith('top-')));
}

async function compute(o) {
  if (!o) return;
  if (state.computing) { state.pending = o; return; }
  state.computing = true; if (!zone.busy) progress(0.02);
  await ensureLivePeaks(o);
  const peaks = state.peaks.filter((p) => haversine(o.lat, o.lon, p.lat, p.lon) < MAX_DIST);
  state.computedAt = { lat: o.lat, lon: o.lon };
  worker.postMessage({ type: 'compute', id: ++jobId, lat: o.lat, lon: o.lon, eyeHeight: 2, peaks, allowNetwork: navigator.onLine });
}

function maybeRecompute() {
  const o = observer(); if (!o) return;
  if (!state.computedAt || haversine(o.lat, o.lon, state.computedAt.lat, state.computedAt.lon) > 150) compute(o);
}

// ---------------- avvio ----------------
let stopGPS = null;
function onPosition(pos) {
  const first = !state.gps;
  state.gps = pos; renderStatus(); zone.me();
  if (!state.manual) maybeRecompute();
  if (first) { placeTarget(); if (state.view === 'peaks') vette.render(); }
}
function startGPS() {
  if (stopGPS) return;
  stopGPS = watchGPS(onPosition, (err) => state.gps || toast(err.code === 1 ? 'Posizione negata, scegli un punto in Zone' : 'GPS non disponibile', 4000));
}

async function enableSensors() {
  try { await requestOrientationPermission(); $('#btn-sensors').hidden = true; }
  catch (e) { console.warn(e); $('#btn-sensors').hidden = false; } // iOS: serve un tocco
  orientation.start();
}
orientation.listeners.add(() => { if (!$('#btn-sensors').hidden) $('#btn-sensors').hidden = true; });
const checkSensors = (ms) => setTimeout(() => { if (!orientation.f && $('#btn-sensors').hidden) toast('Bussola non disponibile', 3500); }, ms);
$('#btn-sensors').onclick = async () => { await enableSensors(); checkSensors(2000); };

async function startAR() {
  await enableSensors(); checkSensors(2500);
  state.started = true; // "Inquadra" è attiva, con o senza fotocamera
  setView('ar'); // prima la vista: su iPhone un video avviato da nascosto resta piccolo
  await applyCamera();
}

let starting = null;
function applyCamera() {
  if (settings.camera && !$('#video').srcObject) starting ||= openCamera().finally(() => { starting = null; });
  if (!settings.camera) stopCamera($('#video'));
  $('#video').hidden = !settings.camera;
  $('#btn-cam').setAttribute('aria-pressed', settings.camera);
  ar.request();
  return starting;
}
// A ogni accensione un riquadro video nuovo e già visibile: quello usato prima, su iPhone,
// può tornare con le misure vecchie e occupare solo un angolo dello schermo
async function openCamera() {
  const old = $('#video'), v = old.cloneNode(false);
  stopCamera(old); v.hidden = false; v.muted = true; v.addEventListener('resize', () => ar.request());
  old.replaceWith(v); ar.video = v;
  try { await startCamera(v); }
  catch { settings.camera = false; settings.save(); toast('Fotocamera non disponibile'); }
  if (!settings.camera || state.view !== 'ar') stopCamera(v); // spenta, o cambiata scheda, mentre si accendeva
  v.hidden = !settings.camera;
  $('#btn-cam').setAttribute('aria-pressed', settings.camera);
  ar.request();
}
$('#btn-cam').onclick = async () => { settings.camera = !settings.camera; settings.save(); await applyCamera(); };

async function begin(camera) {
  $('#intro').hidden = true; localStorage.setItem('creste-started', '1');
  settings.camera = camera; settings.save();
  startGPS(); maybeShowInstall();
  await startAR();
}
$('#btn-start').onclick = () => begin(true);
$('#btn-no-cam').onclick = () => begin(false);

// ---------------- ricentra ----------------
// Rilegge tutto da capo: nord della bussola, posizione GPS precisa, terreno attorno.
$('#btn-recenter').onclick = () => {
  const b = $('#btn-recenter'); if (b.classList.contains('busy')) return;
  b.classList.add('busy');
  settings.headingOffset = 0; settings.pitchOffset = 0; settings.save();
  orientation.recenter(); ar.setZoom(1); state.manual = null; renderStatus();
  const end = (msg) => { b.classList.remove('busy'); toast(msg, 3600); };
  navigator.geolocation.getCurrentPosition((p) => {
    state.gps = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, alt: p.coords.altitude };
    zone.me(); renderStatus(); compute(state.gps);
    end(`Ricentrato, ±${Math.round(p.coords.accuracy)} m`);
  }, () => {
    if (state.gps) compute(state.gps);
    end('Ricentrato, GPS non disponibile');
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 });
};

// ---------------- regola la vista ----------------
$('#btn-align').onclick = () => {
  const r = ar.autoAlign();
  if (r.ok) { settings.save(); syncCalib(); toast('Allineato'); }
  else toast('Inquadra le montagne contro il cielo', 3600);
};
const sliders = [['fov', '#s-fov', '#o-fov'], ['pitchOffset', '#s-pitch', '#o-pitch']];
const deg = (v) => `${(+v).toLocaleString('it-IT', { maximumFractionDigits: 1 })}°`;
function syncCalib() {
  for (const [k, s, o] of sliders) { $(s).value = settings[k]; $(o).textContent = deg(settings[k]); }
  $('#s-ridges').checked = settings.ridges;
}
for (const [k, s, o] of sliders) $(s).addEventListener('input', (e) => {
  settings[k] = parseFloat(e.target.value); $(o).textContent = deg(settings[k]); settings.save(); ar.request();
});
$('#s-ridges').onchange = (e) => { settings.ridges = e.target.checked; settings.save(); ar.request(); };
$('#btn-calib').onclick = () => { syncCalib(); $('#calib').hidden = false; };

// ---------------- installazione sull'iPhone ----------------
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
const needsInstall = isIOS && !installed;
$('#install-note').hidden = !needsInstall;
const showInstall = () => { closeSheets(); $('#install-card').hidden = false; };
$('#install-close').onclick = () => { $('#install-card').hidden = true; localStorage.setItem('creste-install-seen', '1'); };
$('#btn-install-help').onclick = showInstall;
function maybeShowInstall() {
  if (needsInstall && !localStorage.getItem('creste-install-seen')) setTimeout(showInstall, 1500);
}
addEventListener('online', () => { renderStatus(); state.computedAt = null; maybeRecompute(); });
addEventListener('offline', renderStatus);

// La pagina non si ingrandisce mai: il doppio tocco lo blocca il CSS (touch-action), qui il
// pizzico di Safari, che ignora user-scalable=no. Mappa, montagne e 3D hanno il loro zoom.
for (const t of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(t, (e) => { if (!e.target.closest?.('#map')) e.preventDefault(); }, { passive: false });

// ---------------- bootstrap ----------------
(async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try { await Promise.all([document.fonts.load('600 16px "Barlow Condensed"'), document.fonts.load('500 12px "IBM Plex Mono"')]); } catch {}
  await reloadPeaks();
  renderStatus();
  setView('ar');
  if (localStorage.getItem('creste-started')) { $('#intro').hidden = true; startGPS(); maybeShowInstall(); startAR(); }
})();
