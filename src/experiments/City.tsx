import { useEffect, useRef, useState } from 'react';
import { presets } from './contracts';
import { staging, type LoadState, type Quality } from './city-streaming';
import type { startCity } from './city-engine';
import './lab.css';

const initial: LoadState = { steps: staging.map(() => false), loaded: 0, total: 0 };
const options: [Quality, string][] = [['auto', 'Automático'], ['bajo', 'Bajo'], ['medio', 'Medio'], ['alto', 'Alto'], ['ultra', 'Ultra']];

export default function City() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Awaited<ReturnType<typeof startCity>> | null>(null);
  const [status, setStatus] = useState('Cargando sectores…');
  const [load, setLoad] = useState(initial);
  const [attempt, retry] = useState(0);
  const [busy, setBusy] = useState(true);
  const [params] = useState(() => new URLSearchParams(location.search));
  const optimized = params.get('motor') === 'B61';
  const requested = params.get('calidad');
  const [quality, setQuality] = useState<Quality>(options.find(([key]) => key === requested)?.[0] ?? 'auto');
  const qualityRef = useRef(quality);
  const zoom = presets[params.get('vista') as keyof typeof presets] ?? 1;
  const comparison = params.get('comparar') === '1';
  const ready = !optimized || load.steps[6];
  const statusRef = useRef('');
  useEffect(() => {
    const controller = new AbortController();
    const started = performance.now();
    let previousLoad = '';
    const deadline = optimized ? window.setTimeout(() => setBusy(false), 25_000) : 0;
    setLoad(initial);
    setBusy(true);
    const worker = optimized && params.get('cache') !== '0' ? navigator.serviceWorker : undefined;
    const cache = worker ? worker.register(`${import.meta.env.BASE_URL}b61-cache.js`)
      .then(() => new Promise<void>((resolve) => {
        if (worker.controller || controller.signal.aborted) resolve();
        else {
          worker.addEventListener('controllerchange', () => resolve(), { once: true, signal: controller.signal });
        }
      })).catch(() => undefined) : Promise.resolve();
    // Start module downloads in parallel with worker activation.
    const module = import('./city-engine');
    let cacheTimer = 0;
    const cacheDeadline = new Promise<void>((resolve) => { cacheTimer = window.setTimeout(resolve, 1200); });
    void Promise.all([module, Promise.race([cache, cacheDeadline])]).then(async ([{ startCity }]) => {
      window.clearTimeout(cacheTimer);
      if (controller.signal.aborted) return;
      const surface = canvas.current!;
      const view = await startCity(surface, controller.signal, zoom, comparison, (metrics) => {
        if (controller.signal.aborted) return;
        const next = metrics.exhausted ? 'Algunos sectores no están disponibles. Se muestra el nivel disponible.'
          : metrics.outside ? 'Límite de los datos disponibles' : metrics.complete ? 'Escena cargada'
            : metrics.buildingsReady ? 'Refinando sectores…' : 'Cargando sectores…';
        if (statusRef.current !== next) { statusRef.current = next; setStatus(next); }
        surface.dispatchEvent(new CustomEvent('santiago-lab-metrics', {
          bubbles: optimized, detail: { ...metrics, elapsedMs: performance.now() - started, mode: optimized ? 'B61' : 'B6' },
        }));
      }, optimized ? {
        quality: qualityRef.current,
        margin: Math.max(0, Math.min(400, Number(params.get('margen') ?? 120) || 0)),
        update(next) {
          if (controller.signal.aborted) return;
          const signature = JSON.stringify(next);
          if (signature !== previousLoad) {
            previousLoad = signature;
            setLoad(next);
          }
        },
      } : undefined);
      if (controller.signal.aborted) view.dispose();
      else engine.current = view;
    }).catch(() => {
      if (controller.signal.aborted) return;
      setBusy(false);
      if (optimized) setLoad({ ...initial, warning: 'No se pudo iniciar el motor urbano.' });
      else setStatus('No se pudo iniciar el motor urbano.');
    });
    return () => {
      controller.abort();
      clearTimeout(deadline);
      clearTimeout(cacheTimer);
      engine.current?.dispose();
      engine.current = null;
    };
  }, [zoom, comparison, optimized, attempt, params]);

  const completed = load.steps.filter(Boolean).length;
  const stage = staging[load.steps.indexOf(false)] ?? staging[6];
  const warning = load.warning ?? (!busy && !ready ? 'La preparación excedió el tiempo disponible.' : undefined);
  return <main className="engine-lab">
    <header><a href={import.meta.env.BASE_URL}>Santiago2D</a><h1>Providencia en 3D</h1></header>
    <nav aria-label="Motores"><a href="?motor=A">Teselas ortográficas</a><a href="?motor=B">B de referencia</a>
      {optimized && <a href="?motor=B6">B6</a>}</nav>
    <div className="city-stage">
      <canvas key={attempt} ref={canvas} inert={!ready} tabIndex={0}
        aria-label="Escena de Providencia. Arrastra para desplazar, botón derecho para girar." />
      {optimized && <section className={`city-loading${ready ? ' is-ready' : ''}`} aria-hidden={ready} inert={ready}>
        <div className="city-loading-copy">
          <h2>Santiago2D</h2>
          <p aria-live="polite">{warning ?? stage}</p>
          <div className="city-load-progress"><progress max={staging.length} value={completed} aria-label="Etapas completadas" />
            <span>{Math.round(completed / staging.length * 100)} %</span></div>
          <small>{load.total > 0 && `${load.loaded} de ${load.total} sectores iniciales o recursos de horizonte`}</small>
          {warning && !ready && <div className="lab-controls">
            <button onClick={() => retry(attempt + 1)}>Reintentar</button>
            <button onClick={() => {
              if (!engine.current?.reduce()) setLoad({ ...load, warning: 'El terreno debe estar disponible para entrar.' });
              else { setQuality('bajo'); qualityRef.current = 'bajo'; engine.current.setQuality('bajo'); }
            }}>Entrar en bajo</button>
          </div>}
        </div>
      </section>}
    </div>
    <div className="lab-controls" inert={!ready}>
      <button onClick={() => engine.current?.reset(1)}>Panorámica</button>
      <button onClick={() => engine.current?.reset(1.6)}>Intermedia</button>
      <button onClick={() => engine.current?.reset(2.5)}>Cercana</button>
      {optimized && <label>Calidad <select value={quality} onChange={(event) => {
        const next = event.target.value as Quality;
        qualityRef.current = next;
        setQuality(next);
        engine.current?.setQuality(next);
      }}>{options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
    </div>
    <p role="status">{load.reduced ? 'Modo de recuperación con cobertura básica. ' : ''}{status}</p>
    <small><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors · ODbL</a> ·
      {' '}<a href="https://registry.opendata.aws/terrain-tiles/">Mapzen, USGS y NOAA</a> ·
      {' '}Modelo interpretativo de la Gran Torre, Santiago2D · CC BY 4.0.{!comparison && ' El horizonte usa alturas de terreno estimadas fuera del DEM del piloto.'}</small>
  </main>;
}
