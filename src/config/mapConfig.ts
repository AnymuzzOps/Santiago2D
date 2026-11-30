type LngLatTuple = [number, number];
type BoundsTuple = [LngLatTuple, LngLatTuple];

export const mapConfig = {
  initialCenter: [-70.6037, -33.4194] as LngLatTuple,
  initialZoom: 15.85,
  dioramaPitch: 58,
  dioramaBearing: -20,
  cameraPresets: {
    panoramic: { label: 'Santiago panorámico', center: [-70.685, -33.475] as LngLatTuple, zoom: 10.7, pitch: 55, bearing: 64 },
    costaneraHigh: { label: 'Costanera Center', center: [-70.6037, -33.4194] as LngLatTuple, zoom: 15.85, pitch: 58, bearing: -20 },
    sanCristobalProvidencia: { label: 'Cerro San Cristóbal', center: [-70.632, -33.424] as LngLatTuple, zoom: 14.05, pitch: 58, bearing: 44 },
    downtown: { label: 'Santiago Centro', center: [-70.6495, -33.441] as LngLatTuple, zoom: 15.3, pitch: 52, bearing: -15 },
    andes: { label: 'Cordillera de los Andes', center: [-70.36, -33.39] as LngLatTuple, zoom: 10.7, pitch: 58, bearing: 85 },
    isometric: { label: 'Isométrica urbana', pitch: 55, bearing: -25 },
    plan: { label: 'Cartográfica superior', pitch: 0, bearing: 0 },
  },
  minZoom: 9,
  maxZoom: 19,
  navigationBounds: [
    [-71.20, -34.02],
    [-69.82, -32.89],
  ] as BoundsTuple,
  defaultAttribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
};
