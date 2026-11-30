import { useEffect } from 'react';
import type { ExpressionSpecification, GeoJSONSourceSpecification, LayerSpecification, Map as MapLibreMap, PropertyValueSpecification } from 'maplibre-gl';
import { dioramaDetails } from '../data/dioramaDetails';

type DioramaLayerProps = {
  enabled: boolean;
  map: MapLibreMap | null;
};

const DIORAMA_SOURCE_ID = 'santiago-diorama-details';
const sourceHeight: ExpressionSpecification = [
  'max', 0, ['to-number', ['coalesce', ['get', 'render_height'], ['get', 'height'], 12], 12],
];
const buildingBase: PropertyValueSpecification<number> = [
  'min', sourceHeight, ['max', 0, ['to-number', ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0], 0]],
];

const dioramaLayers: LayerSpecification[] = [
  {
    id: 'diorama-plaza-texture',
    type: 'fill',
    source: DIORAMA_SOURCE_ID,
    minzoom: 15,
    filter: ['==', ['get', 'kind'], 'plazaTexture'],
    paint: {
      'fill-color': '#91ac79',
      'fill-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0.28, 16, 0.58],
      'fill-outline-color': '#708860',
    },
  },
  {
    id: 'diorama-buildings-soft-shadow',
    type: 'fill',
    source: 'santiago',
    'source-layer': 'building',
    minzoom: 14.8,
    paint: {
      'fill-color': '#4f3528',
      'fill-translate': [10, 12],
      'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14.8, 0.08, 16, 0.24],
    },
  },
  {
    id: 'diorama-buildings-highrise-shadow',
    type: 'fill',
    source: 'santiago',
    'source-layer': 'building',
    minzoom: 15,
    filter: ['>=', sourceHeight, 60],
    paint: {
      'fill-color': '#3d2b24',
      'fill-translate': [14, 18],
      'fill-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0.08, 17, 0.22],
    },
  },
  {
    id: 'diorama-buildings-volume',
    type: 'fill-extrusion',
    source: 'santiago',
    'source-layer': 'building',
    minzoom: 14.8,
    paint: {
      'fill-extrusion-color': [
        'interpolate',
        ['linear'],
        sourceHeight,
        0,
        '#c4aa92',
        24,
        '#dfc1a1',
        70,
        '#a97261',
        140,
        '#637572',
      ],
      'fill-extrusion-height': sourceHeight,
      'fill-extrusion-base': buildingBase,
      'fill-extrusion-opacity': 1,
      'fill-extrusion-vertical-gradient': true,
    },
  },
  {
    id: 'diorama-avenue-glow',
    type: 'line',
    source: 'santiago',
    'source-layer': 'transportation',
    filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
    minzoom: 14.5,
    layout: {
      'line-cap': 'round',
      'line-join': 'round',
    },
    paint: {
      'line-color': '#ffea91',
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0.18, 16, 0.44],
      'line-width': ['interpolate', ['linear'], ['zoom'], 14.5, 8, 17, 20],
    },
  },
  {
    id: 'diorama-crosswalks',
    type: 'line',
    source: DIORAMA_SOURCE_ID,
    filter: ['==', ['get', 'kind'], 'crosswalk'],
    minzoom: 15.6,
    layout: {
      'line-cap': 'butt',
      'line-join': 'miter',
    },
    paint: {
      'line-color': '#fff8df',
      'line-dasharray': [0.22, 0.22],
      'line-opacity': 0.92,
      'line-width': ['interpolate', ['linear'], ['zoom'], 15.6, 4, 17, 8],
    },
  },
  {
    id: 'diorama-plaza-details',
    type: 'circle',
    source: DIORAMA_SOURCE_ID,
    filter: ['==', ['get', 'kind'], 'plazaDetail'],
    minzoom: 15.4,
    paint: {
      'circle-color': '#e7ffd0',
      'circle-opacity': ['interpolate', ['linear'], ['zoom'], 15.4, 0.28, 17, 0.68],
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 15.4, 2, 17, 4.5],
      'circle-stroke-color': '#708860',
      'circle-stroke-width': 1,
    },
  },
  {
    id: 'diorama-tree-shadows',
    type: 'circle',
    source: DIORAMA_SOURCE_ID,
    filter: ['==', ['get', 'kind'], 'tree'],
    minzoom: 15,
    paint: {
      'circle-color': '#4f3528',
      'circle-opacity': 0.28,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 5, 17, 11],
      'circle-translate': [3, 4],
    },
  },
  {
    id: 'diorama-trees',
    type: 'circle',
    source: DIORAMA_SOURCE_ID,
    filter: ['==', ['get', 'kind'], 'tree'],
    minzoom: 15,
    paint: {
      'circle-color': '#708860',
      'circle-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0.78, 16, 1],
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 5, 17, 10],
      'circle-stroke-color': '#245f2f',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 15, 1.4, 17, 3],
    },
  },
  {
    id: 'diorama-car-shadows',
    type: 'circle',
    source: DIORAMA_SOURCE_ID,
    filter: ['==', ['get', 'kind'], 'car'],
    minzoom: 15.8,
    paint: {
      'circle-color': '#4f3528',
      'circle-opacity': 0.24,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 15.8, 3, 17, 5.5],
      'circle-translate': [2, 3],
    },
  },
  {
    id: 'diorama-cars',
    type: 'circle',
    source: DIORAMA_SOURCE_ID,
    filter: ['==', ['get', 'kind'], 'car'],
    minzoom: 15.8,
    paint: {
      'circle-color': ['match', ['get', 'color'], 'red', '#e54545', 'blue', '#2a8ba3', 'yellow', '#ffd36b', 'white', '#fff8df', '#ffb06c'],
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 15.8, 2.6, 17, 4.8],
      'circle-stroke-color': '#3d2b24',
      'circle-stroke-width': 1.2,
    },
  },
  {
    id: 'diorama-focus-glow',
    type: 'circle',
    source: DIORAMA_SOURCE_ID,
    filter: ['==', ['get', 'kind'], 'focusGlow'],
    minzoom: 15.2,
    paint: {
      'circle-color': '#ffd36b',
      'circle-opacity': ['interpolate', ['linear'], ['zoom'], 15.2, 0.18, 17, 0.38],
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 15.2, 8, 17, 18],
      'circle-stroke-color': '#fff2c8',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 15.2, 1, 17, 2],
    },
  },
  {
    id: 'diorama-water-sparkles',
    type: 'circle',
    source: DIORAMA_SOURCE_ID,
    filter: ['==', ['get', 'kind'], 'waterSparkle'],
    minzoom: 15,
    paint: {
      'circle-color': '#e3fbff',
      'circle-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0.38, 17, 0.78],
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 2, 17, 5],
      'circle-stroke-color': '#7ed7ee',
      'circle-stroke-width': 1,
    },
  },
];

