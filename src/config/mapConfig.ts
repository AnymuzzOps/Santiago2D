type LngLatTuple = [number, number];
type BoundsTuple = [LngLatTuple, LngLatTuple];

export const mapConfig = {
  initialCenter: [-70.6037, -33.4194] as LngLatTuple,
  initialZoom: 15.85,
  dioramaPitch: 58,
  dioramaBearing: -20,
  cameraPresets: {
    costaneraHigh: {
      label: 'Costanera desde altura',
      center: [-70.6037, -33.4194] as LngLatTuple,
      zoom: 15.85,
      pitch: 58,
      bearing: -20,
    },
    sanCristobalProvidencia: {
      label: 'Cerro San Cristóbal / Providencia',
      center: [-70.606, -33.4147] as LngLatTuple,
      zoom: 14.95,
      pitch: 52,
      bearing: -12,
    },
  },
  minZoom: 9,
  maxZoom: 19,
  navigationBounds: [
    [-71.05, -33.79],
    [-70.25, -33.16],
  ] as BoundsTuple,
  defaultAttribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
};
