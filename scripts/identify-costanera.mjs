import { readFile, writeFile } from 'node:fs/promises';
import { footprintBounds, osmBuildingId } from '../src/map/premium/district.ts';
import { containsGroundPoint } from '../src/map/vegetation.ts';

const [extract, published, output] = process.argv.slice(2);
const raw = JSON.parse(await readFile(extract, 'utf8'));
const data = JSON.parse(await readFile(published, 'utf8'));
const publishedIds = new Set(data.features.map(({ id }) => id));
const targets = [
  { role: 'complejo', osmWay: 1149795722, name: 'Costanera Center' },
  { role: 'centro comercial', osmWay: 159707319, name: 'Cenco Costanera' },
  { role: 'torre principal', osmWay: 1179710949, name: 'Gran Torre Costanera' },
];
function interiorPoint(geometry, bounds) {
  const mid = [(bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2];
  if (containsGroundPoint(geometry, mid)) return mid;
  for (let y = 1; y < 16; y++) for (let x = 1; x < 16; x++) {
    const point = [bounds.west + (bounds.east - bounds.west) * x / 16, bounds.south + (bounds.north - bounds.south) * y / 16];
    if (containsGroundPoint(geometry, point)) return point;
  }
  return null;
}

const entries = targets.map(({ role, osmWay, name }) => {
  const id = osmWay * 2;
  const feature = raw.features.find((candidate) => osmBuildingId(candidate.id) === id);
  const bounds = footprintBounds(feature?.geometry);
  const tags = feature?.properties ?? {};
  const roleMatches = role === 'complejo' ? tags.landuse === 'retail'
    : role === 'centro comercial' ? Boolean(tags.building && tags.shop === 'mall')
    : Boolean(tags.building && (tags.wikidata === 'Q1542408' || /gran torre (costanera|santiago)/i.test(tags.name ?? '')));
  const verified = Boolean(bounds && roleMatches);
  return {
    role, name, osmRef: `way/${osmWay}`, source: `https://www.openstreetmap.org/way/${osmWay}`,
    state: verified ? 'verificado en el extracto' : 'pendiente de revisión',
    runtimeId: verified && publishedIds.has(id) ? id : null,
    bounds: verified ? bounds : null,
    footprint: verified ? feature.geometry : null,
    proposedAnchor: verified ? interiorPoint(feature.geometry, bounds) : null,
    tags: Object.fromEntries(['name','wikidata','building','shop','landuse','height','building:levels'].filter((key) => key in tags).map((key) => [key, tags[key]])),
  };
});
await writeFile(output, JSON.stringify({ provenance: data.provenance, entries }, null, 2));
if (entries.some(({ state }) => state !== 'verificado en el extracto')) {
  console.warn('Una o más entidades Costanera requieren revisión del extracto. Consulta costanera.json.');
}
