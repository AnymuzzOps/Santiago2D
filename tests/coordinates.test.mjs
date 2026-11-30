import assert from 'node:assert/strict';
import test from 'node:test';
import { project, tileUrl, visibleTiles, zoomAt } from '../src/tiles/coordinates.ts';

const center = project(-70.6037, -33.4194);
const tileSize = 512;
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≈ ${expected}`);

test('Providencia projects to its expected XYZ tile at z15', () => {
  const [tile] = visibleTiles({ ...center, zoom: 15 }, { width: 1, height: 1 }, tileSize);
  assert.deepEqual([tile.z, tile.x, tile.y], [15, 9957, 19614]);
});

test('Mercator clamps latitudes and the tile enumeration wraps X but never Y', () => {
  near(project(0, 90).y, 0);
  near(project(0, -90).y, 1);
  const tiles = visibleTiles({ x: 0, y: 0, zoom: 2 }, { width: 400, height: 400 }, tileSize);
  assert.deepEqual(tiles.map(({ x, y }) => [x, y]), [[3, 0], [0, 0]]);
});

test('fractional zoom keeps every visible pixel covered without a tile seam', () => {
  for (const zoom of [14.48, 14.51, 15.25, 15.65]) {
    const tiles = visibleTiles({ ...center, zoom }, { width: 1150, height: 862 }, tileSize);
    for (const x of [0, 256, 512, 1149]) {
      for (const y of [0, 256, 512, 861]) {
        assert.equal(tiles.filter((tile) => x >= tile.left && x < tile.left + tile.size &&
          y >= tile.top && y < tile.top + tile.size).length, 1);
      }
    }
  }
});

test('wheel zoom preserves the ground coordinate at the pointer', () => {
  const start = { ...center, zoom: 15 };
  const offset = { x: 180, y: -84 };
  const next = zoomAt(start, 15.63, offset, tileSize);
  for (const axis of ['x', 'y']) {
    near(start[axis] + offset[axis] / (tileSize * 2 ** start.zoom),
      next[axis] + offset[axis] / (tileSize * 2 ** next.zoom));
  }
});

test('tile URLs preserve the GitHub Pages base and support root hosting', () => {
  assert.equal(tileUrl('/Santiago2D/', 'scene', 15, 9957, 19613),
    '/Santiago2D/rendered-tiles/scene/15/9957/19613.webp');
  assert.equal(tileUrl('/', 'fx', 15, 9957, 19613), '/rendered-tiles/fx/15/9957/19613.webp');
});
