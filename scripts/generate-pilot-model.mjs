import { writeFile } from 'node:fs/promises';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { makeOriginalModel } from '../src/map/originalBuilding.ts';

// GLTFExporter uses the browser FileReader API to assemble its binary response.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend?.();
  }
};

const model = makeOriginalModel();
model.name = 'Santiago2D — estudio de fachada';
const asset = await new GLTFExporter().parseAsync(model, { binary: true });
await writeFile(new URL('../src/assets/edificio-piloto.glb', import.meta.url), Buffer.from(asset));
