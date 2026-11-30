# Santiago2D 2.0 · Fase 3

## Integración

La fase parte de `af340d4`, que integra el PR #29. `GameMap` agrega el selector **Representación**. **Cartográfica** conserva las huellas en planta, **Diorama** conserva las extrusiones y el GLB de estudio de la fase anterior, y **Arquitectura detallada** sustituye las huellas elegibles de la zona piloto por geometría generada.

El motor detallado trabaja en la zona continua Los Leones–Costanera de Providencia, entre longitudes −70,622 y −70,587 y latitudes −33,432 y −33,406. El rectángulo de navegación de la fase 2 mantiene la exploración metropolitana. MapLibre sigue resolviendo calles, agua, datos vectoriales, terreno, cartografía y créditos. El visor WebP conserva su ruta y proyección XYZ.

| Módulo | Responsabilidad |
| --- | --- |
| `urban/footprints.ts` | Validación de huellas, normalización, atributos, proyección, anclas de elevación y LOD |
| `urban/roofs.ts` | Triangulación con patios interiores, planos y orientación de cubiertas |
| `urban/materials.ts` | Seis familias, paletas, atlas de color y atlas de rugosidad y metalicidad |
| `urban/mesh.ts`, `geometry.worker.ts` | Construcción de fachadas, techos y accesorios fuera del hilo principal |
| `urban/renderer.ts`, `cache.ts` | Selección espacial, reemplazo por ID, render, caché, liberación y métricas |
| `ArchitectureLayer`, `GameMap`, `VegetationLayer` | Activación, representación y exclusión de árboles sobre huellas de origen |

## Geografía y atributos

