import { haversine, fmtKm, bboxAround } from './geo.js';
import { MAX_DIST } from './dem.js';
import { Orientation, startCamera, stopCamera, requestOrientationPermission, watchGPS } from './sensors.js';
import { ARView } from './ar.js';
import { Panorama } from './panorama.js';
import { listPacks, regionPlan, zonePlan, planFor, estimateMB, downloadPack, removePack, coverageAt, verifyPack, markPack, ZONE_DETAIL, ZONE_PEAKS } from './packs.js';
import { loadAllPeaks, mergeTop, fetchPeaksBBox } from './peaks.js';

const $ = (s) => document.querySelector(s);
const CARD = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
const cardinal = (a) => CARD[Math.round(a / 22.5) % 16];
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------------- impostazioni ----------------
const DEFAULTS = { camera: true, fov: 66, headingOffset: 0, pitchOffset: 0, declination: 3.2, ridges: true };
const settings = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('creste-settings') || '{}'));
// le correzioni salvate prima della nuova lettura dei sensori compensavano un errore che
// non c'è più: azzerate una volta sola
if ((settings.sensorsV || 0) < 2) { settings.headingOffset = 0; settings.pitchOffset = 0; settings.sensorsV = 2; }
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
  result: null, view: 'ar', camera: false,
};
const observer = () => state.manual || state.gps;

// ---------------- UI di base ----------------
let toastT;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
}
function progress(p) {
  const el = $('#progress');
  if (p == null) { el.classList.remove('on'); return; }
  el.classList.add('on'); el.firstElementChild.style.width = `${Math.round(p * 100)}%`;
}
function renderWhere() {
  const o = observer(), el = $('#where');
  if (!o) { el.textContent = 'In attesa della posizione…'; return; }
  const h = state.result ? ` · <b>${Math.round(state.result.observer.ground).toLocaleString('it-IT')} m</b>` : '';
  const src = state.manual ? 'punto scelto' : `GPS ±${Math.round(o.acc || 0)} m`;
  const n = state.result ? ` · ${state.result.peaks.length} cime` : '';
  el.innerHTML = `${o.lat.toFixed(4)}, ${o.lon.toFixed(4)}${h} · ${src}${n}`;
  $('#btn-pos').classList.toggle('manual', !!state.manual);
  $('#btn-pos').textContent = state.manual ? 'MANUALE' : 'GPS';
  renderOffline();
}

// Indicatore in Inquadra: si può usare qui senza rete?
function renderOffline() {
  const chip = $('#offline-chip'), o = observer();
  if (!o) { chip.hidden = true; return; }
  const cov = coverageAt(o.lat, o.lon), online = navigator.onLine;
  const name = cov ? `<b>${esc(cov.pack.name)}</b>` : '';
  let cls = '', html;
  if (cov && cov.pack.ok === false) { cls = 'warn'; html = `${name} incompleta · tocca per completarla`; }
  else if (cov?.level === 3) { cls = 'ok'; html = `Pronta offline · ${name}`; }
  else if (cov?.level === 2) { cls = 'warn'; html = `Offline con ${name} (a ${fmtKm(cov.d)}): poco dettaglio vicino`; }
  else if (cov?.level === 1) { cls = 'warn'; html = online ? 'Qui offline solo dati grossolani · tocca per scaricare la zona' : 'Senza rete · qui solo dati grossolani'; }
  else if (online) html = 'Online · tocca per scaricare la zona e usarla senza rete';
  else { cls = 'bad'; html = 'Senza rete e senza dati scaricati per questo posto'; }
  chip.className = `status-chip ${cls}`; chip.innerHTML = html; chip.hidden = false;
}
$('#offline-chip').onclick = () => { const o = observer(); if (o) openZoneAt(o.lat, o.lon); };

