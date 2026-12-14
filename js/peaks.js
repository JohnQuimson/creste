// Cime: OpenStreetMap via Overpass API + grandi cime italiane sempre considerate.
import { haversine } from './geo.js';

export const DATA_CACHE = 'creste-data-v1';
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// Le grandi cime "sempre in lista": vengono mostrate ovunque tu sia, se il terreno
// dice che sono davvero visibili da lì. Coordinate e quote indicative.
export const TOP_PEAKS = [
  { id: 'top-bianco', name: 'Monte Bianco', lat: 45.8326, lon: 6.8652, ele: 4806 },
  { id: 'top-rosa', name: 'Monte Rosa – Punta Dufour', lat: 45.9369, lon: 7.8668, ele: 4634 },
  { id: 'top-lyskamm', name: 'Lyskamm', lat: 45.9222, lon: 7.8353, ele: 4527 },
  { id: 'top-cervino', name: 'Cervino', lat: 45.9763, lon: 7.6586, ele: 4478 },
  { id: 'top-jorasses', name: 'Grandes Jorasses', lat: 45.8689, lon: 6.9873, ele: 4208 },
  { id: 'top-paradiso', name: 'Gran Paradiso', lat: 45.5178, lon: 7.2664, ele: 4061 },
  { id: 'top-ortles', name: 'Ortles', lat: 46.5087, lon: 10.5446, ele: 3905 },
  { id: 'top-monviso', name: 'Monviso', lat: 44.6676, lon: 7.0907, ele: 3841 },
  { id: 'top-adamello', name: 'Adamello', lat: 46.1557, lon: 10.4958, ele: 3539 },
  { id: 'top-marmolada', name: 'Marmolada', lat: 46.4347, lon: 11.8506, ele: 3343 },
].map((p) => ({ ...p, top: true }));

// Piemonte + Valle d'Aosta (con un margine sui confini con Francia e Svizzera)
export const REGION_BBOX = [43.9, 6.35, 46.7, 9.6]; // s, w, n, e

function parseEle(v) {
  if (!v) return NaN;
  const m = String(v).replace(',', '.').match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : NaN;
}

export async function fetchPeaksBBox([s, w, n, e], signal) {
  const q = `[out:json][timeout:180];(node["natural"="peak"]["name"](${s},${w},${n},${e});node["natural"="volcano"]["name"](${s},${w},${n},${e}););out body qt;`;
  let lastErr;
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!res.ok) throw new Error(`Overpass ${res.status}`);
      const j = await res.json();
      return j.elements.map((el) => ({
        id: 'osm-' + el.id,
        name: el.tags['name:it'] || el.tags.name,
        lat: el.lat, lon: el.lon,
        ele: parseEle(el.tags.ele),
      }));
    } catch (err) { if (signal?.aborted) throw err; lastErr = err; }
  }
  throw lastErr;
}

const keyFor = (packId) => new Request(`/__creste/peaks/${packId}.json`);

export async function savePeaks(packId, peaks) {
  const c = await caches.open(DATA_CACHE);
  await c.put(keyFor(packId), new Response(JSON.stringify(peaks), { headers: { 'Content-Type': 'application/json' } }));
}
export async function deletePeaks(packId) {
  const c = await caches.open(DATA_CACHE);
  await c.delete(keyFor(packId));
}

// Unisce tutte le cime dei pacchetti installati + le grandi cime, senza doppioni
export async function loadAllPeaks(packIds) {
  const c = await caches.open(DATA_CACHE);
  const byId = new Map();
  for (const id of packIds) {
    const r = await c.match(keyFor(id));
    if (!r) continue;
    for (const p of await r.json()) byId.set(p.id, p);
  }
  return mergeTop([...byId.values()]);
}

export function mergeTop(list) {
  const out = list.slice();
  for (const t of TOP_PEAKS) {
    const twin = out.find((p) => haversine(p.lat, p.lon, t.lat, t.lon) < 450 && !(Math.abs((p.ele || t.ele) - t.ele) > 80));
    if (twin) { twin.top = true; if (!(twin.ele > 0)) twin.ele = t.ele; }
    else out.push({ ...t });
  }
  return out;
}
