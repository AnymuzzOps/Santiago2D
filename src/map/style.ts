import type { SourceSpecification, StyleSpecification } from 'maplibre-gl';

// No usar tiles de Google Maps, Apple Maps ni servidores públicos de OSM en producción.
// The source-layer names below assume an OpenMapTiles-like vector tile schema.
// If a provider uses different layer names, update these source-layer values here.

export type TileSourceKind = 'xyz' | 'tilejson';

const createVectorSource = (tileUrl: string, attribution: string, sourceKind: TileSourceKind): SourceSpecification => {
  if (sourceKind === 'tilejson') {
    return {
      type: 'vector',
      url: tileUrl,
      attribution,
    };
  }

  return {
    type: 'vector',
    tiles: [tileUrl],
    minzoom: 0,
    maxzoom: 14,
    attribution,
  };
};

const surfaces: Record<string, { color: [number, number, number]; grain: number; wave: number }> = {
  'santiago-asphalt': { color: [105, 102, 96], grain: 13, wave: 1 },
  'santiago-stone': { color: [184, 166, 137], grain: 12, wave: 2 },
  'santiago-grass': { color: [115, 132, 90], grain: 15, wave: 8 },
  'santiago-water': { color: [88, 113, 114], grain: 5, wave: 7 },
};

export function makeGroundSurface(id: string) {
  const material = Object.hasOwn(surfaces, id) ? surfaces[id] : undefined;
  if (!material) return;
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const random = Math.imul(x + 19, 1827169) ^ Math.imul(y + 43, 2309933);
    const grain = ((random >>> 7) / 0x1ffffff - 0.5) * material.grain;
    const angle = 2 * Math.PI / size;
    const variation = Math.sin(y * angle * 2 + Math.cos(x * angle) * 1.7) * material.wave;
    const offset = (y * size + x) * 4;
    for (let channel = 0; channel < 3; channel++) data[offset + channel] = material.color[channel] + grain + variation;
    data[offset + 3] = 255;
  }
  return { width: size, height: size, data };
}

