import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { labUrl, presets, type Lab, type Metrics, type Navigation } from './contracts';
import './lab.css';

type Engine = { update(view: Navigation): void; dispose(): void };
const params = new URLSearchParams(location.search);
const mode = params.get('motor') === 'A' ? 'A' : 'B';
const preset = params.get('vista');
const initialZoom = preset && Object.hasOwn(presets, preset) ? presets[preset as keyof typeof presets] : 1;

export default function EngineLab() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Engine | null>(null);
  const nav = useRef<Navigation>({ x: 0, y: 0, zoom: initialZoom });
  const gesture = useRef<{ id: number; x: number; y: number } | null>(null);
  const [lab, setLab] = useState<Lab | null>(null);
  const [stats, setStats] = useState<Metrics | null>(null);
  const [failed, setFailed] = useState(false);

  function update(view: Navigation) {
    nav.current = { x: Math.min(0.48, Math.max(-0.48, view.x)), y: Math.min(0.48, Math.max(-0.48, view.y)),
      zoom: Math.min(3.2, Math.max(0.65, view.zoom)) };
    engine.current?.update(nav.current);
  }

  useEffect(() => {
    const surface = canvas.current!;
    const controller = new AbortController();
    const now = performance.now();
    const report = (value: Metrics) => {
      setStats(value);
      surface.dispatchEvent(new CustomEvent('santiago-lab-metrics', {
        detail: { ...value, elapsedMs: performance.now() - now, mode },
      }));
    };
    const fail = () => { if (!controller.signal.aborted) setFailed(true); };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      update({ ...nav.current, zoom: nav.current.zoom * Math.exp(-event.deltaY / 600) });
    };
    surface.addEventListener('wheel', wheel, { passive: false });
    void fetch(labUrl + 'lab.json', { signal: controller.signal }).then((response) => {
      if (!response.ok) throw new Error('Manifest del piloto no disponible');
      return response.json() as Promise<Lab>;
    }).then(async (manifest) => {
      const implementation = mode === 'A' ? await import('./iso') : await import('./realtime');
      if (controller.signal.aborted) return;
      setLab(manifest);
      engine.current = 'startIsometric' in implementation
        ? implementation.startIsometric(surface, report, fail)
        : implementation.startRealtime(surface, manifest, report, fail);
      engine.current.update(nav.current);
    }).catch(fail);
    return () => {
      controller.abort();
      surface.removeEventListener('wheel', wheel);
      engine.current?.dispose();
      engine.current = null;
    };
  }, []);

  function pan(event: PointerEvent<HTMLCanvasElement>) {
    const previous = gesture.current;
    if (!previous || previous.id !== event.pointerId) return;
    const scale = Math.min(event.currentTarget.clientWidth, event.currentTarget.clientHeight) * nav.current.zoom;
    update({ ...nav.current, x: nav.current.x - (event.clientX - previous.x) / scale,
      y: nav.current.y - (event.clientY - previous.y) / scale });
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }

  return <main className="engine-lab">
    <header><a href={import.meta.env.BASE_URL}>Santiago2D</a> <h1>{mode === 'A' ? 'Providencia prerenderizada' : 'Providencia con sectores 3D'}</h1></header>
    <nav aria-label="Motores">
      <a href="?motor=A">Teselas ortográficas</a><a href="?motor=B">GLB en tiempo real</a>
    </nav>
    <canvas ref={canvas} tabIndex={0} aria-label="Escena de Providencia"
      onPointerDown={(event) => {
        if (event.button !== 0 || gesture.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      }} onPointerMove={pan} onLostPointerCapture={() => { gesture.current = null; }}
      onKeyDown={(event) => {
        const offsets: Record<string, [number, number]> = { ArrowLeft: [-0.04, 0], ArrowRight: [0.04, 0],
          ArrowUp: [0, -0.04], ArrowDown: [0, 0.04] };
        const offset = offsets[event.key];
        if (!offset) return;
        event.preventDefault();
        update({ ...nav.current, x: nav.current.x + offset[0], y: nav.current.y + offset[1] });
      }} />
    <div className="lab-controls">
      {Object.entries(presets).map(([name, zoom]) => <button key={name}
        onClick={() => update({ x: 0, y: 0, zoom })}>{name === 'panoramica' ? 'Panorámica' : name === 'intermedia' ? 'Intermedia' : 'Cercana'}</button>)}
      <button onClick={() => update({ ...nav.current, zoom: nav.current.zoom / 1.22 })} aria-label="Alejar">−</button>
      <button onClick={() => update({ ...nav.current, zoom: nav.current.zoom * 1.22 })} aria-label="Acercar">+</button>
    </div>
    <p role="status">{failed ? 'Hay recursos no disponibles.' : !stats ? 'Cargando escena…' : null}
      {lab && <> {lab.count} huellas del recorte · {lab.available.terrain ? 'Relieve Mapzen' : 'Plano de referencia sin DEM'}
        {' · '}{lab.available.transport ? 'Cartografía de vías OSM' : 'Contexto vial pendiente'}.</>}</p>
    <small><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors · ODbL</a>
      {' · '}Fachadas y acabados estimados.{lab?.available.terrain && <> · <a href="https://registry.opendata.aws/terrain-tiles/">Mapzen Terrain Tiles, créditos de elevación</a></>}</small>
  </main>;
}