// ---------------- viste ----------------
const orientation = new Orientation();
const ar = new ARView({
  video: $('#video'), canvas: $('#ar-canvas'), orientation, settings,
  onTapPeak: (p) => showPeak(p),
  onZoom: (z) => {
    const b = $('#btn-zoom');
    const r = Math.round(z * 10) / 10;
    b.textContent = `${r % 1 ? r.toFixed(1).replace('.', ',') : r}×`;
    b.classList.toggle('on', z > 1.05);
  },
  bottomInset: () => $('.tabs').offsetHeight,
});
ar.onDrag = () => hideHint(0);
// zoom a scatti col pulsante: 1× → 2× → 4× → 1×
$('#btn-zoom').onclick = () => ar.setZoom(ar.zoom < 1.9 ? 2 : ar.zoom < 3.9 ? 4 : 1);

let hintT;
function showHint(text) {
  const h = $('#ar-hint'); h.textContent = text; h.classList.remove('gone');
  hideHint(5000);
}
function hideHint(ms) { clearTimeout(hintT); hintT = setTimeout(() => $('#ar-hint').classList.add('gone'), ms); }
const pano = new Panorama({ canvas: $('#pano-canvas'), settings, onTapPeak: (p) => showPeak(p) });

function setView(v) {
  state.view = v;
  document.querySelectorAll('.view').forEach((s) => s.classList.toggle('on', s.dataset.view === v));
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === v));
  ar.setActive(v === 'ar'); pano.setActive(v === 'pano');
  const vid = $('#video');
  if (v !== 'ar' && vid.srcObject) stopCamera(vid);
  else if (v === 'ar' && settings.camera && !vid.srcObject && state.camera) applyCamera();
  $('#calib').hidden = true;
  if (v === 'map') initMap();
  $('#peak-card').hidden = v === 'map' || !$('#peak-card').dataset.id;
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.tab === 'ar' && !state.camera) { startAR(); return; }
  setView(b.dataset.tab);
}));

// ---------------- scheda cima ----------------
let shownPeak = null;
function showPeak(p) {
  const card = $('#peak-card');
  shownPeak = p;
  if (!p) { card.hidden = true; delete card.dataset.id; return; }
  card.dataset.id = p.id;
  $('#peak-eyebrow').textContent = p.top ? 'Grande cima delle Alpi' : 'Cima visibile';
  $('#peak-name').textContent = p.name;
  $('#peak-ele').textContent = `${Math.round(p.ele > 0 ? p.ele : p.h).toLocaleString('it-IT')} m`;
  $('#peak-dist').textContent = fmtKm(p.dist);
  $('#peak-dir').textContent = `${cardinal(p.az)} ${Math.round(p.az)}°`;
  card.hidden = false;
}
$('#peak-close').onclick = () => { ar.selectedId = pano.selectedId = null; showPeak(null); ar.request(); pano.request(); };
$('#peak-pano').onclick = () => { if (!shownPeak) return; pano.selectedId = shownPeak.id; setView('pano'); pano.lookAt(shownPeak.az); };
$('#peak-map').onclick = () => {
  if (!shownPeak) return; const p = shownPeak; setView('map');
  setTimeout(() => map?.setView([p.lat, p.lon], 13), 50);
};

// ---------------- calcolo (worker) ----------------
const worker = new Worker(new URL('./horizon.worker.js', import.meta.url), { type: 'module' });
let jobId = 0;
const PHASES = { terreno: [0, 0.45], orizzonte: [0.45, 0.9], cime: [0.9, 1] };
worker.onmessage = (e) => {
  const m = e.data;
  if (m.id !== jobId) return;
  if (m.type === 'progress') { const [a, b] = PHASES[m.phase]; progress(a + (b - a) * m.p); return; }
  state.computing = false; progress(null);
  if (m.type === 'error') { toast(m.message, 4200); }
  if (m.type === 'result') {
    state.result = m;
    ar.setData(m, m.peaks); pano.setData(m, m.peaks);
    renderWhere(); updateMapPeaks();
    if (!m.peaks.length) toast('Nessuna cima visibile da qui con i dati disponibili');
  }
  if (state.pending) { const p = state.pending; state.pending = null; compute(p); }
};

