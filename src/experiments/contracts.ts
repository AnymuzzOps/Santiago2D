export type Chunk = {
  cell: string;
  name: string;
  bounds: [[number, number, number], [number, number, number]];
  decodedBytes: number;
  transferBytes: number;
  triangles: number;
};
export type Lab = {
  count: number;
  center: [number, number];
  origin: [number, number];
  scale: number;
  targetHeight: number;
  available: { terrain: boolean; transport: boolean; vegetation: boolean };
  low: Chunk[];
  high: Chunk[];
};
export type Navigation = { x: number; y: number; zoom: number };
export type Metrics = { residentBytes: number; transferredBytes: number; draws: number; triangles?: number; buildingsReady?: boolean; complete?: boolean; decodeMs?: number; geometryResidentBytes?: number };
export const labUrl = `${import.meta.env.BASE_URL}experimentos/providencia/`;
export const presets = { panoramica: 1, intermedia: 1.6, cercana: 2.5 };
