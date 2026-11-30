import { useEffect } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';

export function ArchitectureLayer({ map }: { map: MapLibreMap | null }) {
  useEffect(() => {
    if (!map) return;
    let cancelled = false;

    const add = () => {
      void import('../map/architecture').then(({ createArchitectureLayer }) => {
        if (!cancelled && map.getStyle()) map.addLayer(createArchitectureLayer(), 'place-labels');
      }).catch(() => {
        if (!cancelled && map.getStyle() && map.getLayer('architecture-pilot')) {
          map.removeLayer('architecture-pilot');
        }
      });
    };

    if (map.isStyleLoaded()) add();
    else map.once('idle', add);
    return () => {
      cancelled = true;
      map.off('idle', add);
      if (map.getStyle() && map.getLayer('architecture-pilot')) map.removeLayer('architecture-pilot');
    };
  }, [map]);

  return null;
}
