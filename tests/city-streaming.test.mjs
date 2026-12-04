import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Frustum, Matrix4, OrthographicCamera, Vector3 } from 'three';
import { sectorGrid } from '../src/experiments/city-streaming.ts';

test('the grid handles negative cells, priority, and a directional prefetch margin', () => {
  const camera = new OrthographicCamera(-25, 25, 25, -25, 1, 200);
  camera.position.set(0, 90, 1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const frustum = new Frustum().setFromProjectionMatrix(
    new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const target = new Vector3();
  const sectors = [7, -3, -42, 42, 10_000].map((x, id) => ({
    id,
    box: new Box3(new Vector3(x, 0, -3), new Vector3(x + 2, 8, 3)),
  }));
  const query = sectorGrid(sectors, 8);
  const east = query(camera, frustum, new Vector3(50, 0, 0), 0, target);
  assert.deepEqual(east.visible.map(({ id }) => id), [1, 0]);
  assert.deepEqual(east.neighbors.map(({ id }) => id), [3]);
  assert.deepEqual(query(camera, frustum, new Vector3(-50, 0, 0), 0, target).neighbors.map(({ id }) => id), [2]);
  assert.deepEqual(query(camera, frustum, new Vector3(), 22, target).neighbors.map(({ id }) => id).sort(), [2, 3]);
});
