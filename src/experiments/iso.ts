import { labUrl, type Metrics, type Navigation } from './contracts';

export function startIsometric(canvas: HTMLCanvasElement, metrics: (value: Metrics) => void, fail: () => void) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D no disponible');
  const size = 256;
  const entries = new Map<string, ImageBitmap>();
  const pending = new Map<string, AbortController>();
  const failures = new Set<string>();
  let transferred = 0;
  let nav: Navigation = { x: 0, y: 0, zoom: 1 };
  let frame = 0;
  let disposed = false;
  const redraw = () => { if (!frame && !disposed) frame = requestAnimationFrame(draw); };

  function draw() {
    frame = 0;
    if (!ctx) return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#22282a';
    ctx.fillRect(0, 0, width, height);
    const span = Math.min(width, height) * nav.zoom;
    const left = width / 2 - (0.5 + nav.x) * span;
    const top = height / 2 - (0.5 + nav.y) * span;
    const zoom = Math.min(2, Math.max(0, Math.ceil(Math.log2(span * ratio / size))));
    const wanted = new Set<string>();
    let drawn = 0;
    for (let level = 0; level <= zoom; level++) {
      const side = 2 ** level;
      const tile = span / side;
      for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
        const dx = left + x * tile, dy = top + y * tile;
        if (dx >= width || dx + tile <= 0 || dy >= height || dy + tile <= 0) continue;
        const key = `${level}/${y * side + x}`;
        wanted.add(key);
        const image = entries.get(key);
        if (image) {
          entries.delete(key);
          entries.set(key, image);
          ctx.drawImage(image, dx, dy, tile + 0.2, tile + 0.2);
          drawn++;
        } else if (!pending.has(key) && !failures.has(key)) {
          if (pending.size >= 4) continue;
          const controller = new AbortController();
          pending.set(key, controller);
          void fetch(`${labUrl}iso/${key}.webp`, { signal: controller.signal }).then(async (response) => {
            if (!response.ok) throw new Error('Tesela no disponible');
            const bytes = await response.blob();
            transferred += bytes.size;
            const bitmap = await createImageBitmap(bytes);
            if (controller.signal.aborted) bitmap.close();
            else entries.set(key, bitmap);
          }).catch(() => {
            if (!controller.signal.aborted) { failures.add(key); fail(); }
          }).finally(() => { pending.delete(key); redraw(); });
        }
      }
    }
    for (const [key, controller] of pending) if (!wanted.has(key)) controller.abort();
    for (const [key, image] of entries) {
      if (entries.size <= 16) break;
      if (!wanted.has(key)) { image.close(); entries.delete(key); }
    }
    metrics({ residentBytes: entries.size * size * size * 4, transferredBytes: transferred, draws: drawn });
  }

  const resize = new ResizeObserver(redraw);
  resize.observe(canvas);
  redraw();
  return {
    update(next: Navigation) { nav = next; redraw(); },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      for (const controller of pending.values()) controller.abort();
      for (const bitmap of entries.values()) bitmap.close();
    },
  };
}
