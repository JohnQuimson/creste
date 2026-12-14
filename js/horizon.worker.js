// Worker: carica i tile del terreno (cache offline o rete) e calcola orizzonte + cime.
import { TileStore, DEM_CACHE, demUrl, decodePngBlob, tilesForObserver, MAX_DIST } from './dem.js';
import { computeHorizon, peakVisibility } from './horizon-core.js';
import { haversine } from './geo.js';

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

self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.type !== 'compute') return;
  const post = (o) => self.postMessage({ id: m.id, ...o });
  try {
    const tiles = tilesForObserver(m.lat, m.lon);
    await ensureTiles(tiles, m.allowNetwork, post);

    const ground = store.elev(m.lat, m.lon, 0);
    if (!(ground === ground)) {
      post({ type: 'error', message: 'Nessun dato del terreno per questo punto. Scarica la zona o vai online.' });
      return;
    }
    const h0 = Math.max(ground, m.altOverride || -1e9) + (m.eyeHeight ?? 2);

    const hz = computeHorizon(store, m.lat, m.lon, h0, {
      onProgress: (p) => post({ type: 'progress', phase: 'orizzonte', p }),
    });

    const visible = [];
    const peaks = m.peaks || [];
    for (let i = 0; i < peaks.length; i++) {
      const pk = peaks[i];
      const d = haversine(m.lat, m.lon, pk.lat, pk.lon);
      if (d > MAX_DIST) continue;
      // le cime lontane e basse non si leggono comunque: le scartiamo prima
      if (!pk.top && d > 60000 && !(pk.ele >= 2200)) continue;
      if (!pk.top && d > 25000 && !(pk.ele >= 1200)) continue;
      const v = peakVisibility(store, m.lat, m.lon, h0, pk);
      if (v && v.visible) visible.push({ ...pk, ...v });
      if ((i & 255) === 0) post({ type: 'progress', phase: 'cime', p: i / peaks.length });
    }

    post({
      type: 'result',
      observer: { lat: m.lat, lon: m.lon, h: h0, ground },
      ...hz,
      peaks: visible,
    });
  } catch (e) {
    post({ type: 'error', message: String(e?.message || e) });
  }
};
