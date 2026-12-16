// Mappa della scheda Zone: stile nostro, disegnato sul telefono da dati aperti.
// Rilievo da Mapterhorn; acque, boschi, strade, paesi e vette da OpenStreetMap (OpenFreeMap).
let lib;
export function loadMapLibre() {
  return (lib ||= new Promise((ok, no) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = new URL('../vendor/maplibre/maplibre-gl.css', import.meta.url);
    document.head.prepend(css); // prima del nostro foglio, che può correggerlo
    const s = document.createElement('script'); s.src = new URL('../vendor/maplibre/maplibre-gl.js', import.meta.url);
    s.onload = () => ok(window.maplibregl); s.onerror = () => { lib = null; no(new Error('Mappa non caricata')); };
    document.head.append(s);
  }));
}

const REG = ['Noto Sans Regular'], BOLD = ['Noto Sans Bold'];
const by = (...stops) => ['interpolate', ['linear'], ['zoom'], ...stops];
const cls = (...c) => ['match', ['get', 'class'], c, true, false];
const NAME = ['coalesce', ['get', 'name:it'], ['get', 'name:latin'], ['get', 'name']];
const halo = { 'text-halo-color': 'rgba(14,15,16,.85)', 'text-halo-width': 1.4 };
const osm = (id, type, layer, more) => ({ id, type, source: 'osm', 'source-layer': layer, ...more });
const empty = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };

export const STYLE = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenStreetMap, OpenMapTiles, OpenFreeMap' },
    dem: { type: 'raster-dem', tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'], encoding: 'terrarium', tileSize: 512, maxzoom: 12, attribution: '© Mapterhorn' },
    packs: empty, area: empty,
  },
  layers: [
    { id: 'fondo', type: 'background', paint: { 'background-color': '#20282a' } },
    // dal verde scuro delle valli alla roccia chiara delle cime
    { id: 'quota', type: 'color-relief', source: 'dem', paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'],
      0, '#26363a', 500, '#2c4139', 1300, '#3d5645', 1900, '#5d6650', 2500, '#877f6c', 3100, '#b5ad9d', 3800, '#f0ebe1'] } },
    osm('boschi', 'fill', 'landcover', { filter: cls('wood'), paint: { 'fill-color': '#24503a', 'fill-opacity': 0.5 } }),
    osm('ghiacci', 'fill', 'landcover', { filter: cls('ice'), paint: { 'fill-color': '#cfe2ea', 'fill-opacity': 0.6 } }),
    { id: 'ombre', type: 'hillshade', source: 'dem', paint: { 'hillshade-exaggeration': by(6, 0.3, 10, 0.45, 14, 0.35), 'hillshade-shadow-color': '#05080a', 'hillshade-highlight-color': 'rgba(255,244,222,.55)', 'hillshade-accent-color': '#0c1113', 'hillshade-illumination-direction': 315 } },
    osm('fiumi', 'line', 'waterway', { minzoom: 8, paint: { 'line-color': '#5b9fc0', 'line-opacity': 0.8, 'line-width': by(8, 0.5, 14, 1.8) } }),
    osm('acque', 'fill', 'water', { paint: { 'fill-color': '#2f6f90' } }),
    osm('sentieri', 'line', 'transportation', { minzoom: 12, filter: cls('path', 'track'), paint: { 'line-color': '#f1d49b', 'line-opacity': 0.6, 'line-width': 1.1, 'line-dasharray': [3, 2] } }),
    osm('strade', 'line', 'transportation', { minzoom: 9, filter: cls('secondary', 'tertiary', 'minor'), paint: { 'line-color': '#b9b4ab', 'line-opacity': by(9, 0.15, 12, 0.55), 'line-width': by(9, 0.5, 14, 2) } }),
    osm('strade-grandi', 'line', 'transportation', { minzoom: 6, filter: cls('motorway', 'trunk', 'primary'), paint: { 'line-color': '#d9c9a5', 'line-opacity': by(6, 0.3, 11, 0.75), 'line-width': by(6, 0.6, 14, 3) } }),
    osm('confini', 'line', 'boundary', { filter: ['==', ['get', 'admin_level'], 2], paint: { 'line-color': '#f4efe6', 'line-opacity': 0.45, 'line-width': 1.2, 'line-dasharray': [4, 3] } }),
    { id: 'zone-dentro', type: 'fill', source: 'packs', paint: { 'fill-color': '#f4efe6', 'fill-opacity': 0.16 } },
    { id: 'zone-bordo', type: 'line', source: 'packs', paint: { 'line-color': '#f4efe6', 'line-width': 2 } },
    { id: 'area', type: 'line', source: 'area', paint: { 'line-color': '#d62a1e', 'line-width': 3, 'line-dasharray': [2, 1.5] } },
    osm('paesi', 'symbol', 'place', { filter: cls('village', 'town', 'city'), minzoom: 6,
      layout: { 'text-field': NAME, 'text-font': REG, 'text-size': ['match', ['get', 'class'], 'city', 16, 'town', 14, 12], 'symbol-sort-key': ['get', 'rank'], 'text-max-width': 8 },
      paint: { 'text-color': '#d8d3c8', ...halo } }),
    osm('vette-punto', 'circle', 'mountain_peak', { minzoom: 10, filter: ['has', 'name'], paint: { 'circle-radius': 2, 'circle-color': '#d62a1e', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1 } }),
    osm('vette', 'symbol', 'mountain_peak', { minzoom: 8, filter: ['has', 'name'],
      layout: { 'text-field': ['format', NAME, {}, ['case', ['has', 'ele'], ['concat', '\n', ['to-string', ['round', ['get', 'ele']]]], ''], { 'font-scale': 0.85 }], 'text-font': BOLD, 'text-size': 12.5, 'text-offset': [0, 0.5], 'text-anchor': 'top', 'text-max-width': 8, 'text-padding': 6,
        'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'ele'], 0]] },
      paint: { 'text-color': '#fff', ...halo } }),
  ],
};
