// Notizie su una vetta: testo e foto da Wikipedia (italiano), dati da Wikidata. Tutto ciò che
// si apre una volta resta nel telefono, così si rilegge anche senza rete.
import { haversine } from './geo.js';
import { DATA_CACHE } from './peaks.js';

const IMG_CACHE = 'creste-img-v1';
const WIKI = 'https://it.wikipedia.org/w/api.php?format=json&formatversion=2&origin=*&';
const infoKey = (id) => new Request(`/__creste/info/${encodeURIComponent(id)}.json`);

const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Wikipedia rifiuta le raffiche (429) e a volte risponde 200 con un errore nel testo
// ("troppo occupato"): in entrambi i casi si aspetta e si riprova, senza mai prenderlo per buono.
async function getJSON(url, signal) {
  for (let i = 1; ; i++) {
    const r = await fetch(url, { signal }), j = r.ok ? await r.json() : null;
    if (j && !j.error) return j;
    if (i === 4 || (!j && r.status !== 429 && r.status < 500)) throw new Error(j ? j.error.code : `${r.status}`);
    await pause(900 * i); signal?.throwIfAborted();
  }
}

// --- abbinamento cima <-> voce -------------------------------------------------
const GENERIC = new Set('monte mont cima cime punta punte pointe pizzo piz pic testa tete becca bric rocca aiguille dent corno il la le lo gli i l di del della dei delle de du des d'.split(' '));
const NOT_PEAK = /^(rifugio|bivacco|parco|lago|laghi|ghiacciaio|colle|passo|stazione|valle|comune|funivia|diga|santuario|sacra|riserva|tunnel|traforo|forte|via ferrata)\b/i;
export const norm = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const core = (t) => norm(t).split(' ').filter((w) => !GENERIC.has(w)).join(' ');

export function titleScore(name, title) {
  if (NOT_PEAK.test(title)) return 0;
  // i nomi doppi ("Monte Rosa – Punta Dufour", "Cervino / Matterhorn") valgono ciascuno per sé
  const names = [name, ...name.split(/\s[–-]\s|\/|,/)];
  let best = 0;
  for (const n of names) {
    const a = norm(n), b = norm(title), ca = core(n), cb = core(title);
    if (!a || !b) continue;
    if (a === b) best = Math.max(best, 3);
    else if (ca && ca === cb) best = Math.max(best, 2);
    else if (ca.length > 4 && cb.length > 4 && (` ${cb} `.includes(` ${ca} `) || ` ${ca} `.includes(` ${cb} `))) best = Math.max(best, 1);
  }
  return best;
}

const NOT_PHOTO = /\b(map|mappa|carta|cartina|location|relief|stemma|logo|panorama_names)\b|relief_|_map|map_|location/i;
const claim = (c, p) => c?.[p]?.find((x) => x.rank === 'preferred')?.mainsnak?.datavalue?.value ?? c?.[p]?.[0]?.mainsnak?.datavalue?.value;
const metres = (v) => (v ? Math.abs(+v.amount) * (v.unit?.endsWith('Q828224') ? 1000 : v.unit?.endsWith('Q3710') ? 0.3048 : 1) : null);

const PROPS = 'prop=pageprops%7Ccoordinates&ppprop=wikibase_item&colimit=30';
// Prima la voce con lo stesso titolo (veloce), poi quelle attorno alla cima (ricerca spesso occupata)
async function findPage(p, signal) {
  const names = [...new Set([p.name, ...p.name.split(/\s[–-]\s|\/|,/)].map((n) => n.trim()).filter(Boolean))].slice(0, 4);
  const byName = await getJSON(`${WIKI}action=query&redirects=1&titles=${encodeURIComponent(names.join('|'))}&${PROPS}`, signal);
  return (await pick(p, (byName.query?.pages || []).filter((g) => !g.missing && g.coordinates), signal))
    || pick(p, (await getJSON(`${WIKI}action=query&generator=geosearch&ggscoord=${p.lat}%7C${p.lon}&ggsradius=3000&ggslimit=30&${PROPS}`, signal)).query?.pages || [], signal);
}

