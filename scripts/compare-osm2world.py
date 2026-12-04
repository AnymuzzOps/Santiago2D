"""Run the official OSM2World CLI on the certified pilot and record the export."""
import hashlib
import json
import os
import struct
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

source = Path('public/premium/r1/buildings.geojson')
lab = json.loads(Path('public/experimentos/providencia/lab.json').read_text())
archive = source.read_bytes()
if hashlib.sha256(archive).hexdigest() != lab['dataSha256']:
    raise ValueError('El GeoJSON difiere del recorte validado')
bounds = lab['bounds']
output = Path(sys.argv[1]).resolve()
output.mkdir(parents=True, exist_ok=True)
original = ET.parse(sys.argv[2]).getroot() if len(sys.argv) > 2 else ET.Element('osm', version='0.6')
if original.tag != 'osm':
    raise ValueError('Se requiere una respuesta OSM XML del recorte')
old_bounds = original.find('bounds')
if old_bounds is not None:
    original.remove(old_bounds)
original.insert(0, ET.Element('bounds', minlat=str(bounds['south']), minlon=str(bounds['west']),
                             maxlat=str(bounds['north']), maxlon=str(bounds['east'])))
ids = {tag: max((int(obj.attrib['id']) for obj in original.findall(tag)), default=0)
       for tag in ('node', 'way', 'relation')}


def add(tag, **attributes):
    ids[tag] += 1
    return ET.SubElement(original, tag, id=str(ids[tag]), **attributes)


def attrs(element):
    return {child.attrib['k']: child.attrib['v'] for child in element.findall('tag')}


context = {'roads': 0, 'bridges': 0, 'footways': 0, 'trees': 0, 'green': 0}
for element in list(original):
    tags = attrs(element)
    if 'building' in tags or 'building:part' in tags:
        for tag in element.findall('tag'):
            element.remove(tag)
        continue
    if element.tag == 'way' and 'highway' in tags:
        context['roads'] += 1
        context['bridges'] += tags.get('bridge') not in (None, 'no')
        context['footways'] += tags['highway'] in ('footway', 'path', 'pedestrian')
    context['trees'] += element.tag == 'node' and tags.get('natural') == 'tree'
    context['green'] += tags.get('leisure') in ('park', 'garden') or tags.get('landuse') == 'grass'


def area(ring):
    way = add('way')
    nodes = [add('node', lon=str(lon), lat=str(lat)).attrib['id'] for lon, lat in ring[:-1]]
    for ident in nodes + nodes[:1]:
        ET.SubElement(way, 'nd', ref=ident)
    return way


def add_tags(element, tags):
    for key, value in tags.items():
        ET.SubElement(element, 'tag', k=key, v=str(value))


count = 0
for feature in json.loads(archive)['features']:
    geometry = feature['geometry']
    polygons = geometry['coordinates'] if geometry['type'] == 'MultiPolygon' else [geometry['coordinates']]
    points = [point for poly in polygons for ring in poly for point in ring]
    lon, lat = zip(*points)
    if max(lon) < bounds['west'] or min(lon) > bounds['east'] or max(lat) < bounds['south'] or min(lat) > bounds['north']:
        continue
    count += 1
    tags = feature['properties']
    if len(polygons) == 1 and len(polygons[0]) == 1:
        add_tags(area(polygons[0][0]), tags)
    else:
        relation = add('relation')
        for polygon in polygons:
            for i, ring in enumerate(polygon):
                ET.SubElement(relation, 'member', type='way', ref=area(ring).attrib['id'], role='outer' if i == 0 else 'inner')
        add_tags(relation, {**tags, 'type': 'multipolygon'})
if count != lab['count']:
    raise ValueError(f'{count} huellas, se requieren {lab["count"]}')
# OSM consumers may require nodes before ways and relations.
original[:] = sorted(original, key=lambda element: {'bounds': 0, 'node': 1, 'way': 2, 'relation': 3}.get(element.tag, 0))
osm = output / 'providencia.osm'
ET.ElementTree(original).write(osm, encoding='utf-8', xml_declaration=True)
model = output / 'osm2world.glb'
cli = os.environ.get('OSM2WORLD', 'osm2world')
started = time.monotonic()
subprocess.run([cli, '-i', str(osm), '-o', str(model)], check=True, timeout=240)
export_ms = round((time.monotonic() - started) * 1000)
data = model.read_bytes()
if data[:4] != b'glTF':
    raise ValueError('Salida no es GLB')
document = json.loads(data[20:20 + struct.unpack_from('<I', data, 12)[0]])
primitives = [primitive for mesh in document['meshes'] for primitive in mesh['primitives']]
triangles = sum(document['accessors'][p.get('indices', p['attributes']['POSITION'])]['count'] // 3
                for p in primitives if p.get('mode', 4) == 4)
report = {'footprints': count, 'context': context, 'bytes': len(data), 'meshCount': len(document['meshes']),
          'materialCount': len(document.get('materials', [])), 'triangleCount': triangles, 'exportMs': export_ms,
          'bytesSha256': hashlib.sha256(data).hexdigest(), 'licensedSource': 'OSM ODbL 1.0'}
(output / 'osm2world.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
