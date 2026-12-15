// Scheda Zone: il cerchio è fisso sullo schermo, la mappa ci scorre sotto. Spostando e
// zoomando la mappa si sceglie dove e quanto grande è l'area da scaricare.
import { $, esc, num, toast, progress } from './ui.js';
import { haversine, destination, fmtKm, DEG } from './geo.js';
import { listPacks, zonePlan, planFor, estimateMB, downloadPack, removePack, verifyPack, markPack, zoneContaining, packRadius, MAX_RADIUS } from './packs.js';
import { prefetchInfo } from './info.js';
import { prefetch3D } from './relief.js';

const SKY_MB = 10; // terreno fine per il profilo delle creste visto dalla zona
const MODELS = 3, MODEL_MB = 7; // modelli 3D salvati con la zona: le vette più alte

const START = 12000; // raggio proposto all'apertura
const mpp0 = (lat) => (40075016.7 * Math.cos(lat * DEG)) / 256; // metri per pixel a zoom 0

export class Zone {
  // ctx: { observer(), gps(), all() -> Promise<cime>, onPacks(), onObserve(punto) }
  constructor(ctx) {
    this.ctx = ctx; this.map = null; this.ready = null; this.busy = null; this.place = null;
    $('#btn-zone').onclick = () => (this.busy ? this.busy.abort() : this.download(this.plan()));
    $('#btn-observe').onclick = () => { const c = this.map?.getCenter(); if (c) ctx.onObserve({ lat: c.lat, lon: c.lng }); };
    $('#btn-packs').onclick = () => { this.renderPacks(); $('#packs-sheet').hidden = false; };
    $('#search-form').onsubmit = (e) => { e.preventDefault(); this.search(); };
    $('#search-q').addEventListener('input', () => { $('#search-results').hidden = true; });
    addEventListener('resize', () => { if (this.map && $('#view-map').classList.contains('on')) this.resize(); });
  }

