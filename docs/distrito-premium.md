# Santiago2D 2.0 · Distrito premium de Providencia

Implementación sobre `b910455`, que integra el PR #30. El rectángulo de la fase 3 se conserva. Para el inventario se prioriza el corredor continuo Los Leones–Costanera entre −70,614 y −70,596 de longitud y −33,427 y −33,412 de latitud. La cobertura del extracto puede extenderse alrededor de ese corredor para permitir encuadres oblicuos sin discontinuidad en la pantalla.

## Estado de aceptación

| Criterio | Resultado |
| --- | --- |
| Stadia y OpenMapTiles reales | El proxy denegó el CONNECT con HTTP 403. El [inventario de diagnóstico](inventarios/providencia-stadia.json) conserva conteos nulos y el fallo de TileJSON. |
| Extracto OSM real y porcentaje del distrito | El mismo proxy bloqueó los endpoints de OSM, Overpass y Geofabrik. Quedan pendientes el extracto, el recuento, el porcentaje y la continuidad de manzanas. |
| Capturas de Providencia y verificación de Pages | Pendientes. Se verificó el prefijo `/Santiago2D/` con una compilación local. El sitio público también quedó bloqueado por el proxy. |
| Motor, fallback, GLB y DEM | Probados en Chromium con fixtures de QA. Los resultados de render y los conteos de QA se documentan aparte. |
| Costanera Center | Queda pendiente identificar su huella completa en la fuente elegida y conseguir referencias autorizadas para un GLB original. Continúa disponible el tratamiento procedural de las huellas elegibles. |
| Escena ortográfica real | El corte, manifiesto y visor funcionaron con un mosaico de QA. La escena real requiere el extracto verificado. |
| Rendimiento, colisiones y elevación reales | La cobertura y rendimiento en hardware real quedan pendientes. MapLibre conserva su navegación. No se añadió un motor de colisiones para las fachadas. |

## Auditoría de Stadia en una red habilitada

Ejecuta Node 22, `npm ci` y el diagnóstico. Emite un JSON aunque falte un tile. Un estado incompleto conserva el código de salida distinto de cero.

```sh
node --experimental-strip-types scripts/audit-premium.mjs /tmp/providencia-stadia.json
```

El script solicita TileJSON y los cuatro tiles z14 que intersectan el corredor. Envía el origen de GitHub Pages, lee PBF e inventaría tipos de atributos, presencia de ID de entidad, IDs duplicados, observaciones sin ID, elegibilidad y huellas que llegan al borde del tile o a su búfer. La detección de borde identifica recorte **probable**. La proporción de IDs elegibles usa como denominador los IDs observados. Las observaciones sin ID se informan por separado y no equivalen a edificios únicos.

