import { useEffect } from 'react';
import type { GeoJSONSource, LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { qualitySettings, terrainSourceId, type Quality } from '../map/terrain';
import { premiumSource } from '../map/premium/district';
import { containsGroundPoint, plantedGrid, registeredTrees, treeGeometry, type TreeCollection, type TreeOrigin } from '../map/vegetation';

import type { createTreeLayer, TreeInstance } from '../map/vegetation-3d';

const sourceId = 'santiago-vegetation';
const minZoom = 14.8;
const treeMeshId = 'santiago-vegetation-instances';
const treeMeshZoom = 16.2;
const treeUrl = import.meta.env.VITE_TREE_GEOJSON_URL?.trim();
const treeAttribution = import.meta.env.VITE_TREE_ATTRIBUTION?.trim();
const habitat = [
  { sourceLayer: 'park' },
  { sourceLayer: 'landcover', filter: ['any',
    ['==', ['get', 'class'], 'wood'], ['in', ['get', 'subclass'], ['literal', ['forest', 'scrub']]],
  ] },
  { sourceLayer: 'landuse', filter: ['in', ['get', 'class'], ['literal', ['forest', 'garden']]] },
] satisfies NonNullable<Parameters<MapLibreMap['querySourceFeatures']>[1]>[];
const obstacles = ['water-soft-blue', 'buildings-simplified', 'roads-minor-outline', 'avenues-main-outline', 'bridge-casing', 'river-line', 'pedestrian-paths'];
const layers: LayerSpecification[] = [
  {
    id: 'vegetation-shade', type: 'fill', source: sourceId, minzoom: 16,
    filter: ['==', ['get', 'part'], 'sombra'], paint: { 'fill-color': '#263224', 'fill-opacity': 0.16 },
  },
  {
    id: 'vegetation-trunks', type: 'fill-extrusion', source: sourceId, minzoom: 16.2,
    filter: ['==', ['get', 'part'], 'tronco'],
    paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'height'] },
  },
  {
    id: 'vegetation-crowns', type: 'fill-extrusion', source: sourceId, minzoom: minZoom,
    filter: ['==', ['get', 'part'], 'copa'],
    paint: {
      'fill-extrusion-color': ['get', 'color'],
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': ['get', 'base'],
    },
  },
];

