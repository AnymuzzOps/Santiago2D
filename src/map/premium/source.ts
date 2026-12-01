import type { Map as MapLibreMap, LayerSpecification } from 'maplibre-gl';
import { containsBounds, osmAttribution, premiumLayers, premiumSource, vectorLayers, type PremiumData } from './district.ts';

const contactShadow = 'premium-contact-occlusion';

export function installPremiumSource(map: MapLibreMap, data: PremiumData) {
  const style = map.getStyle();
  const fill = style?.layers.find((layer) => layer.id === vectorLayers[0] && layer.type === 'fill');
  const volume = style?.layers.find((layer) => layer.id === vectorLayers[1] && layer.type === 'fill-extrusion');
  if (!fill || !volume || fill.type !== 'fill' || volume.type !== 'fill-extrusion') return false;
  map.addSource(premiumSource, {
    type: 'geojson', data, attribution: osmAttribution, maxzoom: 18, tolerance: 0.25,
  });
  const footprint: LayerSpecification = {
    id: premiumLayers[0], type: 'fill', source: premiumSource, minzoom: fill.minzoom,
    paint: { ...fill.paint, 'fill-opacity': 0, 'fill-opacity-transition': { duration: 0 } },
  };
  const extrusions: LayerSpecification = {
    id: premiumLayers[1], type: 'fill-extrusion', source: premiumSource, minzoom: volume.minzoom,
    paint: { ...volume.paint, 'fill-extrusion-opacity': 0, 'fill-extrusion-opacity-transition': { duration: 0 } },
  };
  // Zero opacity warms the GeoJSON tiles while the provider remains visible.
  map.addLayer({
    id: contactShadow, type: 'fill', source: premiumSource, minzoom: 15.8,
    paint: { 'fill-color': '#3e3833', 'fill-opacity': 0,
      'fill-translate': [1.8, 2.2], 'fill-translate-anchor': 'map' },
  }, 'roads-minor-outline');
  map.addLayer(footprint, 'roads-minor-outline');
  map.addLayer(extrusions, 'place-labels');
  return true;
}

export function canUsePremium(map: MapLibreMap, data: PremiumData, alreadyActive: boolean) {
  if (!map.getSource(premiumSource) || !map.getLayer(vectorLayers[1]) || (!alreadyActive && !map.isSourceLoaded(premiumSource))) return false;
  const view = map.getBounds();
  return containsBounds(data.coverage, { west: view.getWest(), south: view.getSouth(), east: view.getEast(), north: view.getNorth() });
}

export function showPremium(map: MapLibreMap, enabled: boolean) {
  for (const [index, id] of vectorLayers.entries()) {
    if (!map.getLayer(id)) continue;
    const property = index === 0 ? 'fill-opacity' : 'fill-extrusion-opacity';
    map.setPaintProperty(id, `${property}-transition`, { duration: 0 });
    map.setPaintProperty(id, property, enabled ? 0 : 1);
  }
  if (map.getLayer(contactShadow)) map.setPaintProperty(contactShadow, 'fill-opacity', enabled ? 0.23 : 0);
  if (map.getLayer(premiumLayers[0])) map.setPaintProperty(premiumLayers[0], 'fill-opacity', Number(enabled));
  if (map.getLayer(premiumLayers[1])) map.setPaintProperty(premiumLayers[1], 'fill-extrusion-opacity', Number(enabled));
}

export function removePremiumSource(map: MapLibreMap) {
  if (!map.getStyle() || !map.getSource(premiumSource)) return;
  showPremium(map, false);
  if (map.getLayer(contactShadow)) map.removeLayer(contactShadow);
  for (const id of [...premiumLayers].reverse()) if (map.getLayer(id)) map.removeLayer(id);
  map.removeSource(premiumSource);
}