`SANTIAGO_TILEJSON` y `SANTIAGO_XYZ` permiten fuentes autorizadas equivalentes. `SANTIAGO_MVT_ROOT` permite analizar un recorte local con rutas `14/x/y.pbf`. Si necesitas una clave válida para el diagnóstico, proporciona `SANTIAGO_STADIA_KEY` solo al proceso. La petición hereda el proxy y TLS del sistema y el inventario registra el host, sin query strings. La clave jamás es necesaria para los assets OSM ni para el visor. [Stadia Vector Tiles](https://docs.stadiamaps.com/vector/) · [OpenMapTiles](https://openmaptiles.org/docs/schema/#building)

OpenMapTiles documenta `render_height`, `render_min_height`, `colour` y `hide_3d`. Los valores de render son derivados del proveedor. El motor distingue altura registrada, estimada por pisos, derivada del proveedor y estimada por geometría. El informe real establecerá qué campos e IDs llegan efectivamente del servicio.

## Extracto complementario OSM

Obtén un fichero OSM/PBF autorizado que abarque el piloto y preserve los nodos y miembros de relaciones. Puedes utilizar un recorte pequeño de Overpass o un PBF autorizado ya disponible. Selecciona entidades y conserva geometrías completas. Usa una franja alrededor del piloto para resolver formas de borde. Ejemplo de consulta de área pequeña, en un equipo con acceso y respetando las políticas de uso del servidor:

```overpass
[out:xml][timeout:40];
(
  way["building"](-33.433,-70.623,-33.405,-70.586);
  relation["building"](-33.433,-70.623,-33.405,-70.586);
);
(._;>>;);
out body;
```

```sh
osmium export --geometry-types=polygon --add-unique-id=type_id piloto.osm -o piloto.geojson
node --experimental-strip-types scripts/prepare-premium.mjs \
  piloto.geojson premium-r1 AAAA-MM-DD 'OpenStreetMap · extracto autorizado'
```

Sustituye la fecha por la del snapshot real. El preparador conserva patios y multipolígonos completos, distingue los IDs de vías y relaciones según Osmium, separa edificios de piezas sin etiqueta de edificio, y genera `buildings.geojson` e `inventory.json`. El inventario incluye huellas únicas, clasificación de alturas, candidatos y polígonos que realmente teselaron en LOD 1, con celdas, tamaño y SHA-256. El porcentaje offline corresponde al sector reportado. La cantidad activa en el navegador depende además de la cámara y del presupuesto.

Los últimos dos parámetros opcionales reciben `oeste,sur,este,norte` para cobertura y sector de inventario. Antes de publicar verifica que el extracto sea completo para el área declarada, incluye fecha y procedencia, y conserva la base derivada accesible bajo ODbL y con atribución. El esquema del archivo valida forma, IDs y límites. La completitud geográfica requiere comprobar el extracto en su origen. [Osmium export](https://docs.osmcode.org/osmium/latest/osmium-export.html) · [Licencia de OpenStreetMap](https://www.openstreetmap.org/copyright)

Publica el GeoJSON versionado y configura `SANTIAGO_PREMIUM_BUILDINGS_URL` en las variables de Actions o `VITE_PREMIUM_BUILDINGS_URL` en desarrollo. Por ejemplo, si el archivo está bajo `public/premium/r1/`, usa `/Santiago2D/premium/r1/buildings.geojson`. La capa OSM se prepara mientras el proveedor base sigue visible. En Arquitectura detallada pasa a ser la fuente de edificios únicamente cuando la vista completa cabe en la cobertura verificada. Así funciona también cuando el proveedor carece de IDs. Al salir vuelve a las capas del proveedor. Las huellas OSM que no se puedan procesar conservan la extrusión de MapLibre en la zona. Los modos Cartográfica y Diorama siguen usando el proveedor base.

## Arquitectura y entorno

El worker conserva celdas de 180 m, hasta 12 activas, 20 resultados cacheados y los presupuestos de las tres calidades. Los cambios de LOD conservan la malla anterior mientras se genera la nueva. Se agrupan las publicaciones de celdas y el filtro de ID excluye la extrusión de respaldo de edificios procesados. El traspaso entre proveedores verifica la cobertura para evitar duplicaciones de edificios sin ID. Una diferencia entre snapshots puede cambiar la silueta en el límite de cobertura.

Las fachadas alternan vanos, marcos, antepechos y divisiones según ID y orientación de fachada. Se conservan techos y materiales de la fase 3. Los senderos vectoriales se dibujan por separado de la calzada y la vegetación comprueba ambas fuentes de huellas, carreteras, senderos, agua y puentes. Los puntos registrados conservan `origin=registrado`; el resto usa `origin=procedural`. El motor conserva el DEM y las fundaciones con cotas mínima y máxima. El Mapocho continúa usando su geometría cartográfica.

Un manifiesto JSON opcional en `SANTIAGO_PREMIUM_LANDMARKS_URL` admite hasta 12 registros. Cada registro tiene `source` (`osm` o `vector`), `id` numérico de esa fuente, `model` GLB, `anchor` [lng,lat] dentro de la huella, `bearing` en grados, `name`, `reference`, `license` y `approximate` booleano. El origen del GLB debe corresponder al ancla, con unidades en metros y orientación inicial hacia el norte. El motor mantiene la geometría procedural hasta que el GLB está listo. Muestra nombre, licencia y el rótulo «aproximación» cuando corresponde. Solo publica modelos originales con autorización de uso y referencias registradas. La configuración queda vacía hasta verificar un modelo de Costanera Center.

## WebP ortográfico

Exporta el GeoJSON verificado con el pipeline de la fase 3 y genera una toma única con cámara, escala y sol fijos. En el ejemplo, un mosaico 2 × 2 tiene 16 px de margen exterior. Un solo render evita divergencias de iluminación y muestreo en bordes internos.

```sh
node --experimental-strip-types scripts/export-urban.mjs premium-r1/buildings.geojson premium-r1/glb 3
blender --background -t 4 --python-exit-code 1 --python scripts/render-urban.py -- \
  premium-r1/glb/manifest.json premium-r1/mosaico.png --grid 2 --margin 16 --scale 160 --center 390 -180
python scripts/slice-ortho.py premium-r1/mosaico.png premium-r1/ortho
```

El cortador requiere Pillow y genera WebP sin pérdidas de 512 px. El manifiesto registra origen, metros por píxel, centro de escena, dimensiones, matriz y procedencia. Con `SANTIAGO_PREMIUM_ORTHO_URL` o `VITE_PREMIUM_ORTHO_URL` apuntando al manifiesto se habilita un visor de exploración plana con pan, zoom y botones táctiles. Usa la cuadrícula ortográfica local con hasta 16 imágenes. XYZ y el mapa principal conservan su flujo. El exportador offline toma edificios sobre terreno plano. Para publicar una escena real con relieve, añade DEM autorizado, vías y vegetación a los datos offline y valida su proyección antes de generar el mosaico definitivo.

## Capturas y métricas reproducibles

En un equipo con acceso instala Playwright como herramienta local para la sesión y abre la revisión con las fuentes reales configuradas. Para el script local, instala la distribución de Chromium de Playwright o indica el binario existente con `CHROMIUM_PATH`.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node scripts/capture-premium.mjs https://anymuzzops.github.io/Santiago2D/ /tmp/providencia-capturas
```

El script conserva coordenadas de cámara, zoom, pitch y bearing en cada comparación mediante `?camera=lng,lat,zoom,pitch,bearing`. Entrega tomas general, residencial, torres, río y móvil de las tres representaciones. Registra respuesta de tiles, cámara confirmada, métricas y errores. Si el despliegue todavía corresponde a una revisión anterior o falta arquitectura en una toma, devuelve estado incompleto. Para validar el PR sin desplegarlo, usa el URL de la vista previa compilada con las fuentes reales. Con `SANTIAGO_SWIFTSHADER=1` se identifica la ejecución con WebGL por software.

### QA con datos sintéticos

Se usaron fixtures únicamente para verificar el código y no se incluyeron sus capturas como evidencia geográfica. El auditor MVT leyó cuatro tiles de QA y detectó un registro sin ID y 112 observaciones cercanas a bordes. El preparador teseló 1.265 huellas de QA. Blender y Pillow produjeron cuatro WebP de 512 px, con 1.515.182 bytes en total. Chromium comprobó la carga de los cuatro tiles, el zoom, cierre, intercambio de fuentes, fallback tras cambiar de modo y salir de la cobertura, un GLB con ancla dentro de la huella y el anclaje con un DEM de prueba de 590 m.

| Escena QA con SwiftShader | Edificios activos | Draw calls | Triángulos | Buffers y atlas activos | CPU del worker sumada | Primera celda |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Escritorio, LOD 2 | 220 | 12 | 48.390 | 6,91 MB | 339 ms | 1.335 ms |
| Móvil emulado, LOD 2 | 129 | 5 | 29.406 | 4,41 MB | 116 ms | 878 ms |
| Móvil emulado, LOD 2 con DEM | 208 | 12 | 46.342 | 6,64 MB | 402 ms | 2.676 ms |

Las cifras son muestras de la capa procedural. La memoria estimada excluye GLB, MapLibre, copias del driver y caché inactiva. Se ejecutaron `npm ci`, las 23 pruebas unitarias y `npm run build`. Vite conserva el aviso del tamaño del bundle de Three.js. La calidad visual y rendimiento del distrito **real** quedan sin verificar.

## Escalado a Santiago

1. Registra inventarios por sector usando las mismas celdas y un origen Mercator común. Versiona snapshot OSM, esquema, huellas, DEM, licencias, hashes y cámara. Publica manifests inmutables y actualiza un índice ligero tras verificar la nueva versión.
2. Divide los GeoJSON por sector antes de alcanzar 10.000 entidades o 12 MB. Para múltiples sectores, migra a una fuente indexada por tiles o PMTiles que sirva huellas completas. Conserva el trabajador de mallas, el origen, las familias y los límites por vista. Genera el complemento por lotes y conserva copias solo de versiones activas.
3. Presupuesta por tamaño de muestras reales y sesiones. Con el mosaico QA como referencia, 100 sectores de 1,52 MB ocuparían unos 152 MB por versión y 456 MB con tres versiones. Si 50.000 sesiones al mes descargaran un sector, serían unos 76 GB de salida antes de caché. Con tarifas **hipotéticas** de USD 0,02 por GB-mes y USD 0,09 por GB, esto equivale a unos USD 0,01 de almacenamiento y USD 6,84 de transferencia al mes, más solicitudes, CPU de render y CDN. Mide datos reales antes de elegir un servicio. GitHub Pages sigue sirviendo la app; los lotes grandes deben ir a almacenamiento versionado.