export function VegetationLayer({ map, quality }: { map: MapLibreMap | null; quality: Quality }) {
  useEffect(() => {
    const budget = qualitySettings[quality].trees;
    if (!map || !budget) return;

    let frame = 0;
    let lastSignature = '';
    let mappedTrees: [number, number][] = [];
    const controller = new AbortController();
    let mesh: ReturnType<typeof createTreeLayer> | undefined;
    let heightSignature = '';
    let instancesReady = false;
    let meshPending = false;

    function update() {
      frame = 0;
      if (!map?.getLayer('parks-game-green')) return;
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, {
          type: 'geojson', data: { type: 'FeatureCollection', features: [] },
          attribution: treeUrl && treeAttribution && mappedTrees.length ? treeAttribution : undefined,
        });
        for (const layer of layers) map.addLayer(layer, 'place-labels');
      }

      const collection: TreeCollection = { type: 'FeatureCollection', features: [] };
      const zoom = map.getZoom();
      if (zoom >= treeMeshZoom && !meshPending && !mesh) {
        meshPending = true;
        const target = map;
        void import('../map/vegetation-3d').then(({ createTreeLayer }) => {
          if (controller.signal.aborted || !target.getSource(sourceId)) return;
          mesh = createTreeLayer(budget, () => {
            instancesReady = true;
            target.setLayoutProperty('vegetation-trunks', 'visibility', 'none');
            target.setLayerZoomRange('vegetation-crowns', minZoom, treeMeshZoom);
            schedule();
          });
          target.addLayer(mesh.layer, 'place-labels');
        }).catch(() => {}).finally(() => { meshPending = false; });
      }
      const trees: TreeInstance[] = [];
      if (zoom >= minZoom) {
        const center = map.getCenter();
        const canvas = map.getCanvas();
        const bounds = map.getBounds();
        const step = quality === 'alta' ? 29 : 43;
        const candidates = plantedGrid([center.lng, center.lat], step, quality === 'alta' ? 13 : 9);
        const points = new Set<string>();
        const blockers = obstacles.filter((id) => map.getLayer(id));
        const habitats = habitat.flatMap((options) => map.querySourceFeatures('santiago', options));
        const footprints = map.querySourceFeatures('santiago', { sourceLayer: 'building' });
        if (map.getSource(premiumSource)) footprints.push(...map.querySourceFeatures(premiumSource));

        function plant(point: [number, number], origin: TreeOrigin) {
          if (!map || points.size >= budget || !bounds.contains(point)) return;
          const screen = map.project(point);
          if (screen.x < 0 || screen.y < 0 || screen.x > canvas.clientWidth || screen.y > canvas.clientHeight) return;
          if (origin === 'procedural' && !habitats.some(({ geometry }) => containsGroundPoint(geometry, point))) return;
          if (footprints.some(({ geometry }) => containsGroundPoint(geometry, point))) return;
          const margin = 3;
          if (map.queryRenderedFeatures(
            [[screen.x - margin, screen.y - margin], [screen.x + margin, screen.y + margin]], { layers: blockers },
          ).length) return;
          const key = point.map((coordinate) => coordinate.toFixed(5)).join(',');
          if (points.has(key)) return;
          points.add(key);
          const features = treeGeometry(point, origin);
          collection.features.push(...features);
          const crown = features[3];
          const radius = Math.max(...crown.geometry.coordinates[0].map(([lng]) => Math.abs(lng - point[0])))
            * 111_320 * Math.cos(point[1] * Math.PI / 180);
          if (zoom >= treeMeshZoom) trees.push({ point, radius, height: features[4].properties.height, color: crown.properties.color });
        }

        mappedTrees.forEach((point) => plant(point, 'registrado'));
        candidates.forEach((point) => plant(point, 'procedural'));
      }

      const signature = JSON.stringify(collection);
      if (instancesReady) {
        const signature3d = JSON.stringify(trees.map(({ point }) => [point, map.getTerrain() ? map.queryTerrainElevation(point) : 0]));
        if (signature3d !== heightSignature) {
          heightSignature = signature3d;
          mesh?.update(trees);
        }
      }
      if (signature !== lastSignature) {
        lastSignature = signature;
        (map.getSource(sourceId) as GeoJSONSource).setData(collection);
      }
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }

    const refreshCoverage = (event: { sourceId?: string; tile?: unknown }) => {
      if ((event.sourceId === 'santiago' || event.sourceId === terrainSourceId || event.sourceId === premiumSource) && event.tile) schedule();
    };
    function removeVegetation() {
      if (!map?.getStyle()) return;
      if (map.getLayer(treeMeshId)) map.removeLayer(treeMeshId);
      instancesReady = false;
      mesh = undefined;
      heightSignature = '';
      for (const layer of [...layers].reverse()) if (map.getLayer(layer.id)) map.removeLayer(layer.id);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
      lastSignature = '';
    }

    if (treeUrl && treeAttribution) {
      void fetch(treeUrl, { signal: controller.signal })
        .then((response) => response.ok ? response.json() : null)
        .then((data) => {
          if (controller.signal.aborted) return;
          mappedTrees = registeredTrees(data);
          if (mappedTrees.length) removeVegetation();
          schedule();
        }).catch(() => {});
    }

    map.on('moveend', schedule);
    map.on('sourcedata', refreshCoverage);
    map.once('load', schedule);
    schedule();
    return () => {
      controller.abort();
      cancelAnimationFrame(frame);
      map.off('load', schedule);
      map.off('moveend', schedule);
      map.off('sourcedata', refreshCoverage);
      removeVegetation();
    };
  }, [map, quality]);

  return null;
}
