// Worker: carica i tile del terreno (cache offline o rete) e calcola orizzonte + cime.
import { TileStore, DEM_CACHE, FINE_CACHE, demUrl, fineUrl, decodePngBlob, decodeFine, tilesForObserver, MAX_DIST } from './dem.js';
import { computeHorizon, refineHorizon, fineTiles, peakVisibility } from './horizon-core.js';
import { haversine, tilesAround } from './geo.js';

const MAX_FINE = 90, KEEP_FINE = 900; // pezzi di terreno fine per panorama e in memoria

const store = new TileStore();
let cachePromise = null;
const getCache = () => (cachePromise ||= caches.open(DEM_CACHE));

async function loadTile(z, x, y, allowNetwork) {
  if (store.has(z, x, y)) return;
  const url = demUrl(z, x, y);
  try {
    const cache = await getCache();
    let res = await cache.match(url);
    if (!res && allowNetwork) {
      const net = await fetch(url, { mode: 'cors' });
      if (net.ok) { await cache.put(url, net.clone()); res = net; }
    }
    if (!res) { return; } // mancante: non lo segniamo, magari arriverà dopo
    store.set(z, x, y, await decodePngBlob(await res.blob()));
  } catch (e) {
    // rete assente o tile inesistente (mare/fuori copertura)
  }
}

async function ensureTiles(list, allowNetwork, post) {
  let done = 0;
  const queue = list.slice();
  const workers = Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const [z, x, y] = queue.shift();
      await loadTile(z, x, y, allowNetwork);
      done++;
      if ((done & 3) === 0) post({ type: 'progress', phase: 'terreno', p: done / list.length });
    }
  });
  await Promise.all(workers);
}

// Terreno fine: quello che manca si scarica; senza rete si usa ciò che c'è
async function ensureFine(list, allowNetwork, { decode = true, stale = () => false } = {}) {
  const cache = await caches.open(FINE_CACHE), queue = list.slice();
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (queue.length && !stale()) {
      const [z, x, y] = queue.shift(), key = `${z}/${x}/${y}`, url = fineUrl(z, x, y);
      if (decode && store.fine.has(key)) continue;
      try {
        let res = await cache.match(url);
        if (!res && allowNetwork) {
          const net = await fetch(url, { mode: 'cors', signal: AbortSignal.timeout(20000) });
          if (net.ok) { await cache.put(url, net.clone()).catch(() => {}); res = net; }
        }
        if (res && decode) store.fine.set(key, await decodeFine(await res.blob()));
      } catch { /* resta il terreno grossolano */ }
    }
  }));
}
async function trimFine() {
  const c = await caches.open(FINE_CACHE), keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_FINE))) await c.delete(k); // prima i più vecchi
}
// la cima sta sotto la linea del cielo di una montagna più vicina?
function behind(sky, v) {
  const n = sky.horizon.length, i = Math.round((v.az * n) / 360) % n;
  return sky.horizonDist[i] < v.dist * 0.97 && sky.horizon[i] > v.el + 0.08 + 340 / v.dist;
}
const around = (m) => tilesAround(13, m.lat, m.lon, 800); // dove poggi i piedi conta sempre

// Zona appena scaricata: salva il terreno fine dei panorami visti da alcuni suoi punti
async function warm(m) {
  const seen = new Set(), list = [];
  for (const p of m.points) {
    await ensureTiles(tilesForObserver(p.lat, p.lon), true, () => {});
    const g = store.elev(p.lat, p.lon, 0); if (!(g === g)) continue;
    for (const t of [...around(p), ...fineTiles(computeHorizon(store, p.lat, p.lon, g + 2), p.lat, p.lon, MAX_FINE)]) if (!seen.has(t.join())) { seen.add(t.join()); list.push(t); }
  }
  await ensureFine(list, true, { decode: false }); await trimFine();
  self.postMessage({ type: 'warmed', tiles: list.length });
}

let latest = 0;
self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.type === 'warm') { warm(m).catch((e) => console.warn(e)); return; }
  if (m.type !== 'compute') return;
  latest = m.id; store.setFine([]); // si riparte dal terreno grossolano
  const post = (o) => self.postMessage({ id: m.id, ...o });
  try {
    const tiles = tilesForObserver(m.lat, m.lon);
    await ensureTiles(tiles, m.allowNetwork, post);

    const ground = store.elev(m.lat, m.lon, 0);
    if (!(ground === ground)) {
      post({ type: 'error', message: 'Nessun dato del terreno per questo punto. Scarica la zona o vai online.' });
      return;
    }
    let h0 = Math.max(ground, m.altOverride || -1e9) + (m.eyeHeight ?? 2);

    const hz = computeHorizon(store, m.lat, m.lon, h0, {
      onProgress: (p) => post({ type: 'progress', phase: 'orizzonte', p }),
    });

    const peaks = m.peaks || [];
    const maybe = new Set(); // vette visibili o quasi: solo queste si ricontrollano col terreno fine
    const look = (sky) => {
      const visible = [];
      for (let i = 0; i < peaks.length; i++) {
        const pk = peaks[i];
        const d = haversine(m.lat, m.lon, pk.lat, pk.lon);
        if (d > MAX_DIST) continue;
        // le cime lontane e basse non si leggono comunque: le scartiamo prima
        if (!pk.top && d > 60000 && !(pk.ele >= 2200)) continue;
        if (!pk.top && d > 25000 && !(pk.ele >= 1200)) continue;
        if (sky && !maybe.has(pk.id)) continue;
        const v = peakVisibility(store, m.lat, m.lon, h0, pk);
        if (!sky && v?.margin > -1) maybe.add(pk.id);
        if (v && v.visible && !(sky && behind(sky, v))) visible.push({ ...pk, ...v });
        if (!sky && (i & 255) === 0) post({ type: 'progress', phase: 'cime', p: i / peaks.length });
      }
      return visible;
    };
    const send = (z, g, final) => post({ type: 'result', final, observer: { lat: m.lat, lon: m.lon, h: h0, ground: g },
      horizon: z.horizon, horizonDist: z.horizonDist, rCount: z.rCount, rAng: z.rAng, rDist: z.rDist, peaks: look(final && z !== hz ? z : null) });
    send(hz, ground, false); // subito il profilo di massima

    // poi quello fine, con il terreno preciso solo dove passano le creste
    const stale = () => latest !== m.id;
    await ensureFine([...around(m), ...fineTiles(hz, m.lat, m.lon, MAX_FINE)], m.allowNetwork, { stale });
    if (stale()) return;
    if (!store.fine.size) { send(hz, ground, true); return; }
    store.setFine(store.fine); const g = store.elev(m.lat, m.lon, 0);
    h0 = Math.max(g, m.altOverride || -1e9) + (m.eyeHeight ?? 2);
    send(refineHorizon(store, m.lat, m.lon, h0, hz), g, true);
    store.setFine([]); trimFine();
  } catch (e) {
    post({ type: 'error', message: String(e?.message || e) });
  }
};
