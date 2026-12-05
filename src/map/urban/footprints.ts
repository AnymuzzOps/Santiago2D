import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';

export type Point = [number, number];
export type Lod = 0 | 1 | 2 | 3;
export type Family = 'casa' | 'departamentos' | 'comercio' | 'torre' | 'historico' | 'industrial';
export type Roof = 'flat' | 'gabled' | 'hipped' | 'pyramidal' | 'skillion' | 'shed';
export type Building = {
  id: number;
  polygons: Point[][][];
  height: number;
  bottom: number;
  floors: number;
  family: Family;
  roof: Roof;
  rise: number;
  color?: string;
  facade?: string;
  roofMaterial?: string;
  orientation?: number;
  heightOrigin: 'registrada' | 'pisos' | 'proveedor' | 'estimada';
  ground: number;
  foundation: number;
};

export type Footprint = Feature<Polygon | MultiPolygon>;
export const origin: Point = [-70.608, -33.421];
export const pilot = { west: -70.622, south: -33.432, east: -70.587, north: -33.406 };
const scale = 40_075_016.686 * Math.cos(origin[1] * Math.PI / 180);

function mercator(point: Point): Point {
  return [(point[0] + 180) / 360, (1 - Math.asinh(Math.tan(point[1] * Math.PI / 180)) / Math.PI) / 2];
}

const zero = mercator(origin);
export function projectLocal(point: Point): Point {
  const [x, y] = mercator(point);
  return [(x - zero[0]) * scale, (y - zero[1]) * scale];
}

export function chunkKey([x, y]: Point) { return `${Math.floor(x / 180)}/${Math.floor(y / 180)}`; }
export function chooseLod(zoom: number, quality: 'baja' | 'media' | 'alta', previous: Lod = 0): Lod {
  const thresholds = [15.45, 15.70, 17.1];
  const maximum = quality === 'baja' ? 1 : quality === 'media' ? 2 : 3;
  let result: Lod = 0;
  for (let index = 0; index < maximum; index++) {
    const buffer = previous > index ? -0.12 : 0.12;
    if (zoom >= thresholds[index] + buffer) result = (index + 1) as Lod;
  }
  return result;
}

function meters(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : undefined;
  if (typeof value !== 'string') return;
  const match = /^(\d+(?:\.\d+)?)\s*(m|ft)?$/i.exec(value.trim());
  if (match) return Number(match[1]) * (match[2]?.toLowerCase() === 'ft' ? 0.3048 : 1);
}

function polygonRings(rings: Position[][]): Point[][] | undefined {
  const cleaned = rings.map((ring) => {
    const vertices: Point[] = [];
    for (const [x, y] of ring) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 85) return [];
      const last = vertices.at(-1);
      if (!last || x !== last[0] || y !== last[1]) vertices.push([x, y]);
    }
    if (vertices.length && vertices[0][0] === vertices.at(-1)![0] && vertices[0][1] === vertices.at(-1)![1]) vertices.pop();
    return vertices;
  });
  return cleaned.length && cleaned.every((ring) => ring.length >= 3) ? cleaned : undefined;
}

