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

export function createSantiagoGameStyle(
  tileUrl: string,
  attribution: string,
  sourceKind: TileSourceKind,
): StyleSpecification {
  return {
    version: 8,
    name: 'Santiago2D',
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    sources: {
      santiago: createVectorSource(tileUrl, attribution, sourceKind),
    },
    layers: [
      {
        id: 'background-paper',
        type: 'background',
        paint: {
          'background-color': '#e3dccb',
        },
      },
      {
        id: 'water-soft-blue',
        type: 'fill',
        source: 'santiago',
        'source-layer': 'water',
        paint: {
          'fill-color': '#71aeb5',
          'fill-outline-color': '#527f87',
        },
      },
      {
        id: 'parks-game-green',
        type: 'fill',
        source: 'santiago',
        'source-layer': 'park',
        paint: {
          'fill-color': '#a1b789',
          'fill-outline-color': '#81996d',
        },
      },
      {
        id: 'buildings-long-shadow',
        type: 'fill',
        source: 'santiago',
        'source-layer': 'building',
        minzoom: 13.5,
        paint: {
          'fill-color': '#6e6455',
          'fill-translate': [7, 9],
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0.16, 16, 0.32],
        },
      },
      {
        id: 'buildings-contact-shadow',
        type: 'fill',
        source: 'santiago',
        'source-layer': 'building',
        minzoom: 13.5,
        paint: {
          'fill-color': '#7b6e60',
          'fill-translate': [3, 4],
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0.28, 16, 0.52],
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
        id: 'buildings-rooftop-highlight',
        type: 'fill',
        source: 'santiago',
        'source-layer': 'building',
        minzoom: 15,
        paint: {
          'fill-color': '#eee3d0',
          'fill-translate': [-1, -1],
          'fill-opacity': 0.28,
        },
      },
      {
        id: 'roads-minor-outline',
        type: 'line',
        source: 'santiago',
        'source-layer': 'transportation',
        filter: ['!in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#a69986',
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
        filter: ['!in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#f4ebd8',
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
        filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#8c7e6a',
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
        filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#f2d799',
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
        filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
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
          'text-color': '#8c7e6a',
          'text-halo-color': '#f5ebd8',
          'text-halo-width': 2,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.08, 13, 0.34, 16, 0.58],
        },
      },
    ],
  };
}
