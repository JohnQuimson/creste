// Scheda di una vetta: plastico 3D, foto, descrizione, dati e curiosità.
import { $, esc, cardinal, num, metres } from './ui.js';
import { haversine, fmtKm } from './geo.js';
import { Relief, loadGrid, loadPhoto, trim } from './relief.js';
import { fetchInfo, photoURL } from './info.js';

export class Scheda {
  // ctx: { place(p), all(), load(), visible(), ready(), ground(), onFind(p), onMap(p), onOpen(), onClose() }
  constructor(ctx) {
    this.ctx = ctx; this.urls = [];
    $('#peak-close').onclick = () => (this.full ? this.setFull(false) : this.close());
    $('#relief-open').onclick = () => this.setFull(true);
    $('#peak-find').onclick = () => { const p = this.p; this.close(); ctx.onFind(p); };
    $('#peak-map').onclick = () => { const p = this.p; this.close(); ctx.onMap(p); };
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#peak').hidden) $('#peak-close').click(); });
  }

  // nella pagina il plastico gira da solo e la pagina scorre; a schermo intero lo muovi tu
  setFull(on) {
    if (on && !this.relief?.n) return;
    this.full = on;
    $('#peak').classList.toggle('full', on); $('#relief').classList.toggle('full', on);
    $('#peak-close').setAttribute('aria-label', on ? 'Torna alla scheda' : 'Chiudi la scheda');
    this.relief?.setFree(on);
  }

  reset() {
    this.setFull(false);
    this.abort?.abort(); this.relief?.clear();
    this.urls.forEach((u) => URL.revokeObjectURL(u)); this.urls = [];
  }
  close() { this.reset(); this.p = null; $('#peak').hidden = true; this.ctx.onClose(); }

  open(raw) {
    this.reset();
    const { signal } = (this.abort = new AbortController());
    const p = (this.p = this.ctx.place(raw)), seen = this.ctx.visible().has(p.id);
    $('#peak').hidden = false; $('#peak').scrollTop = 0; this.ctx.onOpen();
    $('#peak-name').textContent = p.name;
    $('#peak-ele').textContent = metres(p) || 'Quota non nota';
    $('#peak-from').textContent = p.dist == null ? '' : `A ${fmtKm(p.dist)} da te, verso ${cardinal(p.az)}.${!this.ctx.ready() ? '' : seen ? ' Da dove sei si vede.' : ' Da dove sei è coperta da altre montagne.'}`;
    $('#peak-curious').innerHTML = ''; $('#peak-credit').innerHTML = '';
    $('#peak-photos').innerHTML = ''; $('#peak-photos').hidden = true;
    $('#relief-credit').textContent = '';
    this.info = null; this.facts(p);
    this.ctx.load().then(() => { if (!signal.aborted) this.facts(p); });
    this.showRelief(p, signal);
    this.showInfo(p, signal);
  }

  facts(p) {
    const info = this.info, rows = [], add = (k, v, n = true) => v && rows.push(`<div><dt>${k}</dt><dd class="${n ? 'num' : ''}">${esc(v)}</dd></div>`);
    const g = this.ctx.ground();
    if (g != null && p.ele > 0) add(p.ele >= g ? 'Più in alto di te' : 'Più in basso di te', `${num(Math.abs(p.ele - g))} m`);
    if (info?.prominence) add('Prominenza', `${num(info.prominence)} m`);
    if (info?.isolation) add('Isolamento', fmtKm(info.isolation));
    if (info?.range) add('Gruppo montuoso', info.range, false);
    const h = this.higher(p);
    if (h) add('Prima cima più alta', `${h.p.name}, a ${fmtKm(h.d)}`, false);
    add('Il sole ci passa sopra', this.ctx.sunOver(p));
    add('Coordinate', `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`);
    $('#peak-facts').innerHTML = rows.join('');
  }
  // dalla lista OpenStreetMap: la prima cima che la supera
  higher(p) {
    if (!(p.ele > 0)) return null;
    let best = null;
    for (const q of this.ctx.all()) {
      if (!(q.ele > p.ele + 5) || q.id === p.id) continue;
      const d = haversine(p.lat, p.lon, q.lat, q.lon);
      if (d > 150 && (!best || d < best.d)) best = { p: q, d };
    }
    return best;
  }

