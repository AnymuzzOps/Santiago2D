export class ChunkCache<T> {
  private readonly values = new Map<string, T>();

  constructor(private readonly limit: number, private readonly dispose: (value: T) => void) {}

  get(key: string) {
    const value = this.values.get(key);
    if (value === undefined) return;
    this.values.delete(key);
    this.values.set(key, value);
    return value;
  }

  put(key: string, value: T, pinned: ReadonlySet<string>) {
    const previous = this.values.get(key);
    if (previous !== undefined) this.dispose(previous);
    this.values.delete(key);
    this.values.set(key, value);
    for (const [oldest, entry] of this.values) {
      if (this.values.size <= this.limit) break;
      if (pinned.has(oldest)) continue;
      this.values.delete(oldest);
      this.dispose(entry);
    }
  }

  clear() {
    for (const value of this.values.values()) this.dispose(value);
    this.values.clear();
  }
}
