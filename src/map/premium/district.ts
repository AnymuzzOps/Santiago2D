import type { Footprint } from '../urban/footprints.ts';

export type Bounds = { west: number; south: number; east: number; north: number };

export const district: Bounds = { west: -70.614, south: -33.427, east: -70.596, north: -33.412 };
export const premiumSource = 'santiago-premium-osm';
export const premiumLayers = ['premium-footprints', 'premium-extrusions'] as const;
export const vectorLayers = ['buildings-simplified', 'diorama-buildings-volume'] as const;
export const osmAttribution = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (ODbL)';

export function containsBounds(outer: Bounds, inner: Bounds) {
  return outer.west <= inner.west && outer.east >= inner.east && outer.south <= inner.south && outer.north >= inner.north;
}

export function intersection(a: Bounds, b: Bounds) {
  return a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;
}

export function validBounds(value: unknown): value is Bounds {
  if (!value || typeof value !== 'object') return false;
  const { west, east, south, north } = value as Bounds;
  return [west, east, south, north].every(Number.isFinite)
    && west >= -180 && east <= 180 && south >= -85 && north <= 85 && west < east && south < north;
}

export function footprintBounds(geometry: Footprint['geometry']): Bounds | undefined {
  if (geometry?.type !== 'Polygon' && geometry?.type !== 'MultiPolygon') return;
  if (!Array.isArray(geometry.coordinates)) return;
  const rings = geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat();
  const result = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  if (!rings.length) return;
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4) return;
    for (const point of ring) {
      if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return;
      const [x, y] = point;
      result.west = Math.min(result.west, x);
      result.east = Math.max(result.east, x);
      result.south = Math.min(result.south, y);
      result.north = Math.max(result.north, y);
    }
    if (ring[0][0] !== ring.at(-1)?.[0] || ring[0][1] !== ring.at(-1)?.[1]) return;
  }
  return validBounds(result) ? result : undefined;
}

export type PremiumData = {
  type: 'FeatureCollection';
  version: 1;
  coverage: Bounds;
  sector?: Bounds;
  provenance: { source: string; license: 'ODbL-1.0'; snapshot: string };
  features: Footprint[];
};

export function validatePremiumData(raw: unknown): PremiumData | undefined {
  if (!raw || typeof raw !== 'object') return;
  const data = raw as PremiumData;
  if (data.type !== 'FeatureCollection' || data.version !== 1 || !validBounds(data.coverage)
    || (data.sector !== undefined && (!validBounds(data.sector) || !containsBounds(data.coverage, data.sector)))
    || data.provenance?.license !== 'ODbL-1.0'
    || !/^\d{4}-\d{2}-\d{2}$/.test(data.provenance.snapshot) || typeof data.provenance.source !== 'string' || !data.provenance.source.trim()
    || !Array.isArray(data.features) || !data.features.length || data.features.length > 10_000) return;
  const ids = new Set<number>();
  for (const feature of data.features) {
    if (feature?.type !== 'Feature' || !Number.isSafeInteger(feature.id) || ids.has(feature.id as number)
      || !footprintBounds(feature.geometry)) return;
    ids.add(feature.id as number);
  }
  return data;
}

export function osmBuildingId(value: unknown) {
  if (typeof value !== 'string' || !/^a\d+$/.test(value)) return;
  const id = Number(value.slice(1));
  return Number.isSafeInteger(id) && id >= 2 ? id : undefined;
}