  async showRelief(p, signal) {
    const msg = $('#relief-msg'), top = $('#relief-top'), north = $('#relief-n');
    top.hidden = north.hidden = $('#relief-open').hidden = true;
    msg.textContent = 'Costruisco il modello 3D…';
    try {
      this.relief ||= new Relief($('#relief-canvas'), ({ summit, north: n, front }) => {
        north.style.opacity = front ? 1 : 0; // dietro la montagna non si vede
        top.style.transform = `translate(${summit[0]}px, ${summit[1]}px)`; north.style.transform = `translate(${n[0]}px, ${n[1]}px)`;
      });
      this.relief.onTap = () => this.setFull(true);
      this.relief.onLost = () => this.p && this.showRelief(this.p, this.abort.signal);
      if (!this.relief.gl) throw new Error('WebGL2 assente');
      const grid = await loadGrid(p.lat, p.lon, signal);
      if (signal.aborted) return;
      if (!grid) { msg.textContent = 'Il modello 3D di questa vetta non è nel telefono. Serve la rete la prima volta.'; return; }
      msg.textContent = '';
      this.relief.show(grid, p.az != null ? (p.az + 180) % 360 : 180); // dal versante che vedi tu
      top.hidden = north.hidden = $('#relief-open').hidden = false;
      $('#relief-credit').textContent = grid.g.fine ? 'Terreno: © Mapterhorn, Regione Piemonte, Regione Valle d’Aosta (CC BY 4.0) e altri.' : 'Terreno semplificato: Terrain Tiles (Mapzen, AWS).';
      const photo = await loadPhoto(grid, signal); // la foto arriva dopo e compare sfumando
      if (signal.aborted) return;
      if (photo) { this.relief.setPhoto(photo); $('#relief-credit').textContent += ` Immagini: ${photo.credit}.`; }
      trim();
    } catch (e) { if (!signal.aborted) { console.warn(e); msg.textContent = 'Questo dispositivo non riesce a mostrare il modello 3D.'; } }
  }

  async showInfo(p, signal) {
    const intro = $('#peak-intro');
    intro.textContent = 'Cerco notizie su questa vetta…';
    let info;
    try { info = await fetchInfo(p, signal); }
    catch (e) {
      if (signal.aborted) return;
      console.warn(e);
      intro.textContent = navigator.onLine ? 'Non sono riuscito a scaricare le notizie. Riapri la scheda per riprovare.' : 'Notizie e foto si scaricano la prima volta con la rete.';
      return;
    }
    if (signal.aborted) return;
    if (!info.found) { intro.textContent = 'Non ho trovato una voce di Wikipedia in italiano per questa vetta.'; return; }
    intro.textContent = info.intro;
    this.info = info; this.facts(p);
    $('#peak-curious').innerHTML = info.facts.map((f) => `<h2>${esc(f.title)}</h2><p>${esc(f.text)}</p>`).join('');
    $('#peak-credit').innerHTML = `Testi da <a href="${esc(info.url)}" target="_blank" rel="noopener">Wikipedia, “${esc(info.title)}”</a>, CC BY-SA. Dati da Wikidata e OpenStreetMap. Tocca una foto per autore e licenza.`;
    const box = $('#peak-photos');
    for (const ph of info.photos) {
      const a = document.createElement('a');
      a.href = ph.link; a.target = '_blank'; a.rel = 'noopener';
      const img = new Image(); img.alt = ph.caption || `${p.name}, foto`;
      const cap = document.createElement('span'); cap.textContent = ph.caption;
      a.append(img, cap); box.append(a); box.hidden = false;
      photoURL(ph.src, signal).then((u) => { if (signal.aborted) URL.revokeObjectURL(u); else { this.urls.push(u); img.src = u; } })
        .catch(() => { a.remove(); box.hidden = !box.children.length; });
    }
  }
}
