import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, DoubleSide } from 'three';

export type DriveRoad = { points: [number, number][]; width: number; path: boolean };
type Segment = { x: number; z: number; dx: number; dz: number; length: number; width: number };
export function makeDriveRoads(roads: DriveRoad[], [west, north, east, south]: number[], height: (x: number, z: number) => number) {
  const segments: Segment[] = [];
  const grid = new Map<string, Segment[]>();
  const stripes: number[] = [];
  const size = 24;
  const inside = (x: number, z: number) => x >= west && x <= east && z >= north && z <= south;
  for (const road of roads) {
    if (road.path) continue;
    for (let i = 1; i < road.points.length; i++) {
      const [x,z] = road.points[i-1], [endX,endZ] = road.points[i];
      const length = Math.hypot(endX-x,endZ-z);
      if (length < .1) continue;
      const dx = (endX-x)/length, dz = (endZ-z)/length, width = road.width;
      const segment = {x,z,dx,dz,length,width};
      segments.push(segment);
      const pad = width / 2;
      for (let a = Math.floor((Math.min(x,endX)-pad)/size); a <= Math.floor((Math.max(x,endX)+pad)/size); a++) {
        for (let b = Math.floor((Math.min(z,endZ)-pad)/size); b <= Math.floor((Math.max(z,endZ)+pad)/size); b++) {
          const key = a+':'+b;
          const list = grid.get(key);
          if (list) list.push(segment); else grid.set(key,[segment]);
        }
      }
      if (width < 6) continue;
      for (let t = 5; t + 6 < length; t += 8) {
        const point = (along:number, across:number) => {
          const px=x+dx*along-dz*across, pz=z+dz*along+dx*across;
          return [px,height(px,pz)+.16,pz];
        };
        const a=point(t,-.07), b=point(t,.07), c=point(t+2.8,.07), d=point(t+2.8,-.07);
        if (inside(a[0],a[2]) && inside(c[0],c[2])) stripes.push(...a,...b,...c,...a,...c,...d);
      }
    }
  }
  function contains(x: number,z: number) {
    if (!inside(x,z)) return false;
    return grid.get(Math.floor(x/size)+':'+Math.floor(z/size))?.some((s) => {
      const along = Math.max(0, Math.min(s.length,(x-s.x)*s.dx+(z-s.z)*s.dz));
      return Math.hypot(x-s.x-s.dx*along,z-s.z-s.dz*along) <= s.width/2;
    }) ?? false;
  }
  function canOccupy(x:number,z:number,yaw:number) {
    const sin=Math.sin(yaw), cos=Math.cos(yaw);
    return [[-.78,-1.52],[.78,-1.52],[-.78,1.52],[.78,1.52],[0,0]].every(([u,v]) =>
      contains(x+cos*u+sin*v,z-sin*u+cos*v));
  }
  const cx=(west+east)/2, cz=(north+south)/2;
  const spawns=segments.filter((s)=>s.length>12 && s.width>=5).map((s)=>({
    x:s.x+s.dx*s.length/2,z:s.z+s.dz*s.length/2,yaw:Math.atan2(-s.dx,-s.dz),
  })).filter((s)=>canOccupy(s.x,s.z,s.yaw)).sort((a,b)=>Math.hypot(a.x-cx,a.z-cz)-Math.hypot(b.x-cx,b.z-cz));
  if (!spawns.length) throw new Error('El piloto no tiene un punto de partida conducible.');
  const group=new Group();
  const mesh=new Mesh(new BufferGeometry().setAttribute('position',new Float32BufferAttribute(stripes,3)),
    new MeshBasicMaterial({color:'#e5d5a6',side:DoubleSide}));
  group.add(mesh);
  return {group,spawn:spawns[0],canOccupy};
}