async function pick(p, pages, signal) {
  const cand = pages
    .map((g) => ({ title: g.title, qid: g.pageprops?.wikibase_item, score: titleScore(p.name, g.title),
      d: g.coordinates?.[0] ? haversine(p.lat, p.lon, g.coordinates[0].lat, g.coordinates[0].lon) : 3000 }))
    .filter((g) => g.score > 0 && g.d <= 3000).sort((a, b) => b.score - a.score || a.d - b.d).slice(0, 4);
  if (!cand.length) return null;
  const ids = cand.map((g) => g.qid).filter(Boolean).join('%7C');
  const ent = ids ? (await getJSON(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${ids}&props=claims&format=json&origin=*`, signal)).entities : {};
  const osm = String(p.id).replace('osm-', '');
  for (const g of cand) g.claims = ent?.[g.qid]?.claims;
  // prova certa: Wikidata riporta proprio questo nodo di OpenStreetMap
  const sure = cand.find((g) => g.claims?.P11693?.some((x) => x.mainsnak?.datavalue?.value === osm));
  if (sure) return sure;
  return cand.find((g) => {
    const e = metres(claim(g.claims, 'P2044'));
    if (e && p.ele > 0) return Math.abs(e - p.ele) < 120; // stesso nome ma quota diversa: è un paese o un'altra cima
    return g.score >= 2 && !!(claim(g.claims, 'P4552') || claim(g.claims, 'P2660'));
  }) || null;
}

// --- testo ---------------------------------------------------------------------
function clip(text, max) {
  if (text.length <= max) return text;
  // taglia a fine frase, senza farsi ingannare da "s.l.m." o "m."
  let end = 0;
  for (const m of text.matchAll(/[a-zà-ù0-9)»"]{3,}\.(?=\s+[A-ZÀ-Ù«"])/g)) { const e = m.index + m[0].length; if (e <= max) end = e; else break; }
  return end > 60 ? text.slice(0, end) : text.slice(0, text.lastIndexOf(' ', max)) + '…';
}
const CURIOUS = [/leggend|curiosit|mitolog/i, /etimolog|toponim|origine del nome|^nome/i, /storia|alpinis|prima (salita|ascensione)/i, /record/i, /visibilit|panorama/i, /letteratur|cinema|cultura/i];

export function parseExtract(text) {
  // via le parentesi con la pronuncia: "(Viso [ˈvizʊ] in piemontese, ...)"
  text = text.replace(/\s*\([^()]*\[[^()]*\)/g, '');
  const parts = text.split(/^(={2,4}) *(.+?) *\1 *$/m); // testo, "==", titolo, testo, "==", ...
  const para = (t) => (t || '').split('\n').map((l) => l.trim()).filter((l) => l.length > 70 && !l.endsWith(':'));
  const intro = para(parts[0]).join(' ') || parts[0].trim();
  const secs = [];
  const join = (t) => para(t).slice(0, 3).join(' ');
  for (let i = 1; i + 2 < parts.length; i += 3) secs.push({ title: parts[i + 1], body: join(parts[i + 2]) });
  const facts = [];
  for (const re of CURIOUS) {
    const s = secs.find((x) => x.body && re.test(x.title) && !facts.some((f) => f.title === x.title));
    if (s && facts.length < 4) facts.push({ title: s.title, text: clip(s.body, 560) });
  }
  return { intro: clip(intro, 620), facts };
}

// --- tutto insieme ---------------------------------------------------------------
export async function cachedInfo(id) {
  const r = await (await caches.open(DATA_CACHE)).match(infoKey(id));
  return r ? r.json() : null;
}

// Ritorna { found, title, url, intro, facts, photos, prominence, isolation, range }
export async function fetchInfo(p, signal) {
  const saved = await cachedInfo(p.id);
  if (saved) return saved;
  const page = await findPage(p, signal);
  let info = { found: false };
  if (page) {
    const t = encodeURIComponent(page.title), rangeId = claim(page.claims, 'P4552')?.id;
    const [ext, media, lab] = await Promise.all([
      getJSON(`${WIKI}action=query&prop=extracts%7Cpageimages&explaintext=1&piprop=thumbnail%7Cname&pithumbsize=960&titles=${t}`, signal),
      getJSON(`https://it.wikipedia.org/api/rest_v1/page/media-list/${encodeURIComponent(page.title.replace(/ /g, '_'))}`, signal).catch(() => null),
      rangeId ? getJSON(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${rangeId}&props=labels&languages=it%7Cen&format=json&origin=*`, signal).catch(() => null) : null,
    ]);
    const pg = ext.query.pages[0], photos = [];
    const commons = (file) => `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/^[^:]+:/, '').replace(/ /g, '_'))}`;
    if (pg.thumbnail && !/\.svg/i.test(pg.pageimage || '')) photos.push({ src: pg.thumbnail.source, file: pg.pageimage, link: commons(pg.pageimage), caption: '' });
    for (const m of media?.items || []) {
      if (photos.length >= 6) break;
      if (m.type !== 'image' || !m.showInGallery || !/\.jpe?g$/i.test(m.title) || NOT_PHOTO.test(m.title) || !m.srcset?.length) continue;
      const file = m.title.replace(/^[^:]+:/, ''), same = photos.find((x) => norm(x.file) === norm(file));
      const caption = (m.caption?.text || '').trim();
      if (same) { same.caption ||= caption; continue; }
      const src = m.srcset[m.srcset.length - 1].src;
      photos.push({ src: src.startsWith('//') ? 'https:' + src : src, file, link: commons(file), caption });
    }
    const l = lab?.entities?.[rangeId]?.labels;
    info = { found: true, title: page.title, url: `https://it.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
      ...parseExtract(pg.extract || ''), photos, prominence: metres(claim(page.claims, 'P2660')), isolation: metres(claim(page.claims, 'P2659')), range: l?.it?.value || l?.en?.value || null };
  }
  await (await caches.open(DATA_CACHE)).put(infoKey(p.id), new Response(JSON.stringify(info)));
  return info;
}

// Foto: dalla memoria se c'è, altrimenti dalla rete (e la tiene)
export async function photoURL(src, signal) {
  const c = await caches.open(IMG_CACHE);
  let r = await c.match(src);
  if (!r) {
    r = await fetch(src, { mode: 'cors', signal });
    if (!r.ok) throw new Error(`foto ${r.status}`);
    await c.put(src, r.clone());
  }
  return URL.createObjectURL(await r.blob());
}

// Prepara le schede delle vette principali di una zona, per leggerle al bivacco senza rete
export async function prefetchInfo(peaks) {
  for (const p of peaks) {
    if (!navigator.onLine) return;
    await pause(1500); // con calma: Wikipedia limita le raffiche
    try { const i = await fetchInfo(p); if (i.photos?.[0]) URL.revokeObjectURL(await photoURL(i.photos[0].src)); } catch { /* facoltativo */ }
  }
}