export function createSantiagoGameStyle(
  tileUrl: string,
  attribution: string,
  sourceKind: TileSourceKind,
): StyleSpecification {
  return {
    version: 8,
    name: 'Santiago2D',
    light: { anchor: 'map', position: [1.5, 315, 42], color: '#fff0d9', intensity: 0.38 },
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    sources: {
      santiago: createVectorSource(tileUrl, attribution, sourceKind),
    },
    layers: [
      {
        id: 'background-paper',
        type: 'background',
        paint: {
          'background-color': '#cdc3b1',
        },
      },
      {
        id: 'urban-block-ground', type: 'fill', source: 'santiago', 'source-layer': 'landuse', minzoom: 13,
        filter: ['in', ['get', 'class'], ['literal', ['residential', 'commercial', 'industrial', 'retail']]],
        paint: {
          'fill-color': ['match', ['get', 'class'], 'industrial', '#aba499', 'commercial', '#c0b39b',
            'retail', '#c0b39b', '#bcaa8f'],
          'fill-opacity': 0.46,
        },
      },
      {
        id: 'water-soft-blue',
        type: 'fill',
        source: 'santiago',
        'source-layer': 'water',
        paint: {
          'fill-color': '#678080',
          'fill-outline-color': '#556968',
          'fill-pattern': 'santiago-water',
        },
      },
      {
        id: 'river-line', type: 'line', source: 'santiago', 'source-layer': 'waterway',
        filter: ['all', ['==', ['get', 'class'], 'river'], ['!=', ['get', 'brunnel'], 'tunnel']],
        paint: { 'line-color': '#678080', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 14, 1.8, 18, 3.5] },
      },
      {
        id: 'river-channel-light', type: 'line', source: 'santiago', 'source-layer': 'waterway', minzoom: 14,
        filter: ['all', ['==', ['get', 'class'], 'river'], ['!=', ['get', 'brunnel'], 'tunnel']],
        paint: {
          'line-color': '#a0aaa2',
          'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.5, 18, 1.5],
          'line-opacity': 0.45,
        },
      },
      {
        id: 'woodland', type: 'fill', source: 'santiago', 'source-layer': 'landcover',
        filter: ['any', ['==', ['get', 'class'], 'wood'], ['==', ['get', 'subclass'], 'forest']],
        paint: { 'fill-color': '#738366', 'fill-opacity': 0.72 },
      },
      {
        id: 'scrubland', type: 'fill', source: 'santiago', 'source-layer': 'landcover',
        filter: ['==', ['get', 'subclass'], 'scrub'],
        paint: { 'fill-color': '#a5a181', 'fill-opacity': 0.6 },
      },
      {
        id: 'parks-game-green',
        type: 'fill',
        source: 'santiago',
        'source-layer': 'park',
        paint: {
          'fill-color': '#8b9b73',
          'fill-pattern': 'santiago-grass',
          'fill-outline-color': '#738366',
        },
      },
      {
        id: 'buildings-simplified',
        type: 'fill',
        source: 'santiago',
        'source-layer': 'building',
        minzoom: 13.5,
        paint: {
          'fill-color': ['interpolate', ['linear'], ['zoom'], 13.5, '#cbb59e', 16, '#dcc8b2'],
          'fill-outline-color': '#a69986',
        },
      },
      {
        id: 'pedestrian-paths', type: 'line', source: 'santiago', 'source-layer': 'transportation',
        minzoom: 15,
        filter: ['all', ['==', ['get', 'class'], 'path'], ['!=', ['get', 'brunnel'], 'tunnel']],
        paint: {
          'line-color': '#c3b295',
          'line-pattern': 'santiago-stone',
          'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.9, 18, 3.0],
          'line-opacity': 0.85,
        },
      },
      {
        id: 'roads-minor-outline',
        type: 'line',
        source: 'santiago',
        'source-layer': 'transportation',
        filter: ['all', ['!', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'path']]]], ['!=', ['get', 'brunnel'], 'tunnel']],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#bbb0a0',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.42, 15, 0.72],
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10,
            1.4,
            14,
            4,
            17,
            9,
          ],
        },
      },
      {
        id: 'roads-minor-light',
        type: 'line',
        source: 'santiago',
        'source-layer': 'transportation',
        filter: ['all', ['!', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'path']]]], ['!=', ['get', 'brunnel'], 'tunnel']],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#8e8982',
          'line-pattern': 'santiago-asphalt',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.55, 15, 0.82],
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10,
            0.8,
            14,
            2.4,
            17,
            6.8,
          ],
        },
      },
      {
        id: 'avenues-main-outline',
        type: 'line',
        source: 'santiago',
        'source-layer': 'transportation',
        filter: ['all', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]], ['!=', ['get', 'brunnel'], 'tunnel']],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#b7aa95',
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10,
            3.2,
            14,
            7.5,
            17,
            16,
          ],
        },
      },
      {
        id: 'avenues-main-light',
        type: 'line',
        source: 'santiago',
        'source-layer': 'transportation',
        filter: ['all', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]], ['!=', ['get', 'brunnel'], 'tunnel']],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#7e7c78',
          'line-pattern': 'santiago-asphalt',
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10,
            1.8,
            14,
            5,
            17,
            12,
          ],
        },
      },
      {
        id: 'avenues-main-centerline',
        type: 'line',
        source: 'santiago',
        'source-layer': 'transportation',
        filter: ['all', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]], ['!=', ['get', 'brunnel'], 'tunnel']],
        minzoom: 14,
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#f5ebd8',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0.68, 17, 0.92],
          'line-dasharray': [1.4, 1.4],
          'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1, 17, 2.4],
        },
      },
      {
        id: 'bridge-casing', type: 'line', source: 'santiago', 'source-layer': 'transportation',
        filter: ['==', ['get', 'brunnel'], 'bridge'],
        paint: { 'line-color': '#74695c', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 18, 13] },
      },
      {
        id: 'bridge-deck', type: 'line', source: 'santiago', 'source-layer': 'transportation',
        filter: ['==', ['get', 'brunnel'], 'bridge'],
        paint: { 'line-color': '#8b8883', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.2, 18, 10] },
      },
      {
        id: 'place-labels',
        type: 'symbol',
        source: 'santiago',
        'source-layer': 'place',
        minzoom: 11,
        filter: ['<=', ['coalesce', ['get', 'rank'], 99], 3],
        layout: {
          'text-field': ['coalesce', ['get', 'name:es'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 9, 15, 12.5],
          'text-anchor': 'center',
        },
        paint: {
          'text-color': '#b7aa95',
          'text-halo-color': '#f5ebd8',
          'text-halo-width': 2,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.08, 13, 0.34, 16, 0.58],
        },
      },
    ],
  };
}
