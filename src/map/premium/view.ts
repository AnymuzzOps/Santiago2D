type Point = [number, number];

export function readCamera(value: string | null, bounds: [Point, Point]) {
  const parts = value?.split(',');
  if (!parts || parts.length !== 5 || parts.some((part) => !part.trim())) return;
  const [lng, lat, zoom, pitch, bearing] = parts.map(Number);
  const [[west, south], [east, north]] = bounds;
  if (![lng, lat, zoom, pitch, bearing].every(Number.isFinite)
    || lng < west || lng > east || lat < south || lat > north
    || zoom < 9 || zoom > 19 || pitch < 0 || pitch > 65 || bearing < -180 || bearing > 180) return;
  return { center: [lng, lat] as Point, zoom, pitch, bearing };
}
