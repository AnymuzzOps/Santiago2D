import { Color } from 'three';
import { type Building, type Lod, type Point } from './footprints.ts';
import { atlasUv, families, materialColors, panels } from './materials.ts';
import { roofSurface, type Vertex } from './roofs.ts';

type Buffers = { positions: Float32Array; normals: Float32Array; colors: Float32Array; uvs: Float32Array };
export type MeshChunk = Buffers & { ids: number[]; fixtures: Float32Array; millis: number };
const vertexBudget = 100_000;
const floorLimit = 24;
const area = (ring: Point[]) => ring.reduce((sum, [x, y], index) => {
  const [nx, ny] = ring[(index + 1) % ring.length];
  return sum + x * ny - nx * y;
}, 0);

function facadePanel(building: Building, edge: number, bay: number, floor: number, floors: number, entry: boolean) {
  const elevation = (Math.imul(building.id, 31) + edge * 17) >>> 0;
  const variant = (elevation + bay * 7) % 5;
  if (entry) return building.family === 'comercio' ? panels.shopfront : 10;
  if (floor === 0 && building.family === 'comercio') return panels.shopfront;
  if (floor === 0 && floors > 2 && building.family !== 'torre' && variant < 2) return panels.base;
  const blank = edge > 0 && elevation % 7 === 0;
  if (building.facade === 'brick') return blank ? panels.brick : panels.brickWindow;
  if (building.facade === 'concrete') return blank ? panels.concrete : panels.concreteWindow;
  if (building.facade === 'metal' || building.facade === 'zinc') return blank ? panels.metal : panels.metalWindow;
  if (building.facade === 'glass') return panels.curtain;
  if (blank) return panels.service;
  if (building.family === 'torre') {
    if (floor === floors - 1 || floor % 9 === 4) return panels.ribbon;
    return variant < 2 ? panels.glass : panels.curtain;
  }
  if (building.family === 'departamentos') {
    return floor === floors - 1 ? panels.terrace : variant < 3 ? panels.loggia : panels.concreteWindow;
  }
  const family = families[building.family];
  return family.facade < 6 && variant < 2 ? family.facade + 10 : family.facade;
}

