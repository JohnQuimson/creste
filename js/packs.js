// Pacchetti offline: terreno + cime per una regione o per una zona (es. un bivacco).
import { tilesForBBox, tilesInCircle, bboxAround, haversine } from './geo.js';
import { DEM_CACHE, LEVELS, demUrl, tilesForObserver } from './dem.js';
import { fetchPeaksBBox, savePeaks, deletePeaks, REGION_BBOX, DATA_CACHE } from './peaks.js';

export const MAX_RADIUS = 40000;   // raggio massimo di una zona: oltre, il download è troppo grande
const OLD_RADIUS = 12000;          // zone scaricate prima che il raggio fosse regolabile
const SEE = 60000;                 // cime con nome oltre il bordo della zona
export const packRadius = (p) => p.radius || OLD_RADIUS;

const LS = 'creste-packs';
export const listPacks = () => { try { return JSON.parse(localStorage.getItem(LS)) || []; } catch { return []; } };
const savePacks = (p) => localStorage.setItem(LS, JSON.stringify(p));
export const markPack = (id, fields) => savePacks(listPacks().map((p) => (p.id === id ? { ...p, ...fields } : p)));

export function regionPlan() {
  const tiles = [
    ...tilesForBBox(8, 43.0, 4.5, 47.6, 12.5),   // Alpi occidentali e centrali, a grana grossa
    ...tilesForBBox(9, 43.6, 5.8, 47.0, 10.2),   // Piemonte e VdA con margine
  ];
  return { id: 'piemonte-vda', type: 'region', name: "Piemonte + Valle d'Aosta",
    lat: 45.2, lon: 7.7, tiles, peaksBBox: REGION_BBOX };
}

// Zona circolare: da qualunque punto del cerchio il panorama si calcola senza rete, quindi
// ogni livello di terreno arriva oltre il bordo quanto serve a chi sta sul bordo.
export function zonePlan(lat, lon, radius, name, id) {
  const tiles = radius ? LEVELS.flatMap((L) => tilesInCircle(L.z, lat, lon, radius + L.r)) : tilesForObserver(lat, lon);
  return { id: id || 'zona-' + Date.now().toString(36), type: 'zone', name: name || 'Zona',
    lat, lon, radius, tiles, peaksBBox: bboxAround(lat, lon, (radius || 0) + SEE) };
}

// Zona già scaricata che contiene tutto il cerchio (con un po' di tolleranza)
export function zoneContaining(lat, lon, radius, packs = listPacks()) {
  return packs.find((p) => p.type === 'zone' && haversine(lat, lon, p.lat, p.lon) + radius <= packRadius(p) * 1.06) || null;
}

// Piano di un pacchetto già installato, per completarlo se è rimasto a metà
export const planFor = (pack) => (pack.type === 'region' ? regionPlan() : zonePlan(pack.lat, pack.lon, pack.radius, pack.name, pack.id));

// Quanto è coperto un punto dai pacchetti offline:
// 3 = dentro il dettaglio di una zona, 2 = vicino a una zona, 1 = solo la regione a grana grossa
export function coverageAt(lat, lon, packs = listPacks()) {
  let best = null;
  for (const p of packs) {
    let level = 0, d = 0;
    if (p.type === 'zone') {
      d = haversine(lat, lon, p.lat, p.lon);
      level = d < packRadius(p) ? 3 : d < packRadius(p) + 28000 ? 2 : 0;
    } else if (p.type === 'region') {
      const [s, w, n, e] = REGION_BBOX;
      level = lat > s + 0.3 && lat < n - 0.3 && lon > w + 0.3 && lon < e - 0.3 ? 1 : 0;
    }
    if (level && (!best || level > best.level || (level === best.level && d < best.d))) best = { pack: p, level, d };
  }
  return best;
}

// Controlla che terreno e cime del pacchetto siano davvero nel telefono
export async function verifyPack(pack) {
  const cache = await caches.open(DEM_CACHE);
  const absent = new Set(pack.absent || []);
  const want = pack.urls.filter((u) => !absent.has(u));
  let have = 0;
  for (const u of want) if (await cache.match(u)) have++;
  const peaksOk = !!(await (await caches.open(DATA_CACHE)).match(new Request(`/__creste/peaks/${pack.id}.json`)));
  return { ok: have === want.length && peaksOk && pack.peaks > 0, missing: want.length - have, total: want.length, peaksOk };
}

// ~125 KB medi per tile di montagna (misurato su una zona a Bardonecchia: 102 tile, 13 MB)
// Conta solo i pezzi che non sono già nel telefono grazie ad altre zone.
export function estimateMB(plan, packs = listPacks()) {
  const have = new Set(packs.flatMap((p) => p.urls));
  return Math.max(1, Math.round(plan.tiles.filter(([z, x, y]) => !have.has(demUrl(z, x, y))).length * 0.125));
}

export async function downloadPack(plan, { onProgress, signal } = {}) {
  const cache = await caches.open(DEM_CACHE);
  const urls = plan.tiles.map(([z, x, y]) => demUrl(z, x, y));
  const total = urls.length + 1;
  let done = 0, bytes = 0, failed = 0;
  const absent = []; // tile che non esistono (mare, fuori copertura): normale, non è un errore
  const report = (label) => onProgress?.({ p: done / total, label });

  report('Vette…');
  const peaks = await fetchPeaksBBox(plan.peaksBBox, signal, (p, label) => onProgress?.({ p: (p * 0.5) / total, label }));
  await savePeaks(plan.id, peaks);
  done++;

  const queue = urls.slice();
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) {
      if (signal?.aborted) throw new DOMException('Annullato', 'AbortError');
      const url = queue.shift();
      if (!(await cache.match(url))) {
        try {
          const r = await fetch(url, { mode: 'cors', signal });
          if (r.ok) { const b = await r.clone().blob(); bytes += b.size; await cache.put(url, r); }
          else if (r.status === 403 || r.status === 404) absent.push(url);
          else failed++;
        } catch (e) { if (signal?.aborted) throw e; failed++; }
      }
      done++;
      report(`Terreno, ${done - 1} pezzi su ${urls.length}`);
    }
  }));

  try { await navigator.storage?.persist?.(); } catch {}
  const old = listPacks().find((p) => p.id === plan.id);
  const pack = { id: plan.id, type: plan.type, name: plan.name, lat: plan.lat, lon: plan.lon, radius: plan.radius,
    urls, absent, peaks: peaks.length, mb: Math.round(((old?.mb || 0) * 1e6 + bytes) / 1e5) / 10, date: new Date().toISOString() };
  // verifica finale: ogni tile e le cime devono essere davvero in memoria
  const check = await verifyPack(pack);
  pack.ok = check.ok; pack.missing = check.missing;
  savePacks([...listPacks().filter((p) => p.id !== plan.id), pack]);
  return { pack, check, failed };
}

export async function removePack(id) {
  const packs = listPacks();
  const pack = packs.find((p) => p.id === id);
  if (!pack) return packs;
  const rest = packs.filter((p) => p.id !== id);
  const keep = new Set(rest.flatMap((p) => p.urls));
  const cache = await caches.open(DEM_CACHE);
  await Promise.all(pack.urls.filter((u) => !keep.has(u)).map((u) => cache.delete(u)));
  await deletePeaks(id);
  savePacks(rest);
  return rest;
}

export async function clearLiveCache() {
  const keep = new Set(listPacks().flatMap((p) => p.urls));
  const cache = await caches.open(DEM_CACHE);
  const keys = await cache.keys();
  let n = 0;
  for (const k of keys) if (!keep.has(k.url)) { await cache.delete(k); n++; }
  return n;
}
