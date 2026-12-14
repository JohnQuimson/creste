// Scarica da OpenStreetMap (Overpass) tutte le cime con nome di Piemonte + Valle d'Aosta
// e le salva in data/peaks-piemonte-vda.json. Gira nella GitHub Action "Aggiorna cime".
import { writeFile, mkdir } from 'node:fs/promises';

const BBOX = [43.9, 6.35, 46.7, 9.6]; // s, w, n, e — come REGION_BBOX in js/peaks.js
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cells([s, w, n, e], dLat = 0.35, dLon = 0.55) {
  const out = [];
  for (let a = s; a < n - 1e-9; a += dLat) for (let b = w; b < e - 1e-9; b += dLon)
    out.push([a, b, Math.min(a + dLat, n), Math.min(b + dLon, e)].map((v) => +v.toFixed(4)));
  return out;
}
const ele = (v) => { const m = v && String(v).replace(',', '.').match(/-?\d+(\.\d+)?/); return m ? Math.round(+m[0]) : null; };

async function query(bb) {
  const q = `[out:json][timeout:120];(node["natural"="peak"]["name"](${bb});node["natural"="volcano"]["name"](${bb}););out body qt;`;
  for (let round = 0; round < 4; round++) {
    for (const url of ENDPOINTS) {
      try {
        const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }),
          headers: { 'User-Agent': 'creste-peaks-updater (github.com/JohnQuimson/creste)' } });
        const j = JSON.parse(await r.text());
        if (Array.isArray(j.elements)) return j.elements;
        console.warn(url, j.error || j.remark);
      } catch (e) { console.warn(url, String(e).slice(0, 120)); }
      await sleep(2000);
    }
    await sleep(15000 * (round + 1));
  }
  throw new Error('Overpass non disponibile per ' + bb);
}

const rows = new Map();
const list = cells(BBOX);
for (const [i, bb] of list.entries()) {
  const els = await query(bb);
  for (const e of els) if (e.tags?.name)
    rows.set(e.id, [e.id, e.tags['name:it'] || e.tags.name, +e.lat.toFixed(5), +e.lon.toFixed(5), ele(e.tags.ele)]);
  console.log(`${i + 1}/${list.length} ${bb} -> ${els.length} (tot ${rows.size})`);
  await sleep(1500);
}
if (rows.size < 5000) throw new Error(`Troppe poche cime (${rows.size}): non sovrascrivo il file`);
await mkdir('data', { recursive: true });
const sorted = [...rows.values()].sort((a, b) => a[0] - b[0]);
await writeFile('data/peaks-piemonte-vda.json', JSON.stringify(sorted));
console.log('Salvate', sorted.length, 'cime');