export function buildChunk(buildings: Building[], lod: Exclude<Lod, 0>): MeshChunk {
  const start = performance.now();
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const fixtures: number[] = [];
  const ids: number[] = [];
  const color = new Color();

  function triangle(a: Vertex, b: Vertex, c: Vertex, tint: Color, slot: number, uv: Point[], upward = false) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length < 0.001) return;
    const reverse = upward && ny < 0;
    const orientation = reverse ? -1 : 1;
    positions.push(...a, ...(reverse ? c : b), ...(reverse ? b : c));
    const coordinates = reverse ? [uv[0], uv[2], uv[1]] : uv;
    for (const [u, v] of coordinates) {
      normals.push(nx / length * orientation, ny / length * orientation, nz / length * orientation);
      uvs.push(...atlasUv(slot, u, v));
      colors.push(tint.r, tint.g, tint.b);
    }
  }

  for (const building of buildings) {
    const before = positions.length;
    const beforeFixtures = fixtures.length;
    const family = families[building.family];
    const wall = building.color ?? materialColors[building.facade ?? ''] ?? family.walls[Math.abs(building.id) % family.walls.length];
    const roof = materialColors[building.roofMaterial ?? ''] ?? family.roof;
    const roofSlot = building.roofMaterial === 'metal' || building.roofMaterial === 'zinc' || building.family === 'industrial' ? 8 : building.roof === 'flat' ? 9 : 7;
    const top = building.ground + building.height;
    const base = building.bottom > 0 ? building.ground + building.bottom : building.foundation - 0.25;

    for (const polygon of building.polygons) {
      const shape = roofSurface(polygon, building.roof, top, building.rise, building.orientation);
      const span = polygon[0];
      const west = Math.min(...span.map((point) => point[0])), north = Math.min(...span.map((point) => point[1]));
      const width = Math.max(...span.map((point) => point[0])) - west;
      const depth = Math.max(...span.map((point) => point[1])) - north;
      color.set(roof);
      for (const face of shape.faces) {
        const uv: Point[] = face.map(([x, , z]) => [(x - west) / width, (z - north) / depth]);
        triangle(face[0], face[1], face[2], color, roofSlot, uv, true);
      }
      color.set(wall);
      for (const face of shape.walls ?? []) {
        // Gable end walls are double-sided in the shared material.
        triangle(face[0], face[1], face[2], color, 0, [[0, 0], [0.5, 1], [1, 0]]);
      }
      const floors = lod === 1 ? 1 : Math.min(floorLimit, building.floors);
      polygon.forEach((ring, ringIndex) => {
        const aligned = (area(ring) > 0) === (ringIndex === 0) ? ring : [...ring].reverse();
        for (let edge = 0; edge < aligned.length; edge++) {
          const a = aligned[edge], b = aligned[(edge + 1) % aligned.length];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const length = Math.hypot(dx, dz);
          if (length < 0.1) continue;
          const bays = lod === 1 ? 1 : Math.max(1, Math.min(18, Math.round(length / family.bay)));
          const heightA = shape.eaves(a), heightB = shape.eaves(b);
          const point = (u: number, v: number): Vertex => [a[0] + dx * u,
            base + (heightA + (heightB - heightA) * u - base) * v, a[1] + dz * u];
          const angle = -Math.atan2(dz, dx);
          const addFixture = (u: number, v: number, width: number, height: number, depth: number, offset: number) => {
            if (fixtures.length - beforeFixtures >= 7 * 40) return;
            const center = point(u, v);
            fixtures.push(center[0] + dz / length * offset, center[1], center[2] - dx / length * offset,
              width, height, depth, angle);
          };
          if (lod > 1 && ringIndex === 0 && length > 3.5 && building.roof === 'flat') {
            if (lod === 3) {
              addFixture(0.5, 1, length, 0.46, 0.26, -0.12);
            } else {
              // Keep the silhouette in the facade batch at medium LOD.
              const start = point(0, 1), end = point(1, 1);
              const upperStart: Vertex = [start[0], start[1] + 0.33, start[2]];
              const upperEnd: Vertex = [end[0], end[1] + 0.33, end[2]];
              color.set(roof).multiplyScalar(0.87);
              triangle(start, upperStart, upperEnd, color, panels.concrete, [[0,0],[0,1],[1,1]]);
              triangle(start, upperEnd, end, color, panels.concrete, [[0,0],[1,1],[1,0]]);
            }
          }
          for (let bay = 0; bay < bays; bay++) for (let floor = 0; floor < floors; floor++) {
            const u = bay / bays, v = floor / floors;
            const left = point(u, v), right = point((bay + 1) / bays, v);
            const upperLeft = point(u, (floor + 1) / floors), upperRight = point((bay + 1) / bays, (floor + 1) / floors);
            const entry = ringIndex === 0 && edge === 0 && bay === 0 && floor === 0 && length > 3;
            const panel = lod === 1 || length < 1.8 ? panels.plaster
              : facadePanel(building, edge, bay, floor, floors, entry);
            color.set(wall).multiplyScalar(floor === 0 && lod > 1 ? 0.81 : 1);
            triangle(left, upperLeft, upperRight, color, panel, [[0,0],[0,1],[1,1]]);
            triangle(left, upperRight, right, color, panel, [[0,0],[1,1],[1,0]]);
            if (lod !== 3 || ringIndex !== 0 || bay % 2 !== 0 || length < 3) continue;
            const balcony = panel === panels.loggia || panel === panels.terrace;
            const awning = building.family === 'comercio' && floor === 0;
            const sill = ['casa', 'historico'].includes(building.family);
            if (!balcony && !awning && !sill) continue;
            const position = (bay + 0.5) / bays;
            const width = Math.min(3.5, length / bays * 0.86);
            const extension = balcony ? 0.86 : awning ? 1.0 : 0.22;
            addFixture(position, (floor + (awning ? 0.79 : 0.18)) / floors, width, 0.19, extension, extension / 2);
            if (balcony) {
              addFixture(position, (floor + 0.36) / floors, width, 0.30, 0.11, extension - 0.05);
            }
          }
        }
      });
      if (lod === 3 && building.family === 'casa' && building.roof !== 'flat' && shape.wallTop < top && shape.faces.length) {
        const face = shape.faces[0];
        const position = [0, 1, 2].map((axis) => (face[0][axis] + face[1][axis] + face[2][axis]) / 3);
        fixtures.push(position[0], position[1] + 0.48, position[2], 0.66, 1.35, 0.55, 0);
      }
      if (lod === 3 && building.roof === 'flat' && width > 12 && depth > 12) {
        // Place rooftop equipment at the centroid of a tessellated face within the footprint.
        const face = shape.faces.find((vertices) => Math.min(...vertices.map((v, index) => Math.hypot(
          v[0] - vertices[(index + 1) % 3][0], v[2] - vertices[(index + 1) % 3][2],
        ))) > 6);
        if (face) fixtures.push((face[0][0] + face[1][0] + face[2][0]) / 3, top + 0.45,
          (face[0][2] + face[1][2] + face[2][2]) / 3, 1.1, 0.9, 1.1, 0);
      }
    }
    if (positions.length / 3 > vertexBudget) {
      positions.length = normals.length = colors.length = before;
      uvs.length = before / 3 * 2;
      fixtures.length = beforeFixtures;
      break;
    }
    if (positions.length > before) ids.push(building.id);
  }
  return {
    positions: Float32Array.from(positions), normals: Float32Array.from(normals),
    colors: Float32Array.from(colors), uvs: Float32Array.from(uvs),
    fixtures: Float32Array.from(fixtures), ids, millis: performance.now() - start,
  };
}
