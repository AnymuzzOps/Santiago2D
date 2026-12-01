import type { Feature, FeatureCollection, Geometry, Polygon, Position } from 'geojson';

export type TreeOrigin = 'registrado' | 'procedural';
type TreePart = 'copa' | 'tronco' | 'sombra';
type Anchor = [number, number];
type TreeProperties = { origin: TreeOrigin; part: TreePart; height: number; base: number; color: string };
export type TreeFeature = Feature<Polygon, TreeProperties>;
export type TreeCollection = FeatureCollection<Polygon, TreeProperties>;

const metersPerDegree = 111_320;
const canopyColors = [
  ['#4b5839', '#62754d', '#849266'],
  ['#394e40', '#536e56', '#73896c'],
  ['#576342', '#707c4d', '#8f995f'],
];

function hash(x: number, y: number, salt: number) {
  let value = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca6b) ^ salt;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  return ((value ^ (value >>> 15)) >>> 0) / 2 ** 32;
}

export function plantedGrid(center: Anchor, step: number, radius: number) {
  // Fixed grid over the Santiago area. The same cell always has the same tree.
  const longitudeScale = metersPerDegree * Math.cos(33.45 * Math.PI / 180);
  const cx = Math.floor(center[0] * longitudeScale / step);
  const cy = Math.floor(center[1] * metersPerDegree / step);
  const samples: { point: Anchor; distance: number }[] = [];
  for (let x = cx - radius; x <= cx + radius; x++) {
    for (let y = cy - radius; y <= cy + radius; y++) {
      const point: Anchor = [
        (x + 0.2 + hash(x, y, 31) * 0.6) * step / longitudeScale,
        (y + 0.2 + hash(x, y, 733) * 0.6) * step / metersPerDegree,
      ];
      samples.push({ point, distance: (x - cx) ** 2 + (y - cy) ** 2 });
    }
  }
  return samples.sort((a, b) => a.distance - b.distance).map(({ point }) => point);
}

export function containsGroundPoint(geometry: Geometry, point: Anchor): boolean {
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.some((coordinates) => containsGroundPoint({ type: 'Polygon', coordinates }, point));
  }
  if (geometry.type !== 'Polygon' || !geometry.coordinates.length) return false;
  const [lng, lat] = point;
  function inRing(ring: Position[]) {
    let inside = false;
    for (let current = 0, previous = ring.length - 1; current < ring.length; previous = current++) {
      const [x, y] = ring[current];
      const [px, py] = ring[previous];
      if ((y > lat) !== (py > lat) && lng < x + (px - x) * (lat - y) / (py - y)) inside = !inside;
    }
    return inside;
  }
  const [outer, ...holes] = geometry.coordinates;
  return inRing(outer) && !holes.some(inRing);
}

export function registeredTrees(data: unknown): Anchor[] {
  if (!data || typeof data !== 'object' || !('features' in data) || !Array.isArray(data.features)) return [];
  return data.features.slice(0, 10_000).flatMap((feature) => {
    const geometry = feature?.geometry;
    if (geometry?.type !== 'Point' || feature?.properties?.natural !== 'tree') return [];
    const [lng, lat] = Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
    return typeof lng === 'number' && typeof lat === 'number' && Math.abs(lng) <= 180 && Math.abs(lat) <= 85
      ? [[lng, lat] as Anchor] : [];
  });
}

export function treeGeometry(point: Anchor, origin: TreeOrigin): TreeFeature[] {
  const x = Math.round(point[0] * 1e6);
  const y = Math.round(point[1] * 1e6);
  const height = 4 + hash(x, y, 119) * 7;
  const radius = 0.9 + hash(x, y, 7) * 1.6;
  const longitudeScale = metersPerDegree * Math.cos(point[1] * Math.PI / 180);
  const colors = canopyColors[Math.floor(hash(x, y, 321) * canopyColors.length)];
  const rotation = hash(x, y, 131) * Math.PI;
  const lean = radius * (hash(x, y, 901) - 0.5) * 0.62;

  function part(kind: TreePart, width: number, base: number, top: number, tint: string,
    east = 0, north = 0, aspect = 1): TreeFeature {
    const ring: Position[] = Array.from({ length: 8 }, (_, corner) => {
      const angle = rotation + corner * Math.PI / 4;
      const variation = 0.87 + hash(x, y, 479 + corner * 53) * 0.26;
      return [point[0] + (east + Math.cos(angle) * width * variation) / longitudeScale,
        point[1] + (north + Math.sin(angle) * width * aspect * variation) / metersPerDegree];
    });
    ring.push(ring[0]);
    return {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { origin, part: kind, height: top, base, color: tint },
    };
  }

  return [
    part('sombra', radius, 0, 0, '#263224', height * 0.33, -height * 0.33, 0.78),
    part('tronco', 0.18, 0, height * 0.58, '#68584a'),
    part('copa', radius * 0.63, height * 0.44, height * 0.66, colors[0]),
    part('copa', radius, height * 0.66, height * 0.84, colors[1], lean),
    part('copa', radius * 0.68, height * 0.84, height, colors[2], lean * 1.4, lean / 2, 0.92),
  ];
}
