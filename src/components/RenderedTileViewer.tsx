import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { renderedTilesConfig as config } from '../config/renderedTilesConfig';
import { loadTileImage, TileCache } from '../tiles/cache';
import { project, tileUrl, visibleTiles, zoomAt, type TileCamera } from '../tiles/coordinates';

const initialCamera = { ...project(...config.initialCenter), zoom: config.initialZoom };
const clampZoom = (zoom: number) => Math.min(config.maxZoom, Math.max(config.minZoom, zoom));
const clampWorld = (value: number) => Math.max(0, Math.min(1, value));

export function RenderedTileViewer() {
  const viewport = useRef<HTMLDivElement>(null);
  const sceneCanvas = useRef<HTMLCanvasElement>(null);
  const fxCanvas = useRef<HTMLCanvasElement>(null);
  const camera = useRef<TileCamera>(initialCamera);
  const schedule = useRef(() => {});
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [status, setStatus] = useState('Cargando tiles…');

  useEffect(() => {
    const surface = viewport.current!;
    const canvases = [sceneCanvas.current!, fxCanvas.current!];
    const controller = new AbortController();
    let frame = 0;
    const redraw = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const cache = new TileCache((url) => loadTileImage(url, controller.signal), redraw);
    const observer = new ResizeObserver(redraw);

    function draw() {
      frame = 0;
      const { clientWidth: width, clientHeight: height } = surface;
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const tiles = visibleTiles(camera.current, { width, height }, config.tileSize);
      let sceneReady = 0;
      let scenePending = false;

      config.layers.forEach((layer, index) => {
        const canvas = canvases[index];
        const pixelWidth = Math.round(width * ratio);
        const pixelHeight = Math.round(height * ratio);
        if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
        if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
        const context = canvas.getContext('2d');
        if (!context) return;
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.clearRect(0, 0, width, height);
        context.globalAlpha = layer.opacity;

        for (const tile of tiles) {
          const entry = cache.get(tileUrl(import.meta.env.BASE_URL, layer.id, tile.z, tile.x, tile.y));
          if (entry?.status === 'ready') {
            const left = Math.round(tile.left * ratio) / ratio;
            const top = Math.round(tile.top * ratio) / ratio;
            const right = Math.round((tile.left + tile.size) * ratio) / ratio;
            const bottom = Math.round((tile.top + tile.size) * ratio) / ratio;
            context.drawImage(entry.image, left, top, right - left, bottom - top);
            if (index === 0) sceneReady++;
          } else if (index === 0 && entry?.status !== 'missing') {
            scenePending = true;
          }
        }
      });
      setStatus(sceneReady === tiles.length ? '' : scenePending ? 'Cargando tiles…'
        : sceneReady ? 'Cobertura parcial' : 'Sin tiles en esta vista');
    }

    function handleWheel(event: WheelEvent) {
      event.preventDefault();
      const rect = surface.getBoundingClientRect();
      const offset = { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
      const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      camera.current = zoomAt(camera.current, clampZoom(camera.current.zoom - event.deltaY * multiplier / 450), offset, config.tileSize);
      redraw();
    }

    schedule.current = redraw;
    observer.observe(surface);
    surface.addEventListener('wheel', handleWheel, { passive: false });
    redraw();
    return () => {
      schedule.current = () => {};
      observer.disconnect();
      surface.removeEventListener('wheel', handleWheel);
      cancelAnimationFrame(frame);
      cache.dispose();
      controller.abort();
    };
  }, []);

  function pan(event: PointerEvent<HTMLDivElement>) {
    const pointer = drag.current;
    if (!pointer || pointer.id !== event.pointerId) return;
    const worldSize = config.tileSize * 2 ** camera.current.zoom;
    camera.current = {
      x: clampWorld(camera.current.x - (event.clientX - pointer.x) / worldSize),
      y: clampWorld(camera.current.y - (event.clientY - pointer.y) / worldSize),
      zoom: camera.current.zoom,
    };
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    schedule.current();
  }

  function updateZoom(delta: number) {
    camera.current = { ...camera.current, zoom: clampZoom(camera.current.zoom + delta) };
    schedule.current();
  }

  return (
    <section className="tile-panel" aria-labelledby="tiles-title">
      <h2 id="tiles-title">Escena WebP</h2>
      <div
        className="tile-viewport"
        ref={viewport}
        onPointerDown={(event) => {
          if (drag.current || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerMove={pan}
        onLostPointerCapture={(event) => {
          if (drag.current?.id === event.pointerId) drag.current = null;
        }}
      >
        <canvas ref={sceneCanvas} aria-hidden="true" />
        <canvas ref={fxCanvas} aria-hidden="true" />
        {status && <span className="tile-status" role="status">{status}</span>}
      </div>
      <div className="tile-controls" role="group" aria-label="Navegación del visor WebP">
        <button aria-label="Acercar escena" onClick={() => updateZoom(1)}>+</button>
        <button aria-label="Alejar escena" onClick={() => updateZoom(-1)}>−</button>
        <button onClick={() => { camera.current = initialCamera; schedule.current(); }}>Centrar</button>
      </div>
    </section>
  );
}
