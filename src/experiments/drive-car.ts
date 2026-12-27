import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshLambertMaterial, Vector3 } from 'three';

export function makeDriveCar() {
  const body = new Group();
  const paint = new MeshLambertMaterial({ color: '#d24b31' });
  const glass = new MeshLambertMaterial({ color: '#304553' });
  const rubber = new MeshLambertMaterial({ color: '#1b2023' });
  const lamps = new MeshLambertMaterial({ color: '#fff1bc', emissive: '#594b21' });
  function box(w: number, h: number, d: number, x: number, y: number, z: number, material = paint) {
    const part = new Mesh(new BoxGeometry(w, h, d), material);
    part.position.set(x, y, z);
    body.add(part);
  }
  box(1.76, .49, 3.68, 0, .58, 0);
  box(1.48, .54, 1.88, 0, 1, .17, glass);
  box(1.37, .10, 1.65, 0, 1.32, .22);
  const tire = new CylinderGeometry(.31, .31, .22, 14);
  tire.rotateZ(Math.PI / 2);
  for (const x of [-.9, .9]) for (const z of [-1.17, 1.17]) {
    const wheel = new Mesh(tire, rubber);
    wheel.position.set(x, .32, z);
    body.add(wheel);
  }
  for (const x of [-.59, .59]) box(.33, .15, .08, x, .62, -1.86, lamps);
  return body;
}

export const driveKeys: Record<string, string> = {
  KeyW: 'forward', ArrowUp: 'forward', KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
};

export function stepDrive(car: { x: number; z: number; yaw: number; speed: number }, keys: Set<string>,
  elapsed: number, canOccupy: (x: number, z: number, yaw: number) => boolean) {
  const dt = Math.min(elapsed, .08);
  const throttle = Number(keys.has('forward')) - Number(keys.has('back'));
  const steering = Number(keys.has('left')) - Number(keys.has('right'));
  const acceleration = throttle * (throttle * car.speed < 0 ? 13 : 6);
  const steps = Math.max(1, Math.ceil(dt / .012));
  for (let i = 0; i < steps; i++) {
    const h = dt / steps;
    car.speed = Math.max(-5, Math.min(19, (car.speed + acceleration * h) * Math.exp(-(throttle ? .27 : 2.2) * h)));
    const yaw = car.yaw + steering * Math.sign(car.speed) * Math.min(.95, Math.abs(car.speed) * .29) * h;
    const x = car.x - Math.sin(yaw) * car.speed * h;
    const z = car.z - Math.cos(yaw) * car.speed * h;
    if (canOccupy(x, z, yaw)) Object.assign(car, { x, z, yaw });
    else car.speed = 0;
  }
}

export function chasePosition(x: number, y: number, z: number, yaw: number) {
  return new Vector3(x + Math.sin(yaw) * 7.4, y + 3.2, z + Math.cos(yaw) * 7.4);
}
