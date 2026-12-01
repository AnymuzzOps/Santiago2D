import { useEffect, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { initialDiagnostics, type PremiumDiagnostics as State } from '../map/premium/diagnostics';
import { premiumSource } from '../map/premium/district';
import { terrainSourceId } from '../map/terrain';

export function PremiumDiagnostics({ map, endpoint, mapError, demEnabled, demError }: {
  map: MapLibreMap | null; endpoint: string; mapError: boolean; demEnabled: boolean; demError: boolean;
}) {
  const [state, setState] = useState(initialDiagnostics);
  const [vectorReady, setVectorReady] = useState(false);
  const [demReady, setDemReady] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => {
    if (!map) return;
    const root = map.getContainer();
    const update = (event: Event) => setState((event as CustomEvent<State>).detail);
    const source = (event: { sourceId?: string; tile?: { state?: string; dem?: unknown } }) => {
      if (event.sourceId === 'santiago' && event.tile?.state === 'loaded') setVectorReady(true);
      if (event.sourceId === terrainSourceId && event.tile?.dem) setDemReady(true);
    };
    const error = (event: unknown) => {
      const id = (event as { sourceId?: string }).sourceId;
      const label = id === 'santiago' ? 'Error de cartografía'
        : id === terrainSourceId ? 'Error de elevación'
        : id === premiumSource ? 'Error en la fuente OSM' : 'Error de MapLibre';
      setErrors((previous) => previous.includes(label) ? previous : [...previous, label]);
    };
    root.addEventListener('santiago-premium-diagnostics', update);
    map.on('sourcedata', source);
    map.on('error', error);
    return () => {
      root.removeEventListener('santiago-premium-diagnostics', update);
      map.off('sourcedata', source);
      map.off('error', error);
    };
  }, [map]);
  useEffect(() => {
    if (!demEnabled) setDemReady(false);
  }, [demEnabled]);

  const problems = [...new Set([...errors, ...(state.error ? [state.error] : []),
    ...(mapError ? ['Cartografía no disponible'] : []), ...(demError ? ['Relieve no disponible'] : [])])];
  const dem = demError ? 'error' : !demEnabled ? 'desactivado' : demReady ? 'activo' : 'cargando';
  return (
    <aside className="premium-diagnostics" aria-label="Diagnóstico premium" data-source={state.source}
      data-buildings={state.detailed} data-footprints={state.footprints} data-exclusive={state.exclusive}
      data-dem={dem} data-vector={map && vectorReady ? 'activa' : 'pendiente'}
    >
      <strong>Diagnóstico premium</strong>
      <dl>
        <dt>Cartografía</dt><dd>{map ? `${endpoint} · ${vectorReady ? 'activa' : 'cargando'}` : 'Maqueta local'}</dd>
        <dt>Edificios</dt><dd>{state.source === 'osm' ? 'OpenStreetMap' : 'Proveedor vectorial'} · OSM {state.loading}</dd>
        <dt>Huellas OSM cargadas</dt><dd>{state.footprints}</dd>
        <dt>Detalle en pantalla</dt><dd>{state.detailed}</dd>
        <dt>Descartados por geometría</dt><dd>{state.discarded ?? '—'}</dd>
        <dt>Cobertura</dt><dd>{state.coverage
          ? `${state.coverage.west}, ${state.coverage.south} / ${state.coverage.east}, ${state.coverage.north}` : '—'}</dd>
        <dt>DEM</dt><dd>{dem}</dd>
        <dt>LOD</dt><dd>{state.lod}</dd>
        <dt>Errores de carga</dt><dd>{problems.length ? problems.join(' · ') : 'Ninguno registrado'}</dd>
      </dl>
    </aside>
  );
}
