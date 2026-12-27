import { driveKeys } from './drive-car';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { presets } from './contracts';
import type { LoadState, Quality } from './city-streaming';
import type { startCity } from './city-engine';
import './lab.css';
import './next-city.css';

type View = Awaited<ReturnType<typeof startCity>>;
type Metrics = Parameters<Parameters<typeof startCity>[4]>[0];
type Preset = keyof typeof presets;

const staging = ['Iniciando el motor', 'Preparando materiales', 'Cargando terreno y calles',
  'Cargando edificios', 'Preparando vegetación', 'Primer fotograma', 'Ciudad lista'];
const initial: LoadState = { steps: staging.map(() => false), loaded: 0, total: 0 };
const qualities: [Quality, string][] = [
  ['auto', 'Automática'], ['bajo', 'Baja'], ['medio', 'Media'], ['alto', 'Alta'], ['ultra', 'Ultra'],
];
const views: [Preset, string][] = [
  ['panoramica', 'Panorámica'], ['intermedia', 'Barrio'], ['cercana', 'Cercana'],
];
const experiments = ['no-contact', 'no-trees', 'half-resolution', 'coarse', 'legacy-material'] as const;
const number = new Intl.NumberFormat('es-CL');
const time = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 });

function CreditLink({ children, ...props }: ComponentProps<'a'>) {
  return <a {...props} target="_blank" rel="noreferrer">{children}</a>;
}

function NextDiagnostics({ metrics, samples }: { metrics?: Metrics; samples: number[] }) {
  const intervals = [...samples].sort((a, b) => a - b);
  const p50 = intervals[Math.ceil(intervals.length * 0.5) - 1];
  const p95 = intervals[Math.ceil(intervals.length * 0.95) - 1];
  const fps = samples.length > 3 ? Math.round(1000 * samples.length / samples.reduce((sum, ms) => sum + ms, 0)) : null;
  return <aside className="next-city-diagnostics" aria-label="Diagnóstico de renderizado">
    <dl>
      <div><dt>FPS al actualizar</dt><dd>{fps ?? 'En reposo'}</dd></div>
      <div><dt>Fotograma p50 / p95</dt><dd>{fps ? time.format(p50) + ' / ' + time.format(p95) + ' ms' : '—'}</dd></div>
      <div><dt>Draw calls</dt><dd>{metrics ? number.format(metrics.drawings) : '—'}</dd></div>
      <div><dt>Triángulos</dt><dd>{metrics ? number.format(metrics.triangles) : '—'}</dd></div>
      <div><dt>Memoria estimada</dt><dd>{metrics ? time.format(metrics.residentBytes / 1048576) + ' MiB' : '—'}</dd></div>
      <div><dt>Sectores activos</dt><dd>{metrics ? number.format(metrics.visibleSectors) : '—'}</dd></div>
    </dl>
  </aside>;
}

