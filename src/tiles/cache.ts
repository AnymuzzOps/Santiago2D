type Entry<T> =
  | { status: 'loading' }
  | { status: 'missing'; retryAt: number }
  | { status: 'ready'; image: T };

export class TileCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private active = 0;
  private disposed = false;

  constructor(
    private readonly load: (url: string) => Promise<T>,
    private readonly changed: () => void,
    private readonly capacity = 64,
    private readonly concurrency = 8,
    private readonly retryDelay = 30_000,
  ) {}

  get(url: string): Entry<T> | undefined {
    if (this.disposed) return;
    const entry = this.entries.get(url);
    if (entry && (entry.status !== 'missing' || entry.retryAt > Date.now())) {
      if (entry.status !== 'loading') {
        this.entries.delete(url);
        this.entries.set(url, entry);
      }
      return entry;
    }
    if (this.active >= this.concurrency) return;

    this.active++;
    this.entries.set(url, { status: 'loading' });
    void this.load(url).then(
      (image) => this.settle(url, { status: 'ready', image }),
      () => this.settle(url, { status: 'missing', retryAt: Date.now() + this.retryDelay }),
    );
    return { status: 'loading' };
  }

  private settle(url: string, entry: Entry<T>) {
    this.active--;
    if (this.disposed) return;
    this.entries.delete(url);
    this.entries.set(url, entry);
    for (const [key, current] of this.entries) {
      if (this.entries.size - this.active <= this.capacity) break;
      if (current.status !== 'loading') this.entries.delete(key);
    }
    this.changed();
  }

  dispose() {
    this.disposed = true;
    this.entries.clear();
  }
}

export async function loadTileImage(url: string, signal: AbortSignal): Promise<HTMLImageElement> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Tile HTTP ${response.status}`);
  const blob = await response.blob();
  const image = new Image();
  const objectUrl = URL.createObjectURL(blob);
  try {
    image.src = objectUrl;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
