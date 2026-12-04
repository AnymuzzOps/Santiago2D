import { useEffect, useRef, useState } from 'react';
import { presets } from './contracts';
import './lab.css';

export default function City() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<{ reset(zoom: number): void; dispose(): void } | null>(null);
  const [status, setStatus] = useState('Cargando sectores…');
  const params = new URLSearchParams(location.search);
  const preset = params.get('vista') as keyof typeof presets;
  const zoom = presets[preset] ?? 1;
  const comparison = params.get('comparar') === '1';
  useEffect(() => {
    const controller = new AbortController();
    const started = performance.now();
    void import('./city-engine').then(async ({ startCity }) => {
      if (controller.signal.aborted) return;
      const surface = canvas.current!;
      const view = await startCity(surface, controller.signal, zoom, comparison, (metrics) => {
        if (controller.signal.aborted) return;
        const status = metrics.exhausted ? 'Algunos sectores no están disponibles. Se muestra el nivel disponible.'
          : metrics.outside ? 'Límite de los datos disponibles' : metrics.complete ? 'Escena cargada'
            : metrics.buildingsReady ? 'Refinando sectores…' : 'Cargando sectores…';
        setStatus(status);
        surface.dispatchEvent(new CustomEvent('santiago-lab-metrics', {
          detail: { ...metrics, elapsedMs: performance.now() - started, mode: 'B6' },
        }));
      });
      if (controller.signal.aborted) view.dispose();
      else engine.current = view;
    }).catch(() => { if (!controller.signal.aborted) setStatus('No se pudo iniciar el motor urbano.'); });
    return () => {
      controller.abort();
      engine.current?.dispose();
      engine.current = null;
    };
  }, [zoom, comparison]);

  return <main className="engine-lab">
    <header><a href={import.meta.env.BASE_URL}>Santiago2D</a><h1>Providencia en 3D</h1></header>
    <nav aria-label="Motores"><a href="?motor=A">Teselas ortográficas</a><a href="?motor=B">B de referencia</a></nav>
    <canvas ref={canvas} tabIndex={0} aria-label="Escena de Providencia. Arrastra para desplazar, botón derecho para girar." />
    <div className="lab-controls">
      <button onClick={() => engine.current?.reset(1)}>Panorámica</button>
      <button onClick={() => engine.current?.reset(1.6)}>Intermedia</button>
      <button onClick={() => engine.current?.reset(2.5)}>Cercana</button>
    </div>
    <p role="status">{status}</p>
    <small><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors · ODbL</a> ·
      {' '}<a href="https://registry.opendata.aws/terrain-tiles/">Mapzen, USGS y NOAA</a> ·
      {' '}Modelo interpretativo de la Gran Torre, Santiago2D · CC BY 4.0.{!comparison && ' El horizonte usa alturas de terreno estimadas fuera del DEM del piloto.'}</small>
  </main>;
}