export default function NextCity() {
  const [params] = useState(() => new URLSearchParams(location.search));
  const [quality, setQuality] = useState<Quality>(qualities.find(([value]) => value === params.get('calidad'))?.[0] ?? 'auto');
  const [diagnostics, showDiagnostics] = useState(() => params.get('diagnostico') === '1');
  const [load, setLoad] = useState(initial);
  const [ready, setReady] = useState(false);
  const [attempt, retry] = useState(0);
  const [status, setStatus] = useState('');
  const [diagnosticView, setDiagnosticView] = useState<{ metrics?: Metrics; samples: number[] }>({ samples: [] });
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<View | null>(null);
  const qualityRef = useRef(quality);
  const latest = useRef<{ metrics?: Metrics; samples: number[]; frame: number }>({ samples: [], frame: 0 });
  const driveMode = params.get('motor') === 'B8';
  const [driving, setDriving] = useState(false);
  const [speed, setSpeed] = useState(0);
  useEffect(() => {
    if (!driving) return;
    const onKey = (event: KeyboardEvent) => {
      const key = driveKeys[event.code];
      if (!key || (event.type === 'keydown' && event.target instanceof HTMLSelectElement)) return;
      event.preventDefault();
      engine.current?.driveInput(key, event.type === 'keydown');
    };
    const clear = () => Object.values(driveKeys).forEach((key) => engine.current?.driveInput(key, false));
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', clear);
    return () => {
      clear();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', clear);
    };
  }, [driving]);
  const comparison = params.get('comparar') === '1';
  const requestedZoom = presets[params.get('vista') as Preset] ?? 1;
  const isolate = experiments.find((value) => value === params.get('aislar'));

  useEffect(() => {
    if (!diagnostics) return;
    function refresh() {
      const { metrics, samples, frame } = latest.current;
      setDiagnosticView({ metrics, samples: performance.now() - frame > 550 ? [] : samples.slice() });
    }
    refresh();
    const interval = window.setInterval(refresh, 400);
    return () => window.clearInterval(interval);
  }, [diagnostics]);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const controller = new AbortController();
    const started = performance.now();
    let previousLoad = '';
    let previousStatus = '';
    let unlocked = false;
    setReady(false);
    setLoad(initial);
    setStatus('');
    latest.current = { samples: [], frame: 0 };

    const worker = import.meta.env.PROD && params.get('cache') !== '0' ? navigator.serviceWorker : undefined;
    const activating = worker ? worker.register(import.meta.env.BASE_URL + 'b61-cache.js')
      .then(() => new Promise<void>((resolve) => {
        if (worker.controller || controller.signal.aborted) resolve();
        else worker.addEventListener('controllerchange', () => resolve(), { once: true, signal: controller.signal });
      })).catch(() => undefined) : Promise.resolve();
    let cacheTimer = 0;
    const budget = new Promise<void>((resolve) => { cacheTimer = window.setTimeout(resolve, 400); });

    const timeout = window.setTimeout(() => {
      if (!unlocked) setLoad((previous) => ({
        ...previous, warning: previous.warning ?? 'La escena tardó más de lo previsto.',
      }));
    }, 25_000);

    void Promise.all([import('./city-engine'), Promise.race([activating, budget])]).then(async ([{ startCity }]) => {
      window.clearTimeout(cacheTimer);
      if (controller.signal.aborted) return;
      const view = await startCity(surface, controller.signal, requestedZoom, comparison, (metrics) => {
        if (controller.signal.aborted) return;
        if (metrics.driving) setSpeed(Math.round(Math.abs(metrics.driving.speed) * 3.6));
        const frame = performance.now();
        const history = latest.current;
        const elapsed = frame - history.frame;
        if (metrics.renderedFrames !== history.metrics?.renderedFrames) {
          if (history.frame > 0 && elapsed <= 320) {
            history.samples.push(elapsed);
            if (history.samples.length > 60) history.samples.shift();
          } else history.samples.length = 0;
          history.frame = frame;
        }
        history.metrics = metrics;
        const nextStatus = metrics.outside ? 'Límite de la cobertura publicada'
          : metrics.exhausted ? 'Algunos sectores se muestran con el detalle disponible'
            : !metrics.complete ? 'Cargando detalle adicional…' : '';
        if (nextStatus !== previousStatus) {
          previousStatus = nextStatus;
          setStatus(nextStatus);
        }
        if (!unlocked && (metrics.prepMs ?? 0) > 0) {
          unlocked = true;
          window.clearTimeout(timeout);
          setReady(true);
        }
        surface.dispatchEvent(new CustomEvent('santiago-lab-metrics', {
          bubbles: true, detail: { ...metrics, mode: driveMode ? 'B8' : 'B7', elapsedMs: frame - started },
        }));
      }, {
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
        next: { isolate, drive: driveMode },
      });
      if (controller.signal.aborted) view.dispose();
      else engine.current = view;
    }).catch(() => {
      if (controller.signal.aborted) return;
      window.clearTimeout(timeout);
      setLoad({ ...initial, warning: 'No se pudo iniciar Santiago Next.' });
    });

    return () => {
      controller.abort();
      window.clearTimeout(cacheTimer);
      window.clearTimeout(timeout);
      engine.current?.dispose();
      engine.current = null;
    };
  }, [attempt, comparison, driveMode, isolate, params, requestedZoom]);

  const progress = load.steps.filter(Boolean).length;
  const stage = staging[load.steps.indexOf(false)] ?? staging[6];

  function selectQuality(value: Quality) {
    qualityRef.current = value;
    setQuality(value);
    engine.current?.setQuality(value);
  }

  return <main className={'next-city' + (comparison ? ' engine-lab next-city-comparison' : '')}>
    <header className="next-city-head">
      <div>
        <a className="next-city-home" href={import.meta.env.BASE_URL}>Santiago2D</a>
        <h1>{driveMode ? 'Santiago Drive' : 'Santiago Next'}</h1>
      </div>
        {driveMode && ready && <button onClick={() => {
          if (engine.current?.setDriving(!driving)) setDriving(!driving);
        }}>{driving ? 'Volver al mapa' : 'Conducir'}</button>}
      <details className="next-city-engines">
        <summary>Motores</summary>
        <nav aria-label="Motores">
          <a href={import.meta.env.BASE_URL}>Mapa original</a>
          <a href="?motor=A">Motor A</a>
          <a href="?motor=B">Motor B</a>
          <a href="?motor=B6">Motor B6</a>
          <a href="?motor=B61">Motor B61</a>
        </nav>
      </details>
    </header>
    <div className="next-city-stage">
      <canvas key={attempt} ref={canvas} inert={!ready} tabIndex={0} aria-label="Mapa 3D. Arrastra para mover y usa el botón derecho para girar la cámara." />
      <section className="next-city-loading" hidden={ready} aria-label="Preparación del mapa">
        <div className="next-city-loading-card">
          <span className="next-city-river" aria-hidden="true" />
          <p className="next-city-loading-title">{driveMode ? 'Santiago Drive' : 'Santiago Next'}</p>
          <p className="next-city-stage-label" role="status">{load.warning ?? stage}</p>
          <div className="next-city-progress">
            <progress value={progress} max={staging.length} aria-label="Etapas completadas" />
            <span>{Math.round(100 * progress / staging.length)} %</span>
          </div>
          {load.total > 0 && <small>{load.loaded} de {load.total} recursos iniciales</small>}
          {load.warning && <div className="next-city-actions">
            <button onClick={() => retry((value) => value + 1)}>Reintentar</button>
            <button onClick={() => {
              if (engine.current?.reduce()) selectQuality('bajo');
              else setLoad((current) => ({ ...current, warning: 'Se necesita el terreno para entrar.' }));
            }}>Entrar en baja</button>
          </div>}
        </div>
      </section>
    </div>
    <div className="next-city-controls" inert={!ready}>
      <div className="next-city-views" aria-label="Encuadres de cámara">
        {!driving && views.map(([id, title]) => <button key={id} onClick={() => engine.current?.reset(presets[id])}>{title}</button>)}
      </div>
      <div className="next-city-options">
        <label>Calidad <select value={quality} onChange={(event) => selectQuality(event.target.value as Quality)}>
          {qualities.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <button onClick={() => showDiagnostics(!diagnostics)} aria-pressed={diagnostics}>Diagnóstico</button>
      </div>
    </div>
    {driving && <div className="drive-hud">
      <output>{speed} km/h</output>
      <span>WASD o flechas</span>
      <div className="drive-touch" aria-label="Controles táctiles">
        {([['left','Girar a la izquierda','←'], ['right','Girar a la derecha','→'],
          ['back','Frenar o retroceder','↓'], ['forward','Acelerar','↑']]).map(([key, label, symbol]) =>
          <button key={key} aria-label={label}
            onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); engine.current?.driveInput(key, true); }}
            onLostPointerCapture={() => engine.current?.driveInput(key, false)}
            onPointerUp={() => engine.current?.driveInput(key, false)}
            onPointerCancel={() => engine.current?.driveInput(key, false)}>{symbol}</button>)}
      </div>
    </div>}
    {ready && diagnostics && <NextDiagnostics {...diagnosticView} />}
    <footer className="next-city-credits">
      {ready && (status || load.reduced) && <span className="next-city-status" role="status">
        {load.reduced ? 'Mostrando cobertura básica. ' : ''}{status}
      </span>}
      <span><CreditLink href="https://www.openstreetmap.org/copyright">© OpenStreetMap</CreditLink> ·
        {' '}<CreditLink href="https://registry.opendata.aws/terrain-tiles/">Mapzen, USGS y NOAA</CreditLink> ·
        {' '}Gran Torre CC BY 4.0</span>
      <span>Huellas OSM verificadas. Arquitectura interpretada y cotas estimadas fuera del DEM.</span>
    </footer>
  </main>;
}
