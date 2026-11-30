import { BoxGeometry, ConeGeometry, Group, InstancedMesh, Mesh, MeshStandardMaterial, Object3D } from 'three';

export function makeOriginalModel() {
  const model = new Group();
  const stone = new MeshStandardMaterial({ color: '#d7af86' });
  const clay = new MeshStandardMaterial({ color: '#a75e4a' });
  const glass = new MeshStandardMaterial({ color: '#334f56' });
  const metal = new MeshStandardMaterial({ color: '#f1dfca' });
  const foliage = new MeshStandardMaterial({ color: '#54794d' });
  type BoxPlacement = { size: [number, number, number]; position: [number, number, number] };
  const batches = new Map<MeshStandardMaterial, BoxPlacement[]>();

  function box(material: MeshStandardMaterial, size: BoxPlacement['size'], position: BoxPlacement['position']) {
    const batch = batches.get(material) ?? [];
    batch.push({ size, position });
    batches.set(material, batch);
  }

  box(stone, [20, 16, 12], [0, 8, 0]);
  box(clay, [20.5, 1, 12.5], [0, 16, 0]);
  const roof = new Mesh(new ConeGeometry(1, 1, 4), clay);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(15, 5, 9.5);
  roof.position.y = 19;
  model.add(roof);

  for (const floor of [3.2, 7, 10.8, 14.6]) {
    for (const column of [-7.5, -2.5, 2.5, 7.5]) {
      box(glass, [2.5, 2.4, 0.18], [column, floor, 6]);
      box(glass, [2.5, 2.4, 0.18], [column, floor, -6]);
      box(metal, [2.9, 0.3, 1.45], [column, floor - 1.25, 6.65]);
      box(metal, [2.9, 0.45, 0.12], [column, floor - 0.9, 7.35]);
    }
    for (const bay of [-3.5, 0, 3.5]) {
      box(glass, [0.18, 2.3, 1.7], [-10, floor, bay]);
      box(glass, [0.18, 2.3, 1.7], [10, floor, bay]);
    }
  }

  const crown = new ConeGeometry(2.2, 5, 7);
  for (const x of [-13.5, 13.5]) {
    box(clay, [0.4, 3, 0.4], [x, 1.5, 5]);
    const tree = new Mesh(crown, foliage);
    tree.position.set(x, 4.3, 5);
    model.add(tree);
  }
  const unitBox = new BoxGeometry();
  const transform = new Object3D();
  for (const [material, batch] of batches) {
    const instances = new InstancedMesh(unitBox, material, batch.length);
    batch.forEach(({ size, position }, index) => {
      transform.position.set(...position);
      transform.scale.set(...size);
      transform.updateMatrix();
      instances.setMatrixAt(index, transform.matrix);
    });
    instances.instanceMatrix.needsUpdate = true;
    model.add(instances);
  }

  return model;
}