export function readFootprint(feature: Footprint, supplementary: Record<string, unknown> = {}, tileZoom?: number) {
  if (!Number.isSafeInteger(feature.id) || !['Polygon', 'MultiPolygon'].includes(feature.geometry?.type)) return;
  const id = feature.id as number;
  const properties = { ...feature.properties, ...supplementary };
  if ([true, 1, 'true', '1'].includes(properties.hide_3d)) return;
  const source = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  const rings = source.map(polygonRings);
  if (!rings.length || rings.some((polygon) => !polygon)) return;
  const geographic = rings as Point[][][];
  const vertices = geographic.flat(2);
  if (vertices.length > 280) return;
  if (tileZoom !== undefined) {
    const count = 2 ** tileZoom;
    const tiles = vertices.map(mercator);
    const [x0, y0] = tiles[0].map((coordinate) => Math.floor(coordinate * count));
    const epsilon = 2 / 4096;
    // Reject boundaries where an MVT fragment could be mistaken for a complete building.
    if (tiles.some(([x, y]) => x * count <= x0 + epsilon || x * count >= x0 + 1 - epsilon
      || y * count <= y0 + epsilon || y * count >= y0 + 1 - epsilon)) return;
  }
  const center: Point = [0, 0];
  for (const point of vertices) {
    center[0] += point[0] / vertices.length;
    center[1] += point[1] / vertices.length;
  }
  const polygons = geographic.map((polygon) => polygon.map((ring) => ring.map(projectLocal)));
  const xs = polygons.flat(2).map(([x]) => x);
  const ys = polygons.flat(2).map(([, y]) => y);
  const width = Math.max(...xs) - Math.min(...xs);
  const depth = Math.max(...ys) - Math.min(...ys);
  if (width < 2 || depth < 2 || width > 350 || depth > 350) return;
  const levels = meters(properties['building:levels']);
  const height = meters(properties.height);
  const provider = meters(properties.render_height);
  const guessed = 5.3 + (Math.abs(id) % 5) * 0.8 + Math.min(24, Math.max(0, (Math.min(width, depth) - 14) * 0.65));
  const gross = (height && height >= 2 ? height : undefined) ?? (levels ? levels * 3.05 : undefined)
    ?? (provider && provider >= 2 ? provider : undefined) ?? guessed;
  const heightOrigin: Building['heightOrigin'] = height && height >= 2 ? 'registrada' : levels ? 'pisos'
    : provider && provider >= 2 ? 'proveedor' : 'estimada';
  if (gross > 380) return;
  const bottom = Math.min(gross - 2, meters(properties.min_height) ?? meters(properties.render_min_height) ?? 0);
  const kind = String(properties.building ?? properties['building:use'] ?? '').toLowerCase();
  const historic = Boolean(properties.historic && properties.historic !== 'no');
  const family: Family = historic || ['church', 'cathedral', 'civic'].includes(kind) ? 'historico'
    : ['industrial', 'warehouse', 'hangar'].includes(kind) ? 'industrial'
    : gross >= 55 ? 'torre'
    : ['commercial', 'retail', 'office', 'supermarket'].includes(kind) ? 'comercio'
    : ['house', 'detached', 'terrace', 'bungalow'].includes(kind) || (gross < 10 && !kind) ? 'casa'
    : 'departamentos';
  const roofs: Roof[] = ['flat', 'gabled', 'hipped', 'pyramidal', 'skillion', 'shed'];
  const requested = String(properties['roof:shape']) as Roof;
  const roof = roofs.includes(requested) ? requested
    : family === 'industrial' ? 'skillion' : family === 'historico' ? 'hipped'
    : family === 'casa' ? roofs[1 + Math.abs(id) % 3] : 'flat';
  const rise = Math.min(Math.min(width, depth) * 0.4, (gross - bottom) * 0.45,
    meters(properties['roof:height']) ?? (roof === 'flat' ? 0 : Math.min(width, depth) * 0.23));
  const color = String(properties['building:colour'] ?? properties.colour ?? '');
  const direction = meters(properties['roof:direction']);
  const building: Building = {
    id, polygons, height: gross, bottom, floors: Math.min(95, Math.max(1, Math.round(levels || (gross - bottom - rise) / 3.05))),
    family, roof, rise, heightOrigin, ground: 0, foundation: 0,
    color: /^#[\da-f]{6}$/i.test(color) ? color : undefined,
    facade: typeof properties['building:material'] === 'string' ? properties['building:material'] : undefined,
    roofMaterial: typeof properties['roof:material'] === 'string' ? properties['roof:material'] : undefined,
    orientation: direction !== undefined && direction <= 360 ? direction * Math.PI / 180 - Math.PI / 2 : undefined,
  };
  return { building, center, geographic };
}

export function groundFootprint(entry: NonNullable<ReturnType<typeof readFootprint>>, elevation: (point: Point) => number | null) {
  const elevations = [entry.center, ...entry.geographic.flatMap((polygon) => polygon[0])].map(elevation).filter((value): value is number => Number.isFinite(value));
  return {
    ...entry.building,
    ground: elevations.length ? Math.round(Math.max(...elevations) * 2) / 2 : 0,
    foundation: elevations.length ? Math.round(Math.min(...elevations) * 2) / 2 : 0,
  };
}

export function projectedLod(pixels: number, quality: 'baja' | 'media' | 'alta', previous: Lod = 0): 1 | 2 | 3 {
  if (quality === 'baja') return 1;
  if (quality === 'alta' && pixels >= (previous === 3 ? 62 : 82)) return 3;
  return pixels >= (previous >= 2 ? 9 : 13) ? 2 : 1;
}
