import { containsGroundPoint } from '../vegetation.ts';
import type { Footprint } from '../urban/footprints.ts';

export type Landmark = {
  source: 'osm' | 'vector';
  id: number;
  name: string;
  model: string;
  bearing: number;
  anchor: [number, number];
  license: string;
  reference: string;
  approximate: boolean;
};

export function readLandmarks(raw: unknown, manifestUrl: string): Landmark[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<string>();
  const entries: Landmark[] = [];
  for (const entry of raw.slice(0, 12)) {
    if (!entry || (entry.source !== 'osm' && entry.source !== 'vector') || !Number.isSafeInteger(entry.id)
      || !Array.isArray(entry.anchor) || entry.anchor.length !== 2 || !entry.anchor.every(Number.isFinite)
      || !Number.isFinite(entry.bearing) || entry.bearing < 0 || entry.bearing >= 360
      || typeof entry.name !== 'string' || !entry.name || typeof entry.license !== 'string' || !entry.license
      || typeof entry.reference !== 'string' || !entry.reference || typeof entry.approximate !== 'boolean'
      || typeof entry.model !== 'string') continue;
    let url: URL;
    try { url = new URL(entry.model, manifestUrl); } catch { continue; }
    const base = new URL(manifestUrl);
    if (!url.pathname.toLowerCase().endsWith('.glb') || (url.protocol !== 'https:' && url.origin !== base.origin)) continue;
    const key = `${entry.source}:${entry.id}`;
    if (unique.has(key)) continue;
    unique.add(key);
    entries.push({ ...entry, model: url.href });
  }
  return entries;
}

export function landmarkMatches(landmark: Landmark, feature: Footprint, source: Landmark['source']) {
  return landmark.source === source && landmark.id === feature.id && containsGroundPoint(feature.geometry, landmark.anchor);
}