  open() {
    this.countLabel();
    if (this.ready) { this.resize(); return this.ready; }
    return (this.ready = this.create());
  }
  async create() {
    const L = (this.L = await import('../vendor/leaflet/leaflet-src.esm.js'));
    const o = this.ctx.observer() || { lat: 45.07, lon: 7.0 };
    this.lens();
    this.map = L.map('map', { zoomControl: false, zoomSnap: 0, zoomDelta: 0.5, wheelPxPerZoomLevel: 120, minZoom: 6, maxZoom: 16 });
    this.map.attributionControl.setPrefix(false);
    L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, subdomains: 'abc', attribution: '© OpenStreetMap, SRTM, © OpenTopoMap (CC-BY-SA)' }).addTo(this.map);
    this.packLayer = L.layerGroup().addTo(this.map);
    this.goTo(o.lat, o.lon, START);
    this.map.on('move', () => this.panel(false)); this.map.on('moveend', () => this.panel(true));
    this.me(); this.drawPacks(); this.panel(true);
    this.ctx.all().then((p) => { this.peaks = p; this.panel(true); });
  }
  // se cambia lo spazio sullo schermo, l'area scelta resta la stessa
  resize() { const c = this.current(); this.lens(); this.map.invalidateSize({ animate: false, pan: false }); this.goTo(c.lat, c.lon, c.radius); }

  lens() {
    // il cerchio sta nello spazio libero fra ricerca e pannello (misurato con il pulsante)
    const w = $('#map-wrap'), q = $('#search-q'), btn = $('#btn-zone'), was = btn.hidden, H = w.clientHeight;
    btn.hidden = false;
    const top = $('#search-form').offsetTop + q.offsetHeight + 14, bottom = $('#zone').offsetTop - 20, cy = (top + bottom) / 2;
    btn.hidden = was;
    this.px = Math.max(120, Math.min(w.clientWidth - 32, bottom - top));
    Object.assign($('#lens').style, { width: `${this.px}px`, height: `${this.px}px`, top: `${cy}px` });
    // la mappa sporge in alto quanto basta perché il suo centro cada al centro del cerchio
    $('#map').style.top = `${Math.min(0, 2 * cy - H)}px`;
    w.style.setProperty('--zone-h', `${H - bottom - 16}px`);
  }
  current() {
    const c = this.map.getCenter();
    return { lat: c.lat, lon: c.lng, radius: (mpp0(c.lat) / 2 ** this.map.getZoom()) * (this.px / 2) };
  }
  goTo(lat, lon, radius) {
    const z = Math.log2((mpp0(lat) * this.px) / 2 / radius);
    this.map.setView([lat, lon], Math.min(16, Math.max(6, z)), { animate: false });
  }
  async show(lat, lon, radius = START) { await this.open(); this.goTo(lat, lon, radius); }

  inside({ lat, lon, radius }) { return (this.peaks || []).filter((p) => Math.abs(p.lat - lat) < 1 && haversine(lat, lon, p.lat, p.lon) <= radius); }
  plan() {
    const c = this.current(), tops = this.inside(c).sort((a, b) => (b.ele || 0) - (a.ele || 0));
    const near = this.place && haversine(c.lat, c.lon, this.place.lat, this.place.lon) < Math.max(3000, c.radius / 2);
    const name = near ? this.place.name : tops[0] ? `Zona ${tops[0].name}` : 'Zona';
    return { ...zonePlan(c.lat, c.lon, Math.round(c.radius), name.slice(0, 40)), best: tops.slice(0, 15) };
  }

  panel(full) {
    if (this.busy) return;
    const c = this.current(), done = zoneContaining(c.lat, c.lon, c.radius), big = c.radius > MAX_RADIUS;
    const btn = $('#btn-zone'), main = $('#zone-main'), sub = $('#zone-sub');
    $('#lens').classList.toggle('done', !!done);
    btn.textContent = 'Scarica vette'; btn.hidden = !!done || big;
    if (done) {
      main.textContent = done.ok === false ? `${done.name} è incompleta` : 'Già scaricata';
      sub.textContent = done.ok === false ? 'Apri “Zone scaricate” per completarla.' : `${done.name}, pronta senza rete`;
      return;
    }
    main.textContent = `${fmtKm(c.radius)} attorno a questo punto`;
    if (big) sub.textContent = 'Area troppo grande: avvicina la mappa per scaricarla.';
    else if (full) sub.textContent = `${this.peaks ? `${num(this.inside(c).length)} vette, c` : 'C'}irca ${estimateMB(zonePlan(c.lat, c.lon, c.radius)) + SKY_MB + MODEL_MB * Math.min(MODELS, this.peaks ? this.inside(c).length : 0)} MB`;
  }

  me() {
    const g = this.ctx.gps(); if (!this.map || !g) return;
    const icon = this.L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18] });
    if (!this.meMarker) this.meMarker = this.L.marker([g.lat, g.lon], { icon, interactive: false }).addTo(this.map);
    else this.meMarker.setLatLng([g.lat, g.lon]);
  }
  drawPacks() {
    if (!this.map) return;
    this.packLayer.clearLayers();
    for (const p of listPacks()) if (p.type === 'zone') this.L.circle([p.lat, p.lon], { radius: packRadius(p), color: '#f4efe6', weight: 3, fillColor: '#f4efe6', fillOpacity: 0.18, interactive: false }).addTo(this.packLayer);
  }
  countLabel() { const n = listPacks().length; $('#btn-packs').textContent = `Zone scaricate (${n})`; $('#btn-packs').hidden = !n; }

  async download(plan) {
    if (this.busy) return;
    if (!navigator.onLine) { toast('Serve la rete per scaricare le vette'); return; }
    this.busy = new AbortController();
    $('#packs-sheet').hidden = true;
    const btn = $('#btn-zone'); btn.hidden = false; btn.textContent = 'Annulla';
    $('#zone-main').textContent = `Scarico ${plan.name}`;
    const area = plan.radius ? this.L.circle([plan.lat, plan.lon], { radius: plan.radius, color: '#d62a1e', weight: 3, dashArray: '6 6', fill: false, interactive: false }).addTo(this.map) : null;
    try {
      const { pack, check } = await downloadPack(plan, { signal: this.busy.signal, onProgress: ({ p, label }) => { progress(p); $('#zone-sub').textContent = label; } });
      if (check.ok) { toast(`${pack.name} è pronta: funziona senza rete`, 4000); if (plan.radius) this.ctx.warm([[0, 0], [0, 0.6], [120, 0.6], [240, 0.6]].map(([a, k]) => { const [lat, lon] = destination(plan.lat, plan.lon, a, plan.radius * k); return { lat, lon }; })); if (plan.best) { prefetchInfo(plan.best); const top = plan.best.slice(0, MODELS); prefetch3D(top).then((ok) => ok && toast(`Salvati anche i modelli 3D: ${top.map((p) => p.name).join(', ')}`, 4000)); } }
      else toast(`Mancano ${check.missing} pezzi di terreno. Apri “Zone scaricate” e premi Completa.`, 6000);
    } catch (e) {
      toast(e.name === 'AbortError' ? 'Download annullato' : `Download non riuscito: ${e.message}`, 4500);
    } finally {
      this.busy = null; progress(null); area?.remove();
      this.drawPacks(); this.countLabel(); this.panel(true);
    }
    await this.ctx.onPacks();
  }

  renderPacks() {
    const ul = $('#packs'); ul.innerHTML = '';
    for (const p of listPacks()) {
      const li = document.createElement('li');
      li.innerHTML = `<b>${esc(p.name)}</b><p>Controllo…</p><div><button class="link" data-a="fix" hidden>Completa</button><button class="link" data-a="go">Vedi</button><button class="link" data-a="del">Elimina</button></div>`;
      const info = li.querySelector('p'), fix = li.querySelector('[data-a=fix]');
      verifyPack(p).then((c) => {
        info.textContent = c.ok ? `${p.type === 'zone' ? `Raggio ${fmtKm(packRadius(p))}, ` : ''}${p.mb.toLocaleString('it-IT')} MB, pronta senza rete` : `Incompleta: mancano ${c.missing} pezzi di terreno${c.peaksOk ? '' : ' e le vette'}`;
        info.classList.toggle('bad', !c.ok); fix.hidden = c.ok;
        if (p.ok !== c.ok) { markPack(p.id, { ok: c.ok, missing: c.missing }); this.ctx.onStatus(); }
      }).catch(() => { info.textContent = 'Non riesco a controllarla'; });
      fix.onclick = () => this.download(planFor(p));
      li.querySelector('[data-a=go]').onclick = () => { $('#packs-sheet').hidden = true; this.goTo(p.lat, p.lon, p.type === 'zone' ? packRadius(p) : 90000); };
      li.querySelector('[data-a=del]').onclick = async () => {
        if (!confirm(`Eliminare “${p.name}” dal telefono?`)) return;
        await removePack(p.id);
        this.drawPacks(); this.countLabel(); this.panel(true); this.renderPacks();
        if (!listPacks().length) $('#packs-sheet').hidden = true;
        await this.ctx.onPacks();
      };
      ul.append(li);
    }
  }

  async search() {
    const q = $('#search-q').value.trim(), ul = $('#search-results');
    if (!q) return;
    $('#search-q').blur();
    if (!navigator.onLine) { toast('Per cercare un posto serve la rete'); return; }
    ul.hidden = false; ul.innerHTML = '<li class="none">Cerco…</li>';
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=it&countrycodes=it,fr,ch&q=${encodeURIComponent(q)}`);
      if (!r.ok) throw new Error(r.status);
      const list = await r.json();
      ul.innerHTML = list.length ? '' : '<li class="none">Nessun posto con questo nome</li>';
      for (const it of list) {
        const li = document.createElement('li'), b = document.createElement('button'), name = it.name || it.display_name.split(',')[0];
        b.type = 'button'; b.innerHTML = `${esc(name)}<small>${esc(it.display_name)}</small>`;
        b.onclick = () => { ul.hidden = true; this.place = { name, lat: +it.lat, lon: +it.lon }; this.goTo(+it.lat, +it.lon, START); };
        li.append(b); ul.append(li);
      }
    } catch { ul.innerHTML = '<li class="none">Ricerca non riuscita. Sposta la mappa a mano.</li>'; }
  }
}
