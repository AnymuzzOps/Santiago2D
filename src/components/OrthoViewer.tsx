import { useEffect, useRef, useState } from 'react';
import { parseOrthoManifest, type OrthoManifest } from '../map/premium/ortho';

const home = { x: 0, y: 0, scale: 1 };
export function OrthoViewer({ url, onClose }: { url: string; onClose: () => void }) {
  const [manifest, setManifest] = useState<OrthoManifest>();
  const [unavailable, setUnavailable] = useState(false);
  const [camera, setCamera] = useState(home);
  const [fit, setFit] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  const activePointer = useRef<{ id: number; x: number; y: number } | null>(null);
  const zoom = (factor: number) => setCamera((current) => ({
    ...current, scale: Math.max(0.6, Math.min(5, current.scale * factor)),
  }));

  useEffect(() => {
    const abort = new AbortController();
    const location = new URL(url, document.baseURI).href;
    void fetch(location, { signal: abort.signal }).then(async (response) =>
      response.ok ? parseOrthoManifest(await response.json(), location) : undefined,
    ).then((data) => {
      if (abort.signal.aborted) return;
      if (data) setManifest(data);
      else setUnavailable(true);
    }).catch(() => {
      if (!abort.signal.aborted) setUnavailable(true);
    });
    return () => abort.abort();
  }, [url]);

  useEffect(() => {
    const target = viewport.current;
    if (!target || !manifest) return;
    const resize = new ResizeObserver(([entry]) => setFit(Math.min(
      entry.contentRect.width / (manifest.columns * 512), entry.contentRect.height / (manifest.rows * 512),
    )));
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12);
    };
    resize.observe(target);
    target.addEventListener('wheel', wheel, { passive: false });
    return () => {
      target.removeEventListener('wheel', wheel);
      resize.disconnect();
    };
  }, [manifest]);

  return (
    <section className="tile-panel" aria-label="Escena ortográfica de Providencia">
      <h2>Providencia · escena ortográfica</h2>
      <div className="tile-viewport ortho-viewport" ref={viewport}
        onPointerDown={(event) => {
          if (event.button !== 0 || activePointer.current !== null) return;
          activePointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const pointer = activePointer.current;
          if (!pointer || pointer.id !== event.pointerId) return;
          const movementX = event.clientX - pointer.x;
          const movementY = event.clientY - pointer.y;
          activePointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          setCamera((current) => ({
            ...current,
            x: Math.max(-1600, Math.min(1600, current.x + movementX)),
            y: Math.max(-1600, Math.min(1600, current.y + movementY)),
          }));
        }}
        onLostPointerCapture={() => { activePointer.current = null; }}
      >
        {manifest && (
          <div className="ortho-mosaic" style={{
            width: manifest.columns * 512, height: manifest.rows * 512,
            transform: `translate(calc(-50% + ${camera.x}px), calc(-50% + ${camera.y}px)) scale(${fit * camera.scale})`,
          }}>
            {manifest.tiles.map(({ x, y, url: tile }) => (
              <img key={tile} src={tile} alt="" draggable={false} loading="lazy" width={512} height={512}
                style={{ left: x * 512, top: y * 512 }} />
            ))}
          </div>
        )}
        {!manifest && <p className="tile-status" role="status">{unavailable ? 'Escena no disponible' : 'Cargando escena…'}</p>}
      </div>
      <div className="tile-controls">
        <button type="button" aria-label="Acercar escena" onClick={() => zoom(1.25)}>+</button>
        <button type="button" aria-label="Alejar escena" onClick={() => zoom(0.8)}>−</button>
        <button type="button" onClick={() => setCamera(home)}>Centrar</button>
        <button type="button" onClick={onClose}>Cerrar</button>
      </div>
    </section>
  );
}
