import { useEffect } from 'react';
import type { ExpressionSpecification, LayerSpecification, Map as MapLibreMap, PropertyValueSpecification } from 'maplibre-gl';

type DioramaLayerProps = {
  enabled: boolean;
  map: MapLibreMap | null;
};

const sourceHeight: ExpressionSpecification = [
  'max', 0, ['to-number', ['coalesce', ['get', 'render_height'], ['get', 'height'], 12], 12],
];
const buildingBase: PropertyValueSpecification<number> = [
  'min', sourceHeight, ['max', 0, ['to-number', ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0], 0]],
];

const dioramaLayers: LayerSpecification[] = [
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

};

const addDioramaLayer = (map: MapLibreMap) => {
  dioramaLayers.forEach((layer) => addLayerIfMissing(map, layer, 'place-labels'));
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

    if (map.getLayer('background-paper')) {
      syncLayer();
    } else {
      map.once('load', syncLayer);
    }

    return () => {
      map.off('load', syncLayer);
      if (map.getStyle()) removeDioramaLayer(map);
    };
  }, [enabled, map]);

  return null;
}
