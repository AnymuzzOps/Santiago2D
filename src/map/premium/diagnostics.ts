import type { Bounds } from './district.ts';

export type PremiumDiagnostics = {
  source: 'osm' | 'vector';
  loading: 'sin configurar' | 'cargando' | 'disponible' | 'error';
  footprints: number;
  detailed: number;
  discarded: number | null;
  coverage: Bounds | null;
  lod: number;
  exclusive: boolean;
  error: string | null;
};

export function diagnosticsRequested(search: string) {
  return new URLSearchParams(search).get('diagnostico') === 'premium';
}

export const diagnosticsEnabled = typeof window !== 'undefined' && diagnosticsRequested(window.location.search);
export const initialDiagnostics: PremiumDiagnostics = {
  source: 'vector', loading: 'sin configurar', footprints: 0, detailed: 0, discarded: null,
  coverage: null, lod: 0, exclusive: false, error: null,
};