OpenMapTiles publica en la capa `building` los campos `render_height`, `render_min_height`, `colour` y `hide_3d`. Los dos primeros son valores derivados por el proveedor. Un MVT puede incluir un ID de entidad aparte de sus atributos. Stadia documenta la compatibilidad con OpenMapTiles y un zoom nativo máximo de 14. La red del entorno rechazó el acceso directo al endpoint de Stadia y al extracto de OSM, por lo que la versión exacta de su esquema, los IDs y la densidad de huellas utilizables de Providencia siguen por comprobar en producción. [Esquema OpenMapTiles](https://openmaptiles.org/docs/schema/#building) · [Tiles de Stadia](https://docs.stadiamaps.com/vector/)

El reemplazo exige ID numérico estable y una huella elegible dentro de un tile canónico z14, con un margen interior para descartar recortes. Los IDs sustituidos se excluyen del relleno y de la extrusión de MapLibre mientras su malla está activa. Las entidades sin ID, las huellas demasiado complejas o cercanas a límites de tile y las piezas no elegibles conservan la representación cartográfica. Para renderizar huellas grandes entre tiles con alta fidelidad se necesita una fuente de polígonos completos y una unión fiable con los IDs del proveedor.

El motor prioriza altura registrada, número de pisos, altura derivada del proveedor y, por último, una estimación determinista a partir de dimensiones e ID. Registra la procedencia en `heightOrigin`. Los tipos, usos y materiales se aplican cuando están disponibles. Si faltan, la tipología y la apariencia se infieren como decisiones artísticas. Las fachadas son interpretaciones generadas. Se admiten polígonos irregulares, multipolígonos y patios.

Para incorporar etiquetas OSM como `roof:shape`, `roof:height`, `roof:direction`, `roof:material`, `building:material` y `building:levels`, configura `VITE_URBAN_ATTRIBUTES_URL` o la variable de Actions `SANTIAGO_URBAN_ATTRIBUTES_URL`. El JSON debe tener los IDs **ya conciliados con el MVT activo** como claves y las etiquetas autorizadas como valores. Verifica coincidencia de ID y geometría antes de publicar. Los datos de OSM mantienen atribución y condiciones ODbL. Conserva la procedencia y las condiciones de redistribución del extracto y de las bases derivadas. El PR no incluye ningún extracto externo. [Licencia y atribución de OpenStreetMap](https://www.openstreetmap.org/copyright)

## Modelado y presupuesto

- Las casas, departamentos, comercios, torres, construcciones históricas e industriales tienen paletas, tamaños de vano y patrones de fachada propios. Los patrones incluyen puertas, vitrinas y ventanas. Los accesorios cercanos incluyen balcones, barandas, toldos, repisas, chimeneas y equipamiento de cubierta, agrupados en `InstancedMesh`.
- Las cubiertas planas, a dos aguas, a cuatro aguas y piramidales respetan la orientación de las huellas compatibles. Las cubiertas de una pendiente triangulan las plantas irregulares. Una huella irregular o con patio que no admite una cubierta compleja recibe una cubierta plana triangulada. Los patios quedan abiertos.
- Los atlas originales de 256 × 256 emplean UVs compartidas y variaciones por familia, con patrones para ladrillo, teja y metal y valores PBR diferenciados para vidrio y superficies mates. El render comparte el azimut solar del terreno. El sombreado y los reflejos están estilizados. Quedan pendientes mapas normales, oclusión dedicada y sombras urbanas proyectadas en vivo.
- Con DEM, la cota máxima muestreada fija el alero y la mínima lleva la fundación al suelo en el lado bajo. Los edificios elevados respetan su cota inferior declarada. El muestreo se realiza sobre vértices y centro de la huella y se cuantiza a 0,5 m para reutilizar la geometría. Mientras el DEM de la zona no entrega una elevación usable, se conserva la extrusión base.
- El motor divide la zona en celdas de 180 m y prioriza las huellas cerca de la cámara. Agrupa hasta 12 celdas activas y conserva hasta 20 mallas, con dos trabajos simultáneos en un worker, 100.000 vértices por malla y límites de 110, 220 o 300 edificios según calidad. La selección incluye margen de pantalla, y Three aplica frustum culling a las mallas. La caché libera geometría e instancias al expulsar entradas y se desarma al salir del modo.
- LOD 0 usa MapLibre. LOD 1 incorpora cuerpo y cubierta. LOD 2 añade fachada UV. LOD 3 añade accesorios y acabados cercanos. La histéresis reduce cambios alrededor de los umbrales. El nivel anterior de una celda permanece mientras se prepara su reemplazo. En vistas altas se limita el despiece a 24 filas por fachada para contener la geometría.

Quedan por medir los límites en GPU reales, consolidar sombras y mejorar cimientos de terreno con cortes abruptos. No se ha validado la cobertura de 100 edificios **reales**. La prueba local usa huellas sintéticas identificadas y no las incorpora al sitio.

## Pipeline offline y WebP

Node reutiliza el mismo generador en lotes para producir GLB con atlas de color original, manifiesto de celdas y un `attributes.json` de coincidencias verificadas. Una entrada requiere un GeoJSON con `FeatureCollection`, IDs numéricos y `provenance.source` y `provenance.license`. Las entidades con `properties.matched_vector_id` igual a su ID alimentan el archivo complementario. El exportador conserva los metros en el plano Mercator local y usa terreno plano para el archivo GLB. Para un render urbano con DEM offline debe incorporarse el muestreo del terreno autorizado a ese pipeline.

```sh
node --experimental-strip-types scripts/export-urban.mjs fuente.geojson destino 3
blender --background -t 4 --python-exit-code 1 --python scripts/render-urban.py -- \
  destino/manifest.json destino/ortografica.webp --scale 320 --center 390 -180
```

Blender genera una toma ortográfica de 512 px, junto con origen, centro, escala y matriz de cámara. La toma sirve para verificar la exportación y el render. Una futura cuadrícula oblicua debe fijar matriz, metros por píxel, azimut, luz y origen de la cuadrícula y usar un margen de render para garantizar continuidad. Las coordenadas de escena se convierten a píxeles con esa matriz, un contrato distinto de la pirámide XYZ EPSG:3857 que consume el visor actual. La toma de prueba no se coloca en `public/rendered-tiles`.

## Validación

`npm ci`, `npm test` y `npm run build`. Las 18 pruebas cubren proyección, procedencia, teselación con patios, orientación de cubierta, integración de cotas, LOD y liberación de caché, además de la cobertura existente. Las 18 pruebas también pasaron en Node 22. En la vista previa compilada se verificó el worker con nombre versionado bajo `/Santiago2D/` y se cargaron 162 edificios de prueba en el encuadre inicial. Vite mantiene el aviso de tamaño para el módulo Three.js.

Las capturas antes y después usan la misma cámara y el mismo MVT sintético en Chromium. Se ejercitaron el cambio de representación, la salida del piloto, la restauración de la extrusión, la carga del worker, las solicitudes MVT y Terrarium y el ajuste a un DEM sintético de 590 m. Los resultados de la capa de arquitectura se informan aparte del resto de MapLibre. Las cifras son de SwiftShader y sirven para comprobar el pipeline, sin extrapolar a una GPU de escritorio o móvil.

| Vista | Antes | Después |
| --- | --- | --- |
| Escritorio 1024 × 650 | [Captura](screenshots/arquitectura/antes-escritorio.jpg) | [Captura](screenshots/arquitectura/despues-escritorio.jpg) |
| Móvil 390 × 844 | [Captura](screenshots/arquitectura/antes-movil.jpg) | [Captura](screenshots/arquitectura/despues-movil.jpg) |

[LOD 3](screenshots/arquitectura/detalle.jpg) · [Toma ortográfica generada en Blender](screenshots/arquitectura/ortografica.webp)

| Prueba de arquitectura | Edificios activos | Draw calls | Triángulos enviados | Buffers y atlas activos | CPU del worker sumada | Primera celda |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Escritorio, LOD 2 | 220 | 12 | 48.606 | 6,94 MB | 712 ms | 1.316 ms |
| Escritorio, LOD 3 | 251 | 22 | 139.614 | 8,30 MB | 164 ms | 324 ms |
| Móvil emulado, LOD 2 | 220 | 11 | 48.776 | 7,00 MB | 497 ms | 859 ms |
| Móvil emulado, LOD 2 con DEM | 203 | 12 | 45.260 | 6,50 MB | 731 ms | 1.462 ms |

**Medición exploratoria.** Doce frames forzados en LOD 3 sobre SwiftShader variaron entre 3 y 1.021 ms, con mediana de 496 ms, aproximadamente 2 FPS equivalentes. Blender procesaba el lote offline a la vez. La medición es tiempo de espera al evento de render, con trabajo de MapLibre y del navegador, y no tiempo puro de GPU. La estimación de memoria cuenta atributos de malla, instancias y atlas activos y excluye MapLibre, copias del driver y celdas retenidas. `santiago-urban-metrics` emite las cifras de la capa para repetir el diagnóstico.

El lote offline procesó 1.265 huellas sintéticas y generó 67 archivos GLB. El PNG original se incluye dentro del GLB como textura de color. La etapa Blender usa Cycles por CPU. La salida ortográfica conserva un manifiesto de posición y cámara. [Manifiesto de la toma](screenshots/arquitectura/ortografica.json)
