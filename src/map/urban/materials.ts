import type { Family } from './footprints.ts';

export const families: Record<Family, { walls: string[]; roof: string; bay: number; facade: number }> = {
  casa: { walls: ['#d3b19a', '#a36d54', '#e3d0af'], roof: '#9b5645', bay: 3.6, facade: 1 },
  departamentos: { walls: ['#c4b5a3', '#bc8974', '#e0d2b6'], roof: '#9e9383', bay: 3.25, facade: 2 },
  comercio: { walls: ['#bca189', '#a9b1ae', '#d7c2a5'], roof: '#8b8880', bay: 3.9, facade: 3 },
  torre: { walls: ['#92a4a4', '#89999a', '#a3afb2'], roof: '#838f8c', bay: 2.4, facade: 4 },
  historico: { walls: ['#ccae85', '#bb9879', '#e1cbab'], roof: '#8c5b50', bay: 2.8, facade: 5 },
  industrial: { walls: ['#9c9e91', '#a79c86', '#b1aaa0'], roof: '#869092', bay: 5.5, facade: 6 },
};
export const materialColors: Record<string, string> = {
  concrete: '#bdb6a9', brick: '#b07964', plaster: '#d4c4aa', wood: '#a48a70',
  glass: '#88a2aa', metal: '#8b9999', roof_tiles: '#a45e4a', tiles: '#a45e4a',
  zinc: '#858f95', asphalt: '#777875', stone: '#a59d8e',
};

// Each bay shares one atlas and one draw material. Surface channels encode
// stylized contact shading, roughness and metalness, without photographic assets.
export const atlasSize = 256;
const columns = 8;
const rows = 4;
const cellWidth = atlasSize / columns;
const cellHeight = atlasSize / rows;

export const panels = {
  plaster: 0, brick: 16, concrete: 17, metal: 18, curtain: 19,
  loggia: 20, service: 21, shopfront: 22, ribbon: 23, base: 24,
  terrace: 25, glass: 26, brickWindow: 27, concreteWindow: 28, metalWindow: 29,
};

export function atlasUv(slot: number, u: number, v: number): [number, number] {
  return [(slot % columns * cellWidth + 2 + u * (cellWidth - 4)) / atlasSize,
    (Math.floor(slot / columns) * cellHeight + 2 + v * (cellHeight - 4)) / atlasSize];
}

export function makeAtlas(surfaceProperties = false) {
  const pixels = new Uint8Array(atlasSize * atlasSize * 4);
  for (let y = 0; y < atlasSize; y++) for (let x = 0; x < atlasSize; x++) {
    const slot = Math.floor(y / cellHeight) * columns + Math.floor(x / cellWidth);
    const u = Math.min(1, Math.max(0, (x % cellWidth - 2) / (cellWidth - 4)));
    const v = Math.min(1, Math.max(0, (y % cellHeight - 2) / (cellHeight - 4)));
    const grain = ((Math.imul(x + 11, 22777) ^ Math.imul(y + 37, 15901)) >>> 3) % 13;
    const brick = slot === panels.brick || slot === panels.brickWindow;
    const concrete = slot === panels.concrete || slot === panels.concreteWindow || slot === panels.base;
    const metal = slot === panels.metal || slot === panels.metalWindow || slot === 8;
    let shade = 227 + grain;
    let occlusion = 1;
    let glazing = false;

    if (brick && (v * 8 % 1 < 0.15 || (u * 5 + Math.floor(v * 8) * 0.5) % 1 < 0.10)) shade -= 33;
    if (concrete && (v < 0.06 || u < 0.045)) shade -= 25;
    if (metal && u * 6 % 1 < 0.15) shade -= 40;
    if (slot === 7 && (v * 10 % 1 < 0.16 || (u * 8 + Math.floor(v * 10) * 0.5) % 1 < 0.10)) shade -= 50;
    if (slot === 9 && (v * 4 % 1 < 0.045 || u * 3 % 1 < 0.09)) shade -= 29;

    const facade = slot >= 11 && slot <= 15 ? slot - 10 : slot;
    let half = 0, sill = 0.26, lintel = 0.79;
    if (facade >= 1 && facade <= 6) {
      half = [0, 0.24, 0.30, 0.37, 0.44, 0.23, 0.28][facade] * (slot >= 11 ? 0.73 : 1);
      sill = facade === 3 ? 0.14 : slot >= 11 ? 0.36 : 0.26;
      lintel = facade === 5 ? 0.91 : 0.79;
    }
    if (slot === 10 || slot === panels.shopfront) {
      half = slot === 10 ? 0.17 : 0.41;
      sill = 0.04;
      lintel = 0.75;
      if (slot === panels.shopfront && v > 0.76 && v < 0.88) shade = 156 + grain;
    }
    if (slot === panels.loggia || slot === panels.terrace) {
      half = slot === panels.loggia ? 0.36 : 0.31;
      sill = 0.17;
      lintel = 0.86;
      if (v < 0.145) shade -= 43;
    }
    if (slot === panels.curtain || slot === panels.glass || slot === panels.ribbon) {
      half = 0.48;
      sill = slot === panels.ribbon ? 0.42 : 0.11;
      lintel = slot === panels.ribbon ? 0.73 : 0.91;
    }
    if (slot >= panels.brickWindow && slot <= panels.metalWindow) half = 0.23;
    const distance = half - Math.abs(u - 0.5);
    if (half && distance > 0 && v > sill && v < lintel) {
      const frame = distance < 0.05 || Math.abs(u - 0.5) < 0.026 || v - sill < 0.055 || lintel - v < 0.065;
      glazing = !frame;
      shade = frame ? 117 + grain : 101 + Math.round(v * 57) + grain;
      if (glazing && u + v > 1.3) shade += 24;
      if (slot === panels.loggia || slot === panels.terrace) shade -= 31;
    }
    if (v < 0.08 && slot !== 7 && slot !== 8) occlusion = 0.68 + v * 4;
    if (slot === panels.service && u < 0.11) shade -= 25;
    if (slot === panels.base) occlusion *= 0.83;
    shade = Math.round(shade * occlusion);
    const offset = (y * atlasSize + x) * 4;
    if (surfaceProperties) {
      pixels.set([255, glazing ? 89 : metal ? 126 : 248, metal ? 204 : glazing ? 54 : 10, 255], offset);
    } else {
      pixels.set(glazing ? [Math.round(shade * 0.72), shade, Math.min(255, shade + 13), 255]
        : [shade, shade, shade, 255], offset);
    }
  }
  return pixels;
}
