"""Acquire the pilot ground only. Buildings come from the verified release."""
import io
import json
import math
import sys
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image

BBOX = (-70.6106, -33.4218, -70.6040, -33.4147)
ORIGIN = (-70.608, -33.421)
SCALE = 40075016.686 * math.cos(math.radians(ORIGIN[1]))
ZOOM = 12


def request(url):
    headers = {'User-Agent': 'Santiago2D district research (+https://github.com/AnymuzzOps/Santiago2D)'}
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=45) as response:
        return response.read(32 * 1024 * 1024 + 1)


def mercator(lon, lat):
    return (lon + 180) / 360, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2


zero = mercator(*ORIGIN)


def local(lon, lat):
    x, z = mercator(lon, lat)
    return [(x - zero[0]) * SCALE, (z - zero[1]) * SCALE]


xmin, zmin = local(BBOX[0], BBOX[3])
xmax, zmax = local(BBOX[2], BBOX[1])
tiles = {}


def elevation(x, z):
    u, v = ((x / SCALE + zero[0]) * 2 ** ZOOM, (z / SCALE + zero[1]) * 2 ** ZOOM)
    tile = (int(u), int(v))
    if tile not in tiles:
        url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{ZOOM}/{tile[0]}/{tile[1]}.png'
        tiles[tile] = Image.open(io.BytesIO(request(url))).convert('RGB')
    r, g, b = tiles[tile].getpixel((int((u % 1) * 256), int((v % 1) * 256)))
    height = r * 256 + g + b / 256 - 32768
    if not 250 < height < 2000:
        raise ValueError(f'Elevación inesperada en piloto: {height}')
    return height


size = 49
heights = [elevation(xmin + (xmax - xmin) * x / (size - 1), zmin + (zmax - zmin) * z / (size - 1))
           for z in range(size) for x in range(size)]
datum = round(min(heights))
url = 'https://api.openstreetmap.org/api/0.6/map?bbox=' + ','.join(map(str, BBOX))
raw = request(url)
if len(raw) > 32 * 1024 * 1024:
    raise ValueError('El recorte OSM excede 32 MiB')
root = ET.fromstring(raw)
nodes = {node.attrib['id']: local(float(node.attrib['lon']), float(node.attrib['lat']))
         for node in root.findall('node')}


def tags(element):
    return {tag.attrib['k']: tag.attrib['v'] for tag in element.findall('tag')}


roads, greens, waters = [], [], []
for way in root.findall('way'):
    attributes = tags(way)
    points = [nodes[nd.attrib['ref']] for nd in way.findall('nd') if nd.attrib['ref'] in nodes]
    if len(points) < 2:
        continue
    highway = attributes.get('highway')
    if highway and attributes.get('tunnel') != 'yes' and attributes.get('bridge') != 'yes':
        width = {'motorway': 13, 'primary': 10, 'secondary': 8, 'tertiary': 7,
                 'residential': 5.8, 'service': 3.7, 'footway': 1.8, 'path': 1.5}.get(highway, 4.1)
        roads.append({'points': points, 'width': width, 'path': highway in {'footway', 'path', 'pedestrian'}})
    if len(points) >= 4 and points[0] == points[-1]:
        if attributes.get('leisure') in {'park', 'garden', 'pitch'} or attributes.get('landuse') == 'grass':
            greens.append(points)
        if attributes.get('natural') == 'water' or attributes.get('waterway') == 'riverbank':
            waters.append(points)
trees = [nodes[node.attrib['id']] for node in root.findall('node') if tags(node).get('natural') == 'tree']
if not roads:
    raise ValueError('La respuesta OSM carece de vías')
target = Path(sys.argv[1])
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(json.dumps({
    'terrain': {'size': size, 'bounds': [xmin, zmin, xmax, zmax], 'datum': datum,
                'heights': [round(value - datum, 2) for value in heights]},
    'roads': roads, 'greens': greens, 'waters': waters, 'trees': trees,
    'source': {'transport': url, 'osmGenerator': root.attrib.get('generator'), 'license': 'ODbL 1.0',
               'dem': 'Mapzen Terrain Tiles (AWS Open Data), Terrarium z12; SRTM/GMTED2010: USGS; ETOPO1: NOAA',
               'demTiles': [f'{ZOOM}/{x}/{y}' for x, y in tiles]},
}, separators=(',', ':')))
print(f'{len(roads)} vías, {len(greens)} áreas verdes, {len(trees)} árboles registrados, {len(tiles)} teselas DEM.')
