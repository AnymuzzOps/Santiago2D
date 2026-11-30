import { MercatorCoordinate, type CustomLayerInterface, type Map as MapLibreMap } from 'maplibre-gl';
import {
  AmbientLight, Camera, DirectionalLight, Group, InstancedMesh,
  Matrix4, Mesh, Scene, WebGLRenderer, type Material, type Texture,
} from 'three';
import { makeOriginalModel } from './originalBuilding';
import { sunAzimuth } from './terrain';
import buildingUrl from '../assets/edificio-piloto.glb?url';

type Placement = {
  lngLat: [number, number];
  heading: number;
  url?: string;
};

// Illustrative study at a single anchor in the pilot district.
const placements: Placement[] = [{ lngLat: [-70.60335, -33.4196], heading: 17, url: buildingUrl }];

function disposeModel(model: Group) {
  const resources = new Set<{ dispose(): void }>();
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    resources.add(object.geometry);
    if (object instanceof InstancedMesh) resources.add(object);
    const materials: Material[] = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      resources.add(material);
      for (const value of Object.values(material)) {
        if (value?.isTexture) resources.add(value as Texture);
      }
    }
  });
  resources.forEach((resource) => resource.dispose());
}

export function createArchitectureLayer(): CustomLayerInterface {
  const scene = new Scene();
  const camera = new Camera();
  const mapMatrix = new Matrix4();
  const modelMatrix = new Matrix4();
  let renderer: WebGLRenderer;
  let removed = false;
  let map: MapLibreMap;

  const models = placements.map((placement) => ({ placement, group: new Group() }));
  return {
    id: 'architecture-pilot',
    type: 'custom',
    renderingMode: '3d',
    onAdd(addedMap, gl) {
      map = addedMap;
      renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext });
      renderer.autoClear = false;
      const sun = new DirectionalLight('#fff3dd', 2.1);
      const azimuth = sunAzimuth * Math.PI / 180;
      sun.position.set(Math.sin(azimuth) * 30, 34, -Math.cos(azimuth) * 30);
      scene.add(sun, new AmbientLight('#d5e4ee', 1.0));

      for (const { group, placement } of models) {
        group.rotation.y = placement.heading * Math.PI / 180;
        if (!placement.url) {
          group.add(makeOriginalModel());
          continue;
        }
        // glTF uses meters and +Y up, as does the original study.
        const url = placement.url;
        void import('three/addons/loaders/GLTFLoader.js')
          .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url))
          .then(({ scene: asset }) => {
            if (removed) disposeModel(asset);
            else {
              group.add(asset);
              map.triggerRepaint();
            }
          })
          .catch(() => {
            if (removed) return;
            group.add(makeOriginalModel());
            map.triggerRepaint();
          });
      }
    },
    render(_gl, input) {
      if (map.getZoom() < 15.4 || map.getPitch() <= 4) return;
      mapMatrix.fromArray(input.defaultProjectionData.mainMatrix);
      const bounds = map.getBounds();
      renderer.resetState();

      for (const { placement, group } of models) {
        if (!bounds.contains(placement.lngLat)) continue;
        const height = map.queryTerrainElevation(placement.lngLat) ?? 0;
        const anchor = MercatorCoordinate.fromLngLat(placement.lngLat, height);
        const scale = anchor.meterInMercatorCoordinateUnits();
        // Three +Y up maps to Mercator +Z; Three +Z maps south.
        modelMatrix.set(
          scale, 0, 0, anchor.x,
          0, 0, scale, anchor.y,
          0, scale, 0, anchor.z,
          0, 0, 0, 1,
        );
        camera.projectionMatrix.multiplyMatrices(mapMatrix, modelMatrix);
        scene.add(group);
        renderer.render(scene, camera);
        scene.remove(group);
      }
    },
    onRemove() {
      removed = true;
      models.forEach(({ group }) => disposeModel(group));
      renderer?.dispose();
    },
  };
}
