// Elenco delle vette: le più vicine, la ricerca per nome e le righe condivise con il cercatore.
import { $, esc, cardinal, metres } from './ui.js';
import { haversine, bearing, fmtKm, DEG } from './geo.js';
import { regionPeaks, mergeTop } from './peaks.js';
import { norm } from './info.js';

const PAGE = 40;

export class Vette {
  // ctx: { observer(), peaks(), visible() -> Set di id, open(cima) }
  constructor(ctx) {
    this.ctx = ctx; this.shown = PAGE; this.all = [];
    $('#peaks-q').addEventListener('input', () => { this.shown = PAGE; $('#view-peaks').scrollTop = 0; this.render(); });
    $('#peaks-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
    $('#peaks-more').onclick = () => { this.shown += PAGE; this.render(); };
  }

  // tutte le cime note: file della regione + zone scaricate + grandi cime
  async load() {
    const mine = this.ctx.peaks();
    let region = [];
    try { region = await regionPeaks(); } catch { /* prima apertura senza rete */ }
    const byId = new Map(region.map((p) => [p.id, p]));
    for (const p of mine) if (!String(p.id).startsWith('top-')) byId.set(p.id, p);
    this.all = mergeTop([...byId.values()]);
    for (const p of this.all) p.key ??= norm(p.name);
    this.from = region.length ? mine : null; // se la regione manca si riprova alla prossima apertura
  }

  // dati rispetto a chi guarda
  place(p) {
    const o = this.ctx.observer();
    return o ? { ...p, dist: haversine(o.lat, o.lon, p.lat, p.lon), az: bearing(o.lat, o.lon, p.lat, p.lon) } : p;
  }

  search(q, limit = 40) {
    const k = norm(q); if (!k) return [];
    const words = k.split(' '), out = [];
    for (const p of this.all) {
      if (!words.every((w) => p.key.includes(w))) continue;
      const rank = p.key === k ? 0 : p.key.startsWith(k) ? 1 : ` ${p.key}`.includes(` ${k}`) ? 2 : 3;
      out.push({ p, s: (p.top ? -1.5 : 0) + rank - (p.ele || 0) / 9000 });
    }
    return out.sort((a, b) => a.s - b.s).slice(0, limit).map((x) => this.place(x.p));
  }

  nearest(n) {
    const o = this.ctx.observer(); if (!o) return [];
    // ordinamento piano, più veloce: l'elenco ha 14.000 cime
    const c = Math.cos(o.lat * DEG);
    return this.all.map((p) => [p, (p.lat - o.lat) ** 2 + ((p.lon - o.lon) * c) ** 2])
      .sort((a, b) => a[1] - b[1]).slice(0, n).map(([p]) => this.place(p));
  }

  rows(ul, list, onPick, empty) {
    const seen = this.ctx.visible();
    ul.innerHTML = list.length || !empty ? '' : `<li class="none">${esc(empty)}</li>`;
    for (const p of list) {
      const li = document.createElement('li'), b = document.createElement('button');
      b.innerHTML = `<span><b>${esc(p.name)}</b><small class="${seen.has(p.id) ? 'seen' : ''}">${p.dist != null ? `a ${fmtKm(p.dist)}, verso ${cardinal(p.az)}` : ''}</small></span>
        <span class="ele">${metres(p)}</span>${p.az != null ? `<svg class="dir" style="--az:${p.az.toFixed(1)}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 18.5 20 12 16.5 5.5 20z"/></svg>` : ''}`;
      b.onclick = () => onPick(p);
      li.append(b); ul.append(li);
    }
  }

  async render() {
    if (this.from !== this.ctx.peaks()) await this.load();
    const q = $('#peaks-q').value.trim(), o = this.ctx.observer(), note = $('#peaks-note');
    const list = q ? this.search(q, this.shown + 1) : this.nearest(this.shown + 1);
    const anySeen = list.some((p) => this.ctx.visible().has(p.id));
    note.textContent = q ? '' : !o ? 'Attiva la posizione per vedere le vette più vicine. La ricerca per nome funziona comunque.'
      : anySeen ? 'Le più vicine a te. Il segnavia indica quelle che si vedono da dove sei.' : 'Le più vicine a te.';
    note.hidden = !note.textContent;
    this.rows($('#peaks-list'), list.slice(0, this.shown), this.ctx.open, q ? `Nessuna vetta si chiama “${q}”. Prova con una parte del nome.` : o ? 'Nessuna vetta nota qui attorno.' : '');
    $('#peaks-more').hidden = list.length <= this.shown;
  }
}