async function ensureLivePeaks(o) {
  // se online e il punto non è coperto da un pacchetto, scarica al volo le cime intorno
  if (coverageAt(o.lat, o.lon) || !navigator.onLine) return;
  const key = `${o.lat.toFixed(1)},${o.lon.toFixed(1)}`;
  if (state.livePeaksKey === key) return;
  try {
    toast('Scarico le cime intorno a te…');
    state.livePeaks = await fetchPeaksBBox(bboxAround(o.lat, o.lon, 60000));
    state.livePeaksKey = key;
    await reloadPeaks();
  } catch { toast('Cime non scaricate: uso solo i dati offline'); }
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
  state.computing = true; progress(0.02);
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
function startGPS() {
  if (stopGPS) return;
  stopGPS = watchGPS((pos) => {
    state.gps = pos; renderWhere(); updateMapMe();
    if (!state.manual) maybeRecompute();
  }, (err) => toast(err.code === 1 ? 'Posizione negata: scegli un punto dalla mappa' : 'GPS non disponibile', 4000));
}

async function enableSensors() {
  try { await requestOrientationPermission(); $('#btn-sensors').hidden = true; }
  catch (e) { console.warn(e); $('#btn-sensors').hidden = false; } // iOS: serve un tocco
  orientation.start();
}
orientation.listeners.add(() => { if (!$('#btn-sensors').hidden) $('#btn-sensors').hidden = true; });
$('#btn-sensors').onclick = async () => {
  await enableSensors();
  setTimeout(() => { if (!orientation.f) toast('Nessun dato dai sensori di movimento', 4000); }, 2000);
};

async function startAR() {
  await enableSensors();
  setTimeout(() => { if (!orientation.f && $('#btn-sensors').hidden) toast('Nessun dato dai sensori di movimento: la vista non può seguirti', 4500); }, 2500);
  state.camera = true; // la vista "Inquadra" è attiva, con o senza fotocamera
  await applyCamera();
  setView('ar');
}

async function applyCamera() {
  const v = $('#video');
  if (settings.camera) {
    if (!v.srcObject) {
      try { await startCamera(v); }
      catch (e) { settings.camera = false; settings.save(); toast('Fotocamera non disponibile: uso la sagoma disegnata', 4000); }
    }
  } else stopCamera(v);
  v.hidden = !settings.camera;
  $('#btn-cam').classList.toggle('off', !settings.camera);
  $('#btn-align').hidden = !settings.camera;
  $('#btn-lines').hidden = !settings.camera; // a camera spenta la sagoma è sempre disegnata
  showHint(settings.camera ? 'Trascina per rifinire · due dita per lo zoom' : 'Muovi il telefono: la sagoma segue la bussola');
  ar.request();
}
$('#btn-cam').onclick = async () => { settings.camera = !settings.camera; settings.save(); await applyCamera(); };

$('#btn-start').onclick = async () => {
  $('#intro').hidden = true;
  localStorage.setItem('creste-started', '1');
  startGPS(); maybeShowInstall();
  await startAR();
};
$('#btn-pano-only').onclick = async () => {
  $('#intro').hidden = true; localStorage.setItem('creste-started', '1');
  settings.camera = false; settings.save(); startGPS(); maybeShowInstall(); await startAR();
};

$('#btn-pos').onclick = () => {
  if (!state.manual) return;
  state.manual = null; renderWhere(); updateMapMe();
  if (state.gps) compute(state.gps); else toast('In attesa del GPS…');
};

// ---------------- allineamento e calibrazione ----------------
$('#btn-align').onclick = () => {
  const r = ar.autoAlign();
  if (r.ok) { settings.save(); toast(`Allineato: bussola ${r.dh >= 0 ? '+' : ''}${r.dh.toFixed(1)}°, inclinazione ${r.dp >= 0 ? '+' : ''}${r.dp.toFixed(1)}°`); }
  else toast(`${r.reason}. Inquadra un orizzonte netto contro il cielo.`, 3600);
};
const sliders = [['fov', '#s-fov', '#o-fov', (v) => `${v}°`], ['headingOffset', '#s-head', '#o-head', (v) => `${v > 0 ? '+' : ''}${(+v).toFixed(1)}°`],
  ['pitchOffset', '#s-pitch', '#o-pitch', (v) => `${v > 0 ? '+' : ''}${(+v).toFixed(1)}°`], ['declination', '#s-decl', '#o-decl', (v) => `${(+v).toFixed(1)}° E`]];
function syncCalib() {
  for (const [k, s, o, f] of sliders) { $(s).value = settings[k]; $(o).textContent = f(settings[k]); }
  $('#s-ridges').checked = settings.ridges;
}
for (const [k, s, o, f] of sliders) $(s).addEventListener('input', (e) => {
  settings[k] = parseFloat(e.target.value); $(o).textContent = f(settings[k]); settings.save(); ar.request();
});
$('#s-ridges').onchange = (e) => { settings.ridges = e.target.checked; settings.save(); syncLinesBtn(); ar.request(); };
function syncLinesBtn() { $('#btn-lines').classList.toggle('off', !settings.ridges); }
$('#btn-lines').onclick = () => { settings.ridges = !settings.ridges; settings.save(); syncLinesBtn(); ar.request(); };
syncLinesBtn();
$('#btn-calib').onclick = () => { syncCalib(); $('#calib').hidden = false; };
$('#calib-close').onclick = () => { $('#calib').hidden = true; };
$('#btn-reset').onclick = () => { settings.headingOffset = 0; settings.pitchOffset = 0; settings.save(); syncCalib(); ar.request(); };

// ---------------- mappa e pacchetti ----------------
let map = null, L = null, pickMarker = null, meMarker = null, packLayer = null, peakLayer = null, previewLayer = null, picked = null;
let mapReady = null;
function initMap() {
  if (mapReady) { if (map) setTimeout(() => map.invalidateSize(), 30); return mapReady; }
  return (mapReady = createMap());
}
// apre la scheda Zone già sul punto indicato (es. dove sei adesso)
async function openZoneAt(lat, lon) {
  setView('map');
  await initMap();
  map.invalidateSize();
  setPicked(lat, lon);
  // il pannello in basso copre parte della mappa: centro il cerchio nella parte visibile
  const sheet = innerWidth < 900 ? $('.map-sheet').offsetHeight : 0;
  map.fitBounds(L.latLng(lat, lon).toBounds(ZONE_DETAIL * 2.4), { animate: false, paddingTopLeft: [0, 56], paddingBottomRight: [0, sheet] });
}
async function createMap() {
  L = await import('../vendor/leaflet/leaflet-src.esm.js');
  const o = observer() || { lat: 45.07, lon: 7.4 };
  map = L.map('map', { zoomControl: false, attributionControl: true }).setView([o.lat, o.lon], 10);
  L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    maxZoom: 17, subdomains: 'abc',
    attribution: '© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)',
  }).addTo(map);
  packLayer = L.layerGroup().addTo(map);
  peakLayer = L.layerGroup().addTo(map);
  previewLayer = L.layerGroup().addTo(map);
  map.on('click', (e) => setPicked(e.latlng.lat, e.latlng.lng));
  renderPacks(); updateMapMe(); updateMapPeaks();
}
function setPicked(lat, lon) {
  picked = { lat, lon };
  const icon = L.divIcon({ className: '', html: '<div class="zone-dot"></div>', iconSize: [14, 14] });
  if (!pickMarker) {
    pickMarker = L.marker([lat, lon], { icon, draggable: true }).addTo(map);
    pickMarker.on('dragend', () => { const p = pickMarker.getLatLng(); setPicked(p.lat, p.lng); });
  } else pickMarker.setLatLng([lat, lon]);
  // anteprima di cosa copre il pacchetto, prima di scaricarlo
  previewLayer.clearLayers();
  L.circle([lat, lon], { radius: ZONE_DETAIL, color: '#d62a1e', weight: 2, fillColor: '#d62a1e', fillOpacity: 0.1, interactive: false }).addTo(previewLayer);
  L.circle([lat, lon], { radius: ZONE_PEAKS, color: '#d62a1e', weight: 1.5, dashArray: '5 6', fill: false, interactive: false }).addTo(previewLayer);
  const plan = zonePlan(lat, lon), cov = coverageAt(lat, lon);
  const already = cov?.level === 3 ? `<br>Già coperto da <b>${esc(cov.pack.name)}</b>.` : '';
  $('#picked').innerHTML = `Punto: <b>${lat.toFixed(4)}, ${lon.toFixed(4)}</b> · pacchetto ≈ ${estimateMB(plan)} MB<br>` +
    `<span class="legend">Cerchio pieno: terreno dettagliato (${ZONE_DETAIL / 1000} km). Tratteggiato: cime con nome (${ZONE_PEAKS / 1000} km). Le montagne lontane si vedono fino a 250 km.</span>${already}`;
  $('#btn-zone').disabled = false; $('#btn-observe').disabled = false;
}
function updateMapMe() {
  if (!map || !state.gps) return;
  const icon = L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [14, 14] });
  if (!meMarker) meMarker = L.marker([state.gps.lat, state.gps.lon], { icon, interactive: false }).addTo(map);
  else meMarker.setLatLng([state.gps.lat, state.gps.lon]);
}
function updateMapPeaks() {
  if (!map || !state.result) return;
  peakLayer.clearLayers();
  for (const p of state.result.peaks) {
    L.circleMarker([p.lat, p.lon], { radius: p.top ? 5 : 3, color: '#d62a1e', weight: 1.5, fillColor: '#fff', fillOpacity: 1 })
      .bindTooltip(`${p.name} · ${Math.round(p.ele > 0 ? p.ele : p.h)} m`).addTo(peakLayer);
  }
}
function renderPacks() {
  const ul = $('#packs'), packs = listPacks();
  ul.innerHTML = packs.length ? '' : '<li class="empty">Nessun pacchetto offline. Senza campo vedrai solo ciò che è già in cache.</li>';
  packLayer?.clearLayers();
  for (const p of packs) {
    const li = document.createElement('li');
    li.innerHTML = `<div><strong></strong><small><span class="st">controllo…</span> · ${p.peaks.toLocaleString('it-IT')} cime · ${p.mb.toLocaleString('it-IT')} MB · ${new Date(p.date).toLocaleDateString('it-IT')}</small></div>
      <button data-a="fix" hidden>Completa</button><button data-a="go">Vai</button><button data-a="del">Elimina</button>`;
    li.querySelector('strong').textContent = p.name;
    const st = li.querySelector('.st'), fix = li.querySelector('[data-a=fix]');
    verifyPack(p).then((c) => {
      st.textContent = c.ok ? '✓ pronta offline' : `incompleta${c.missing ? ` (mancano ${c.missing} pezzi di terreno)` : ''}${c.peaksOk ? '' : ' · cime mancanti'}`;
      st.className = c.ok ? 'st ok-tag' : 'st bad-tag';
      fix.hidden = c.ok;
      if (p.ok !== c.ok) { markPack(p.id, { ok: c.ok, missing: c.missing }); renderOffline(); }
    }).catch(() => { st.textContent = 'stato non verificabile'; });
    fix.onclick = (e) => runDownload(planFor(p), e.currentTarget);
    li.querySelector('[data-a=go]').onclick = () => map?.setView([p.lat, p.lon], p.type === 'region' ? 8 : 11);
    li.querySelector('[data-a=del]').onclick = async () => {
      if (!confirm(`Eliminare "${p.name}" dal telefono?`)) return;
      await removePack(p.id); await reloadPeaks(); renderPacks(); toast('Pacchetto eliminato');
    };
    ul.appendChild(li);
    if (packLayer && p.type === 'zone') {
      L.circle([p.lat, p.lon], { radius: ZONE_DETAIL, color: '#f1d49b', weight: 1, fillOpacity: 0.05 }).addTo(packLayer);
      L.circle([p.lat, p.lon], { radius: ZONE_PEAKS, color: '#f1d49b', weight: 1, dashArray: '4 6', fill: false }).addTo(packLayer);
    }
  }
}
let downloading = null;
async function runDownload(plan, btn) {
  if (downloading) { downloading.abort(); return; }
  if (!navigator.onLine) { toast('Serve la connessione per scaricare'); return; }
  downloading = new AbortController();
  const label = btn.textContent; btn.textContent = 'Annulla';
  try {
    const { pack, check } = await downloadPack(plan, { signal: downloading.signal, onProgress: ({ p, label: l }) => { progress(p); $('#picked').textContent = l; } });
    await reloadPeaks(); renderPacks(); renderOffline();
    if (check.ok) toast(`✓ "${pack.name}" pronta offline: terreno e ${pack.peaks.toLocaleString('it-IT')} cime nel telefono`, 4200);
    else toast(`"${pack.name}" incompleta: mancano ${check.missing} pezzi${check.peaksOk ? '' : ' e le cime'}. Con la rete premi "Completa".`, 6000);
    state.computedAt = null; maybeRecompute();
  } catch (e) {
    toast(e.name === 'AbortError' ? 'Download annullato' : `Download non riuscito: ${e.message}`, 4000);
  } finally {
    downloading = null; btn.textContent = label; progress(null);
    if (picked) setPicked(picked.lat, picked.lon);
  }
}
$('#btn-zone').onclick = (e) => picked && runDownload(zonePlan(picked.lat, picked.lon, $('#zone-name').value.trim() || 'Zona'), e.currentTarget);
$('#btn-region').onclick = (e) => {
  const plan = regionPlan();
  if (!downloading && !confirm(`Scaricare terreno e cime di Piemonte e Valle d'Aosta? Circa ${estimateMB(plan) + 1} MB.`)) return;
  runDownload(plan, e.currentTarget);
};
$('#btn-observe').onclick = () => {
  if (!picked) return;
  state.manual = { ...picked }; renderWhere(); compute(state.manual); setView('pano');
};

