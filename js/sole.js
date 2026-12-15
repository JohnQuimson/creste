// Scheda del sole: orari veri da dove sei, giorno a scelta e cursore per spostarlo nel cielo.
import { $, esc, cardinal } from './ui.js';
import { angDiff } from './geo.js';
import { importance } from './render.js';
import { sunDay, sunAt, sunOver, dayStart, addDays } from './sun.js';

const MIN = 60000;
export const clock = (ms) => new Date(ms).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
const span = (ms) => { const m = Math.round(ms / MIN), h = Math.floor(m / 60); return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`; };
const deg = (v) => `${v.toLocaleString('it-IT', { maximumFractionDigits: 1 })}°`;
const iso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export class Sole {
  // ctx: { observer(), horizon(), peaks(), settings, onChange(modello|null), onStatus() }
  constructor(ctx) {
    this.ctx = ctx; this.day = null; this.time = null; // null = oggi, adesso
    $('#btn-sun').onclick = () => this.open();
    $('#sun-prev').onclick = () => this.setDay(addDays(this.model.day, -1));
    $('#sun-next').onclick = () => this.setDay(addDays(this.model.day, 1));
    $('#sun-date').onchange = (e) => { const [y, m, d] = e.target.value.split('-').map(Number); if (y) this.setDay(new Date(y, m - 1, d).getTime()); };
    $('#sun-now').onclick = () => this.now();
    $('#sun-time').oninput = (e) => { this.time = this.model.day + e.target.value * MIN; this.moved = true; this.emit(); this.headline(); };
    $('#sun-show').onchange = (e) => { ctx.settings.sun = e.target.checked; ctx.settings.save(); this.emit(); };
    // il sole si sposta: ogni mezzo minuto si aggiorna
    setInterval(() => { if (!document.hidden) this.refresh(false); }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.refresh(false); });
  }

  setDay(day) {
    const today = dayStart(Date.now()), off = this.moved ? this.time - this.model.day : Date.now() - today;
    this.day = day;
    this.time = day === today && !this.moved ? null : day + off; // altro giorno, stessa ora
    this.refresh();
  }

  // force: ricalcola la giornata (posizione, montagne o giorno cambiati)
  refresh(force = true) {
    const o = this.ctx.observer(), now = Date.now();
    if (!o) return;
    let day = this.day ?? dayStart(now);
    if (force || !this.model || (this.day == null && now > (this.next ?? Infinity)) || (this.day == null && day > this.model.day)) {
      let m = sunDay(day, o.lat, o.lon, this.ctx.horizon());
      // a sole calato da un po' interessa la giornata di domani
      if (this.day == null && m.dusk && now > m.dusk.t) m = sunDay(addDays(day, 1), o.lat, o.lon, this.ctx.horizon());
      this.model = m; this.next = m.dusk ? m.dusk.t : Infinity; this.at = o;
    }
    this.emit();
    if (!$('#sun-sheet').hidden) this.render();
  }

  emit() {
    const m = this.model, b = $('#btn-sun'), now = Date.now(); if (!m) return;
    const t = this.time ?? now;
    this.ctx.onChange(this.ctx.settings.sun ? { ...m, now: { t, ...sunAt(t, this.at.lat, this.at.lon) }, live: this.time == null } : null);
    // il pulsante dice il prossimo orario utile: quando spunta o quando sparisce
    const up = m.appear && t < m.appear.t, e = up ? m.appear : m.vanish;
    b.hidden = false; b.dataset.up = up ? 1 : 0;
    $('#btn-sun-t').textContent = e ? clock(e.t) : 'Sole';
    b.setAttribute('aria-label', e ? `Sole, ${up ? 'spunta' : 'sparisce'} alle ${clock(e.t)}` : 'Sole');
  }

  open() { this.refresh(); if (!this.model) return; $('#sun-sheet').hidden = false; $('#sun-sheet').scrollTop = 0; this.render(); }

  // altro giorno scelto: resta nel cielo anche a foglio chiuso, ma lo si dice nella riga di stato
  get otherDay() { return this.day == null || this.day === dayStart(Date.now()) ? null : new Date(this.day).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' }); }
  now() { this.day = this.time = null; this.moved = false; this.refresh(); }
  closed() { if (!this.otherDay && (this.day ?? this.time) != null) this.now(); this.ctx.onStatus(); }

  // la cima più nota vicino a quella direzione
  near(az) {
    return this.ctx.peaks().filter((p) => Math.abs(angDiff(p.az, az)) < 2.5).sort((a, b) => importance(b) - importance(a))[0];
  }

  headline() {
    const m = this.model, t = this.time ?? Date.now(), s = sunAt(t, this.at.lat, this.at.lon);
    const cur = m.path.find((x) => x.t > t - MIN && x.t <= t), e = m.vanish;
    let big, sub = '';
    if (!e) big = 'Qui il sole non spunta dalle montagne';
    else {
      const p = this.near(e.az), live = this.time == null;
      big = `${live && m.day > t ? 'Domani sparisce' : live && t > e.t ? 'È sparito' : 'Sparisce'} alle ${clock(e.t)}`;
      sub = `Verso ${cardinal(e.az)}${p ? `, vicino a ${p.name}` : ''}.`;
      if (live && cur?.lit) sub += ` Mancano ${span(e.t - t)}.`;
      else if (live && m.appear.t > t) sub += ` Spunta alle ${clock(m.appear.t)}.`;
    }
    $('#sun-big').textContent = big; $('#sun-sub').textContent = sub;
    $('#sun-at').textContent = this.time == null ? `Adesso, ${clock(t)}` : clock(t);
    $('#sun-pos').textContent = s.el < -0.27 ? 'Sotto l’orizzonte' : `${deg(s.el)} di altezza, verso ${cardinal(s.az)}${cur && !cur.lit ? ', dietro le montagne' : ''}`;
    $('#sun-now').hidden = this.time == null && !this.otherDay;
  }

  render() {
    const m = this.model, rows = [], add = (k, e, extra = '') => e && rows.push(`<div><dt>${k}</dt><dd><span class="num">${e}</span>${extra ? `<small>${esc(extra)}</small>` : ''}</dd></div>`);
    $('#sun-date').value = iso(m.day); $('#sun-show').checked = this.ctx.settings.sun;
    const sl = $('#sun-time'), from = m.dawn ? Math.floor((m.dawn.t - m.day) / MIN) : 0, to = m.dusk ? Math.ceil((m.dusk.t - m.day) / MIN) : 1439;
    sl.min = from; sl.max = to; sl.value = Math.round(((this.time ?? Date.now()) - m.day) / MIN);
    this.headline();

    if (m.appear) { const p = this.near(m.appear.az); add('Spunta dalle montagne', clock(m.appear.t), p ? `vicino a ${p.name}` : `verso ${cardinal(m.appear.az)}`); }
    for (let i = 1; i < m.lit.length; i++) add('Si nasconde', `${clock(m.lit[i - 1][1].t)}–${clock(m.lit[i][0].t)}`, this.near(m.lit[i - 1][1].az) ? `dietro ${this.near(m.lit[i - 1][1].az).name}` : '');
    add('Punto più alto', clock(m.noon.t), `${deg(m.noon.el)} sopra l’orizzonte`);
    if (m.golden && m.vanish && m.golden.t < m.vanish.t) add('Luce calda', `dalle ${clock(m.golden.t)}`, 'la migliore per le foto');
    if (m.vanish) add('Sparisce dietro le montagne', clock(m.vanish.t), `verso ${cardinal(m.vanish.az)}`);
    if (m.set) add('Tramonto senza montagne', clock(m.set.t));
    if (m.dusk) add('Serve la frontale', `dalle ${clock(m.dusk.t)}`, 'fine del crepuscolo');
    if (m.litMs) add('Sole diretto in tutto', span(m.litMs));
    const y = sunDay(addDays(m.day, -1), this.at.lat, this.at.lon, null), d = Math.round((m.lengthMs - y.lengthMs) / MIN);
    add('Durata del giorno', span(m.lengthMs), d === 0 ? 'come il giorno prima' : `${Math.abs(d)} min ${d > 0 ? 'in più' : 'in meno'} del giorno prima`);
    $('#sun-facts').innerHTML = rows.join('');

    const over = this.ctx.peaks().map((p) => ({ p, o: sunOver(m, p) })).filter((x) => x.o && x.o.above > 0)
      .sort((a, b) => importance(b.p) - importance(a.p))
      .filter((x, i, all) => !all.slice(0, i).some((y) => Math.abs(angDiff(x.p.az, y.p.az)) < 2)).slice(0, 6).sort((a, b) => a.o.t - b.o.t);
    $('#sun-over-h').hidden = !over.length;
    $('#sun-over').innerHTML = over.map(({ p, o }) => `<div><dt>${esc(p.name)}</dt><dd><span class="num">${clock(o.t)}</span><small>${deg(o.above)} più in alto</small></dd></div>`).join('');
  }

  // per la scheda di una vetta visibile
  over(p) { const o = this.model && p && sunOver(this.model, p); return o && o.above > 0 ? `alle ${clock(o.t)}` : null; }
}
