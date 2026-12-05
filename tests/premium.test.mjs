import test from 'node:test';
import assert from 'node:assert/strict';
import { containsBounds, district, footprintBounds, osmBuildingId, validatePremiumData } from '../src/map/premium/district.ts';
import { canUsePremium, showPremium } from '../src/map/premium/source.ts';
import { landmarkMatches, readLandmarks } from '../src/map/premium/landmarks.ts';
import { parseOrthoManifest } from '../src/map/premium/ortho.ts';

const outer = [[-70.61,-33.42],[-70.609,-33.42],[-70.609,-33.419],[-70.61,-33.419],[-70.61,-33.42]];
const hole = [[-70.6097,-33.4197],[-70.6094,-33.4197],[-70.6094,-33.4194],[-70.6097,-33.4194],[-70.6097,-33.4197]];
const feature = { type:'Feature', id: 14, geometry:{type:'Polygon',coordinates:[outer,hole]}, properties:{building:'house'} };
const source = {
  type:'FeatureCollection', version:1, coverage:district,
  provenance:{source:'Test',license:'ODbL-1.0',snapshot:'2026-11-30'}, features:[feature],
};

test('ingest keeps OSM area identity and rejects duplicate IDs and invalid coverage or geometry', () => {
  assert.equal(osmBuildingId('a14'), 14);
  assert.equal(osmBuildingId('a15'), 15);
  assert.equal(osmBuildingId('w7'), undefined);
  assert.deepEqual(footprintBounds(feature.geometry), {west:-70.61,east:-70.609,south:-33.42,north:-33.419});
  assert.equal(footprintBounds({ type:'Polygon' }), undefined);
  assert.equal(validatePremiumData(source), source);
  assert.equal(validatePremiumData({...source, features:[feature, feature]}), undefined);
  assert.equal(validatePremiumData({...source, provenance:{...source.provenance,license:'unknown'}}), undefined);
});

test('OSM drawing switches only after source readiness and full viewport coverage', () => {
  let loaded = false;
  let east = -70.607;
  const map = {
    getSource: () => true, getLayer: () => true, isSourceLoaded: () => loaded,
    getBounds: () => ({getWest:()=>-70.612, getEast:()=>east, getSouth:()=>-33.422, getNorth:()=>-33.418}),
  };
  assert.ok(containsBounds(district, district));
  assert.equal(canUsePremium(map, source, false), false);
  loaded = true;
  assert.equal(canUsePremium(map, source, false), true);
  loaded = false;
  assert.equal(canUsePremium(map, source, true), true);
  east = -70.58;
  assert.equal(canUsePremium(map, source, true), false);
  const opacity = {};
  showPremium({...map, setPaintProperty:(id, field, value) => { if (field.endsWith('opacity')) opacity[id]=value; }}, true);
  assert.deepEqual(opacity, {'buildings-simplified':0,'diorama-buildings-volume':0,'premium-footprints':1,'premium-extrusions':1,'premium-contact-occlusion':0.23});
});

test('landmarks require provenance, a matching source and an anchor in the exact footprint', () => {
  const entry = {source:'osm', id:14, name:'Test', model:'tower.glb', bearing:0, anchor:[-70.6099,-33.4199],
    license:'Original', reference:'Test', approximate:true};
  const url = 'https://example.org/Santiago2D/landmarks/index.json';
  const [valid] = readLandmarks([entry, entry, {...entry, id:15, license:''}], url);
  assert.equal(valid.model, 'https://example.org/Santiago2D/landmarks/tower.glb');
  assert.ok(landmarkMatches(valid, feature, 'osm'));
  assert.equal(landmarkMatches(valid, feature, 'vector'), false);
  assert.equal(landmarkMatches({...valid,anchor:[-70.6096,-33.4196]},feature,'osm'),false);
  assert.deepEqual(readLandmarks([{...entry,model:'http://other.example/model.glb'}],url),[]);
});

test('orthographic tiles resolve on Pages and reject an XYZ or incomplete grid', () => {
  const url = 'https://example.org/Santiago2D/scene/manifest.json';
  const manifest = {version:1, projection:'local-orthographic', tileSize:512, columns:2, rows:1,
    tiles:[{x:0,y:0,url:'0-0.webp'},{x:1,y:0,url:'1-0.webp'}]};
  assert.equal(parseOrthoManifest(manifest,url).tiles[0].url,'https://example.org/Santiago2D/scene/0-0.webp');
  assert.equal(parseOrthoManifest({...manifest,projection:'EPSG:3857'},url),undefined);
  assert.equal(parseOrthoManifest({...manifest,tiles:[manifest.tiles[0],manifest.tiles[0]]},url),undefined);
  assert.equal(parseOrthoManifest({...manifest,tiles:[{x:0,y:0,url:'../bad.webp'},manifest.tiles[1]]},url),undefined);
});

test('camera links retain exact valid poses and reject bounds and non-finite input', async () => {
  const { readCamera } = await import('../src/map/premium/view.ts');
  const limits = [[-71,-34],[-69,-32]];
  assert.deepEqual(readCamera('-70.61,-33.42,16.25,55,-20', limits),
    {center:[-70.61,-33.42],zoom:16.25,pitch:55,bearing:-20});
  assert.equal(readCamera('-70.61,-33.42,16.25,66,-20', limits), undefined);
  assert.equal(readCamera('-72,-33.42,16.25,55,-20', limits), undefined);
  assert.equal(readCamera('-70.61,-33.42,16.25,,1', limits), undefined);
});