// ---------------- ricerca di un posto (serve la rete) ----------------
$('#search-form').onsubmit = async (e) => {
  e.preventDefault();
  const q = $('#search-q').value.trim(), ul = $('#search-results');
  if (!q) return;
  $('#search-q').blur();
  if (!navigator.onLine) { toast('Per cercare un posto serve la rete: tocca la mappa'); return; }
  ul.hidden = false; ul.innerHTML = '<li class="empty">Cerco…</li>';
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=it&countrycodes=it,fr,ch&q=${encodeURIComponent(q)}`);
    if (!r.ok) throw new Error(r.status);
    const list = await r.json();
    ul.innerHTML = list.length ? '' : '<li class="empty">Nessun risultato: prova un altro nome o tocca la mappa</li>';
    for (const it of list) {
      const li = document.createElement('li'), b = document.createElement('button');
      const name = it.name || it.display_name.split(',')[0];
      b.innerHTML = `${esc(name)}<small>${esc(it.display_name)}</small>`;
      b.onclick = async () => {
        ul.hidden = true;
        await openZoneAt(+it.lat, +it.lon);
        if (!$('#zone-name').value.trim()) $('#zone-name').value = name.slice(0, 40);
        toast('Ora tocca il punto preciso dove sarai, se serve');
      };
      li.appendChild(b); ul.appendChild(li);
    }
  } catch { ul.innerHTML = '<li class="empty">Ricerca non riuscita: tocca la mappa nel punto giusto</li>'; }
};

// ---------------- installazione sull'iPhone ----------------
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
const needsInstall = isIOS && !installed;
$('#install-note').hidden = !needsInstall;
const showInstall = () => { $('#install-card').hidden = false; };
$('#install-ok').onclick = $('#install-close').onclick = () => { $('#install-card').hidden = true; localStorage.setItem('creste-install-seen', '1'); };
$('#btn-install-help').onclick = showInstall;
function maybeShowInstall() {
  if (needsInstall && !localStorage.getItem('creste-install-seen')) setTimeout(showInstall, 1500);
}
addEventListener('online', renderOffline);
addEventListener('offline', renderOffline);

// ---------------- bootstrap ----------------
(async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try { await Promise.all([document.fonts.load('600 16px "Barlow Condensed"'), document.fonts.load('400 11px "IBM Plex Mono"')]); } catch {}
  await reloadPeaks();
  renderWhere();
  setView('ar');
  if (localStorage.getItem('creste-started')) {
    // riapertura: fotocamera subito, il panorama resta un'opzione
    $('#intro').hidden = true; startGPS(); maybeShowInstall(); startAR();
  }
  addEventListener('online', () => { state.computedAt = null; maybeRecompute(); });
})();
