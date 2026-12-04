import { InstancedMesh, Mesh, type BufferAttribute, type Group, type InterleavedBufferAttribute } from 'three';

// Conservative CPU + GPU buffer reservation. Shared atlas and framebuffer are counted separately.
export function geometryBytes(group: Group) {
  const buffers = new Set<ArrayBufferLike>();
  function reserve(attribute: BufferAttribute | InterleavedBufferAttribute) {
    const array = 'data' in attribute ? attribute.data.array : attribute.array;
    buffers.add(array.buffer);
  }
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    for (const name of Object.keys(object.geometry.attributes)) reserve(object.geometry.getAttribute(name));
    if (object.geometry.index) reserve(object.geometry.index);
    if (object instanceof InstancedMesh) {
      reserve(object.instanceMatrix);
      if (object.instanceColor) reserve(object.instanceColor);
    }
  });
  return [...buffers].reduce((bytes, buffer) => bytes + buffer.byteLength * 2, 0);
}
