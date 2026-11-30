import { useEffect } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';

import type { Quality } from '../map/terrain';

export type Representation = 'cartografica' | 'diorama' | 'detallada';

export function ArchitectureLayer({ map, mode, quality }: {
  map: MapLibreMap | null; mode: Representation; quality: Quality;
}) {
  useEffect(() => {
    if (!map || mode === 'cartografica') return;
    const layerId = mode === 'diorama' ? 'architecture-pilot' : 'santiago-urban-detail';
    let cancelled = false;

    const add = () => {
      const layer = mode === 'diorama'
        ? import('../map/architecture').then(({ createArchitectureLayer }) => createArchitectureLayer())
        : import('../map/urban/renderer').then(({ createUrbanLayer }) => createUrbanLayer(quality));
      void layer.then((implementation) => {
        if (!cancelled && map.getStyle()) map.addLayer(implementation, 'place-labels');
      }).catch(() => {
        if (!cancelled && map.getStyle() && map.getLayer(layerId)) map.removeLayer(layerId);
      });
    };

    if (map.getLayer('background-paper')) add();
    else map.once('load', add);
    return () => {
      cancelled = true;
      map.off('load', add);
      if (map.getStyle() && map.getLayer(layerId)) map.removeLayer(layerId);
    };
  }, [map, mode, quality]);

  return null;
}
