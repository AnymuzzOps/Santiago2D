import type { Family } from './footprints.ts';

export const families: Record<Family, { walls: string[]; roof: string; bay: number; facade: number }> = {
  casa: { walls: ['#d3b19a', '#a36d54', '#e3d0af'], roof: '#9b5645', bay: 3.6, facade: 1 },
  departamentos: { walls: ['#c4b5a3', '#c6a48c', '#ddd3b9'], roof: '#9e9383', bay: 3.25, facade: 2 },
  comercio: { walls: ['#bfa58f', '#acaba1', '#d7c2a5'], roof: '#8b8880', bay: 3.9, facade: 3 },
  torre: { walls: ['#92a4a4', '#89999a', '#a3afb2'], roof: '#838f8c', bay: 2.4, facade: 4 },
  historico: { walls: ['#ccae85', '#bb9879', '#e1cbab'], roof: '#8c5b50', bay: 2.8, facade: 5 },
  industrial: { walls: ['#9c9e91', '#a79c86', '#b1aaa0'], roof: '#869092', bay: 5.5, facade: 6 },
};
export const materialColors: Record<string, string> = {
  concrete: '#bdb6a9', brick: '#b07964', plaster: '#d4c4aa', wood: '#a48a70',
  glass: '#88a2aa', metal: '#8b9999', roof_tiles: '#a45e4a', tiles: '#a45e4a',
  zinc: '#858f95', asphalt: '#777875', stone: '#a59d8e',
};

export const atlasSize = 256;
const slots = 4;
const cell = atlasSize / slots;
export function atlasUv(slot: number, u: number, v: number): [number, number] {
  return [(slot % slots * cell + 2 + u * (cell - 4)) / atlasSize,
    (Math.floor(slot / slots) * cell + 2 + v * (cell - 4)) / atlasSize];
}

// Original pixel materials. RGB values are multiplied by the per-building tint.
export function makeAtlas(surfaceProperties = false) {
  const pixels = new Uint8Array(atlasSize * atlasSize * 4);
  for (let y = 0; y < atlasSize; y++) for (let x = 0; x < atlasSize; x++) {
    const slot = Math.floor(y / cell) * slots + Math.floor(x / cell);
    const u = x % cell / cell;
    const v = y % cell / cell;
    const grain = ((Math.imul(x + 11, 22777) ^ Math.imul(y + 37, 15901)) >>> 3) % 17;
    let shade = 222 + grain;
    let glazed = false;
    const facadeSlot = slot >= 11 && slot <= 15 ? slot - 10 : slot;
    const alternate = slot >= 11;
    if (facadeSlot >= 1 && facadeSlot <= 6) {
      const half = [0, 0.24, 0.33, 0.38, 0.46, 0.23, 0.28][facadeSlot] * (alternate ? 0.8 : 1);
      const sill = facadeSlot === 3 ? 0.12 : alternate ? 0.29 : 0.24;
      const lintel = facadeSlot === 5 ? 0.86 : alternate ? 0.82 : 0.76;
      if (Math.abs(u - 0.5) < half && v > sill && v < lintel) {
        glazed = Math.abs(u - 0.5) >= 0.025 && v >= sill + 0.04;
        shade = Math.abs(u - 0.5) < 0.025 || v < sill + 0.04 ? 119 : 61 + Math.round(v * 36) + grain;
        if (facadeSlot === 4 && u + v > 1.28) shade += 33;
      }
      if (v < 0.055) shade -= 27;
      if (alternate && (u < 0.08 || u > 0.92)) shade -= 20;
      if (facadeSlot === 1 && alternate && v > lintel + 0.06 && v * 13 % 1 < 0.18) shade -= 31;
    }
    if (slot === 7 && (v * 10 % 1 < 0.14 || (u * 8 + Math.floor(v * 10) * 0.5) % 1 < 0.06)) shade -= 34;
    if (slot === 8 && u * 15 % 1 < 0.12) shade -= 36;
    if (slot === 9) shade -= v * 6 % 1 < 0.07 ? 22 : 0;
    if (slot === 10) shade = u > 0.34 && u < 0.66 && v < 0.82 ? 75 + grain : shade;
    const offset = (y * atlasSize + x) * 4;
    if (surfaceProperties) pixels.set([255, glazed ? 102 : 248, glazed ? 169 : slot === 8 ? 155 : 13, 255], offset);
    else pixels.set([shade, shade, shade + (shade < 115 ? 10 : 0), 255], offset);
  }
  return pixels;
}
