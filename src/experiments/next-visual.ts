import {
  CanvasTexture, Color, Group, IcosahedronGeometry, InstancedMesh, Mesh, MeshLambertMaterial,
  Object3D, SRGBColorSpace, Vector4, type Material,
} from 'three';

type Contact = [x: number, z: number, width: number, depth: number];

/** Bake contact shading into one projected mask instead of blending hundreds of planes. */
export function projectContactShadows(ground: Group, contacts: Contact[], bounds: [number, number, number, number]) {
  const [west, north, east, south] = bounds;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  const sx = canvas.width / (east - west), sz = canvas.height / (south - north);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (const [x, z, width, depth] of contacts) {
    context.save();
    context.translate((x + 2.8 - west) * sx, (z + 2.8 - north) * sz);
    context.scale(Math.max(1, width * sx * 0.64), Math.max(1, depth * sz * 0.64));
    const gradient = context.createRadialGradient(0, 0, 0.15, 0, 0, 1);
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.30)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    context.fillStyle = gradient;
    context.fillRect(-1, -1, 2, 2);
    context.restore();
  }
  const mask = new CanvasTexture(canvas);
  mask.flipY = false;
  const boundsUniform = { value: new Vector4(west, north, 1 / (east - west), 1 / (south - north)) };
  const materials = new Set<Material>();
  ground.traverse((object) => {
    if (!(object instanceof Mesh) || object instanceof InstancedMesh) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
  });
  for (const material of materials) {
    if (material.transparent) continue;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.contactMask = { value: mask };
      shader.uniforms.contactBounds = boundsUniform;
      shader.vertexShader = 'varying vec2 contactPosition;\n' + shader.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\ncontactPosition = (modelMatrix * vec4(transformed, 1.0)).xz;');
      shader.fragmentShader = 'varying vec2 contactPosition;\nuniform sampler2D contactMask;\nuniform vec4 contactBounds;\n'
        + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          vec2 shadowUV = (contactPosition - contactBounds.xy) * contactBounds.zw;
          float withinGround = step(0.0, shadowUV.x) * step(0.0, shadowUV.y)
            * step(shadowUV.x, 1.0) * step(shadowUV.y, 1.0);
          diffuseColor.rgb *= mix(1.0, texture2D(contactMask, shadowUV).r, withinGround);`);
    };
    material.customProgramCacheKey = () => 'santiago-b7-contact-mask';
  }
  return mask;
}

/** Conservative culling applies to each grove; individual trees retain their mapped positions. */
export function makeGroves(trees: [number, number][], heightAt: (x: number, z: number) => number) {
  const crown = new IcosahedronGeometry(1, 0);
  const material = new MeshLambertMaterial({ color: '#fff' });
  const result = new Group();
  const groves = new Map<string, { x: number; z: number; index: number }[]>();
  trees.forEach(([x, z], index) => {
    const key = Math.floor(x / 320) + ':' + Math.floor(z / 320);
    const grove = groves.get(key);
    if (grove) grove.push({ x, z, index });
    else groves.set(key, [{ x, z, index }]);
  });
  const holder = new Object3D();
  const color = new Color();
  const palette = [0x687a42, 0x859750, 0x506841, 0x849258, 0x6b844c];
  for (const grove of groves.values()) {
    const instances = new InstancedMesh(crown, material, grove.length);
    grove.forEach(({ x, z, index }, slot) => {
      const height = 4 + (index % 7) * 0.34;
      holder.position.set(x, heightAt(x, z) + height * 0.64, z);
      holder.rotation.y = index * 0.47;
      holder.scale.set(height * 0.30, height * 0.36, height * 0.25);
      holder.updateMatrix();
      instances.setMatrixAt(slot, holder.matrix);
      instances.setColorAt(slot, color.setHex(palette[index % palette.length], SRGBColorSpace));
    });
    instances.computeBoundingSphere();
    result.add(instances);
  }
  return result;
}

