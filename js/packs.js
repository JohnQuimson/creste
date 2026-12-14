// Pacchetti offline: terreno + cime per una regione o per una zona (es. un bivacco).
import { tilesForBBox, bboxAround } from './geo.js';
import { DEM_CACHE, demUrl, tilesForObserver } from './dem.js';
import { fetchPeaksBBox, savePeaks, deletePeaks, REGION_BBOX } from './peaks.js';

const LS = 'creste-packs';
export const listPacks = () => { try { return JSON.parse(localStorage.getItem(LS)) || []; } catch { return []; } };
const savePacks = (p) => localStorage.setItem(LS, JSON.stringify(p));

export function regionPlan() {
  const tiles = [
    ...tilesForBBox(8, 43.0, 4.5, 47.6, 12.5),   // Alpi occidentali e centrali, a grana grossa
    ...tilesForBBox(9, 43.6, 5.8, 47.0, 10.2),   // Piemonte e VdA con margine
  ];
  return { id: 'piemonte-vda', type: 'region', name: "Piemonte + Valle d'Aosta",
    lat: 45.2, lon: 7.7, tiles, peaksBBox: REGION_BBOX };
}

export function zonePlan(lat, lon, name) {
  return { id: 'zona-' + Date.now().toString(36), type: 'zone', name: name || 'Zona',
    lat, lon, tiles: tilesForObserver(lat, lon), peaksBBox: bboxAround(lat, lon, 60000) };
}

// ~85 KB medi per tile di montagna
export const estimateMB = (plan) => Math.round(plan.tiles.length * 0.085);

export async function downloadPack(plan, { onProgress, signal } = {}) {
  const cache = await caches.open(DEM_CACHE);
  const urls = plan.tiles.map(([z, x, y]) => demUrl(z, x, y));
  const total = urls.length + 1;
  let done = 0, bytes = 0, failed = 0;
  const report = (label) => onProgress?.({ p: done / total, label });

  report('Cime da OpenStreetMap…');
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
          else failed++; // 403/404: fuori copertura (mare), normale
        } catch (e) { if (signal?.aborted) throw e; failed++; }
      }
      done++;
      report(`Terreno ${done - 1}/${urls.length}`);
    }
  }));

  try { await navigator.storage?.persist?.(); } catch {}
  const packs = listPacks().filter((p) => p.id !== plan.id);
  packs.push({ id: plan.id, type: plan.type, name: plan.name, lat: plan.lat, lon: plan.lon,
    urls, peaks: peaks.length, mb: Math.round(bytes / 1e5) / 10, date: new Date().toISOString(), failed });
  savePacks(packs);
  return packs;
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
