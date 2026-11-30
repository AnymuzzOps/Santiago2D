import { ShapeUtils, Vector2 } from 'three';
import type { Point, Roof } from './footprints.ts';

export type Vertex = [number, number, number];

function planarTriangles(rings: Point[][], elevation: (point: Point) => number): Vertex[][] {
  const contour = rings[0].map(([x, z]) => new Vector2(x, z));
  const holes = rings.slice(1).map((ring) => ring.map(([x, z]) => new Vector2(x, z)));
  const vertices = rings.flat();
  return ShapeUtils.triangulateShape(contour, holes).map((face) => face.map((index) => {
    const point = vertices[index];
    return [point[0], elevation(point), point[1]];
  }));
}

export function roofSurface(rings: Point[][], shape: Roof, top: number, rise: number, orientation?: number) {
  let corners = rings[0];
  const [p, q, r] = corners;
  const dot = (q[0] - p[0]) * (r[0] - q[0]) + (q[1] - p[1]) * (r[1] - q[1]);
  const span = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const rectangular = rings.length === 1 && corners.length === 4
    && Math.abs(dot) < span(p, q) * span(q, r) * 0.03
    && Math.abs(p[0] + r[0] - q[0] - corners[3][0]) + Math.abs(p[1] + r[1] - q[1] - corners[3][1]) < 0.65;

  if (shape === 'skillion' || shape === 'shed') {
    const angle = orientation ?? Math.atan2(q[1] - p[1], q[0] - p[0]) + Math.PI / 2;
    const facing = ([x, y]: Point) => (x - p[0]) * Math.cos(angle) + (y - p[1]) * Math.sin(angle);
    const edges = corners.map(facing);
    const low = Math.min(...edges);
    const width = Math.max(...edges) - low;
    const eaves = (point: Point) => top - rise + rise * (facing(point) - low) / Math.max(0.001, width);
    return { faces: planarTriangles(rings, eaves), eaves, wallTop: top - rise };
  }

  if (!rectangular || shape === 'flat' || rise < 0.05) {
    const eaves = () => top;
    return { faces: planarTriangles(rings, eaves), eaves, wallTop: top };
  }

  if (orientation === undefined ? span(p, q) < span(q, r)
    : Math.abs(Math.cos(orientation - Math.atan2(q[1] - p[1], q[0] - p[0]))) < Math.SQRT1_2) {
    corners = [...corners.slice(1), corners[0]];
  }
  const [a, b, c, d] = corners;
  const wallTop = top - rise;
  const at = ([x, z]: Point, y: number): Vertex => [x, y, z];
  const mix = (u: Point, v: Point, t: number): Point => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t];
  const offset = shape === 'pyramidal' ? 0.5 : shape === 'hipped' ? Math.min(0.48, span(a,d) / (2 * span(a,b))) : 0;
  const first = at(mix(mix(a, d, 0.5), mix(b, c, 0.5), offset), top);
  const last = at(mix(mix(b, c, 0.5), mix(a, d, 0.5), offset), top);
  const [va, vb, vc, vd] = corners.map((point) => at(point, wallTop));
  const faces = [
    [va, vb, last], [va, last, first], [vd, first, last], [vd, last, vc],
    [va, first, vd], [vb, vc, last],
  ];
  const walls = shape === 'gabled' ? [[va, first, vd], [vb, vc, last]] : [];
  return { faces: walls.length ? faces.slice(0, 4) : faces, eaves: () => wallTop, wallTop, walls };
}