const addLayerIfMissing = (map: MapLibreMap, layer: LayerSpecification, beforeId?: string) => {
  if (map.getLayer(layer.id)) {
    return;
  }

  map.addLayer(layer, beforeId && map.getLayer(beforeId) ? beforeId : undefined);
};

const removeDioramaLayer = (map: MapLibreMap) => {
  [...dioramaLayers].reverse().forEach(({ id }) => {
    if (map.getLayer(id)) {
      map.removeLayer(id);
    }
  });

  if (map.getSource(DIORAMA_SOURCE_ID)) {
    map.removeSource(DIORAMA_SOURCE_ID);
  }
};

const addDioramaLayer = (map: MapLibreMap) => {
  if (!map.getSource(DIORAMA_SOURCE_ID)) {
    map.addSource(DIORAMA_SOURCE_ID, {
      type: 'geojson',
      data: dioramaDetails,
    } satisfies GeoJSONSourceSpecification);
  }

  dioramaLayers.forEach((layer) => {
    const belongsBelowRoads = layer.id.startsWith('diorama-buildings-') && layer.type === 'fill';
    const beforeId = belongsBelowRoads || layer.id.includes('plaza')
      ? 'roads-minor-outline'
      : layer.id === 'diorama-avenue-glow'
        ? 'avenues-main-light'
        : 'place-labels';
    addLayerIfMissing(map, layer, beforeId);
  });
};

export function DioramaLayer({ enabled, map }: DioramaLayerProps) {
  useEffect(() => {
    if (!map) {
      return undefined;
    }

    const syncLayer = () => {
      if (!map.getStyle()) return;
      if (enabled) {
        addDioramaLayer(map);
      } else {
        removeDioramaLayer(map);
      }
    };

    if (map.isStyleLoaded()) {
      syncLayer();
    } else {
      map.once('idle', syncLayer);
    }

    return () => {
      map.off('idle', syncLayer);
      if (map.getStyle()) removeDioramaLayer(map);
    };
  }, [enabled, map]);

  return null;
}
