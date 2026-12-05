import { MercatorCoordinate, type CustomLayerInterface, type Map } from 'maplibre-gl';
import {
  Camera, Color, CylinderGeometry, DirectionalLight, HemisphereLight, IcosahedronGeometry,
  InstancedMesh, Matrix4, MeshLambertMaterial, Object3D, Scene, WebGLRenderer,
} from 'three';
import { origin, projectLocal, type Point } from './urban/footprints';
import { sunAzimuth } from './terrain';

export type TreeInstance = { point: Point; height: number; radius: number; color: string };
const treeMeshId = 'santiago-vegetation-instances';
const treeMeshZoom = 16.2;

export function createTreeLayer(capacity: number, ready: () => void) {
  const camera = new Camera();
  const scene = new Scene();
  const trunkGeometry = new CylinderGeometry(0.4, 0.8, 1, 5);
  const crownGeometry = new IcosahedronGeometry(1, 1);
  const foliage = new MeshLambertMaterial();
  const wood = new MeshLambertMaterial({ color: '#6a5542' });
  const trunks = new InstancedMesh(trunkGeometry, wood, capacity);
  const crowns = new InstancedMesh(crownGeometry, foliage, capacity * 2);
  const holder = new Object3D();
  const color = new Color();
  const root = MercatorCoordinate.fromLngLat(origin);
  const scale = root.meterInMercatorCoordinateUnits();
  const transform = new Matrix4().set(scale, 0, 0, root.x, 0, 0, scale, root.y, 0, scale, 0, 0, 0, 0, 0, 1);
  let map: Map;
  let renderer: WebGLRenderer | undefined;

  trunks.count = crowns.count = 0;
  trunks.frustumCulled = crowns.frustumCulled = false;
  scene.add(trunks, crowns);
  const angle = sunAzimuth * Math.PI / 180;
  const sun = new DirectionalLight('#fff4db', 1.65);
  sun.position.set(Math.sin(angle), 1.2, -Math.cos(angle));
  scene.add(sun, new HemisphereLight('#dce9f3', '#8a7761', 1.23));

  const layer: CustomLayerInterface = {
    id: treeMeshId, type: 'custom', renderingMode: '3d',
    onAdd(instance, gl) {
      map = instance;
      try {
        renderer = new WebGLRenderer({ context: gl as WebGL2RenderingContext, canvas: map.getCanvas() });
        renderer.autoClear = false;
        ready();
      } catch {
        // MapLibre keeps its extrusion layers when instancing is unavailable.
      }
    },
    render(_gl, input) {
      if (!renderer || !trunks.count || map.getZoom() < treeMeshZoom) return;
      camera.projectionMatrix.fromArray(input.defaultProjectionData.mainMatrix).multiply(transform);
      renderer.resetState();
      renderer.render(scene, camera);
    },
    onRemove() {
      trunks.dispose();
      crowns.dispose();
      trunkGeometry.dispose();
      crownGeometry.dispose();
      foliage.dispose();
      wood.dispose();
      renderer?.dispose();
    },
  };

  function update(trees: TreeInstance[]) {
    if (!renderer) return;
    let count = 0;
    for (const { point, height, radius, color: tint } of trees) {
      const ground = map.getTerrain() ? map.queryTerrainElevation(point) : 0;
      if (ground === null || !Number.isFinite(ground)) continue;
      const [x, z] = projectLocal(point);
      holder.rotation.y = point[0] * 29;
      holder.position.set(x, ground + height * 0.28, z);
      holder.scale.set(0.28, height * 0.56, 0.28);
      holder.updateMatrix();
      trunks.setMatrixAt(count, holder.matrix);
      holder.position.y = ground + height * 0.68;
      holder.scale.set(radius, height * 0.26, radius * 0.88);
      holder.updateMatrix();
      crowns.setMatrixAt(count * 2, holder.matrix);
      crowns.setColorAt(count * 2, color.set(tint).multiplyScalar(0.77));
      holder.position.set(x + radius * 0.27, ground + height * 0.84, z - radius * 0.12);
      holder.scale.set(radius * 0.73, height * 0.19, radius * 0.68);
      holder.updateMatrix();
      crowns.setMatrixAt(count * 2 + 1, holder.matrix);
      crowns.setColorAt(count * 2 + 1, color.set(tint).multiplyScalar(1.12));
      if (++count >= capacity) break;
    }
    trunks.count = count;
    crowns.count = count * 2;
    trunks.instanceMatrix.needsUpdate = crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    map.triggerRepaint();
  }

  return { layer, update };
}
