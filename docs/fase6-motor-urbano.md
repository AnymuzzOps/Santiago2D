# Fase 6 · Motor urbano B6

La app principal, `?motor=A` y `?motor=B` conservan sus entradas. El piloto usa **`?motor=B6`**. B sigue siendo la referencia del PR #39, con un registro añadido del primer sector, final de la carga seleccionada y latencia de parseo.

## Qué se prueba

- Cámara ortográfica orbital con paneo, inclinación y rueda centrada en el cursor. Arrastre izquierdo desplaza, derecho gira, un dedo gira y dos dedos desplazan y acercan. Los tres presets recuperan la pose ortográfica de B para la comparación.
- Índice versionado con bbox geográfico y métrico por sector, URLs relativas y LOD grueso y cercano. `VITE_URBAN_SECTOR_INDEX` admite otro manifiesto HTTP con CORS. La cobertura y el origen proceden del índice. La extensión metropolitana requiere índices paginados por zona y contextos de terreno por sector que compartan bordes.
- Prioridad a la malla gruesa, retención mientras refina el sector y cancelación cuando deja de interesar. Tres cargas concurrentes y hasta tres intentos con espera progresiva. En el borde exterior se informa que acaba la cobertura disponible. Áreas sin datos topográficos conservan el fondo de horizonte.
- GLB Meshopt y KTX2 en el pipeline y los decodificadores de Three. Los 24 sectores referencian el mismo atlas KTX2 y reutilizan su transcodificación entre materiales. Las UV permanecen en los vértices y todos los sectores comparten la misma instancia de material de fachada. Los materiales de suelo, mobiliario y edificios singulares se conservan por separado. El límite de referencia es 18 MiB de buffers presupuestados. Se cuentan buffers de geometría CPU/GPU, mipmaps y framebuffer aproximados, no la VRAM del driver.
- Contraste ambiental con relleno de suelo y cielo y sombras de contacto instanciadas sobre el relieve. Siguiendo el enfoque de separar iluminación/material de Streets GL, se conserva el relieve, las calles y el material PBR Asphalt003 de A/B. La solución evita G-buffer y SSAO multipase por ahora. Realza el anclaje y la continuidad de formas desde altura media, pero no reproduce sombras de fachadas ni aporta fotografías de edificios reales.
- **Gran Torre Costanera** original del trabajo de la Fase 5.1, CC BY 4.0, colocada sobre su huella OSM, a 300 m según OSM. Se excluye la duplicación del lote principal y queda una malla gruesa de respaldo hasta cargar el GLB. Modelado y vidrio indicativos, no levantamiento arquitectónico. [Origen del modelo](https://github.com/AnymuzzOps/Santiago2D/pull/38) · [Huella](https://www.openstreetmap.org/way/1179710949)

## Generación y procedencia

```sh
GLTFPACK=/ruta/gltfpack node --experimental-strip-types scripts/pack-urban-sectors.mjs
npm test
npm run build
```

GLTFPack 1.3 nativo con BasisU escribe Meshopt y KTX2. El empaquetador reconstruye desde el recorte del PR #39, comprueba el SHA-256 de las 5.461 huellas y separa el atlas después de verificar identidad byte por byte. La `ATTRIBUTION.txt` conserva los créditos de OSM ODbL 1.0, DEM Mapzen, Asphalt003 CC0, el GLB CC BY 4.0 y los codecs. Los binarios Basis llegan desde la distribución versionada de Three en el build. [Procedencia del suelo y relieve](https://github.com/AnymuzzOps/Santiago2D/actions/runs/46684010827/artifacts/15505911650)

## OSM2World

El ensayo con la distribución oficial 0.4.0 se ejecuta sobre el mismo bbox. El adaptador conserva los 325 polígonos verificados, incluidos anillos interiores, y conserva las etiquetas de vías, rampas, puentes y árboles del contexto XML recortado. No vuelve a adquirir el PBF chileno. El contexto vivo de OSM puede diferir del snapshot del PR #39. OSM2World aporta semántica de cubiertas y perfiles viales, pero sus dimensiones por defecto deben distinguirse de medidas registradas. El GLB contiene vértices, materiales y triángulos contabilizados por el ensayo. [OSM2World 0.4.0](https://osm2world.org/blog/2025/01/21/release-0.4.0/)

Para la adopción metropolitana, el proceso reproducible debe conservar el modelo del terreno, costuras, procedencia y presupuestos por tesela. Pages sigue sirviendo el app y el piloto. Un almacenamiento de objetos estático con CORS, HTTPS, claves inmutables y cacheo por versión permite separar los paquetes grandes. Elegir proveedor y coste requiere conocer tráfico, tamaño de catálogo, egress, invalidación y retención. Se propone una prueba técnica antes de contratar.

### Resultado de la conversión

| Entrada o salida | Valor |
| --- | ---: |
| Huellas verificadas de entrada | 325 |
| Vías, puentes, vías peatonales | 357 / 10 / 135 |
| Árboles y elementos verdes de entrada | 237 / 29 |
| GLB directo | 157.009.656 B |
| Mallas, materiales, triángulos | 2.668 / 40 / 913.987 |
| Tiempo de conversión en Actions | 38,674 s |
| GLB de inspección optimizado | 7.839.836 B |

SHA-256 del GLB directo: `5978bb934ae1528bd98307815efede57349d53375d8f473b0fe5c9be85ddf4dc`. Las cantidades de entrada describen etiquetas OSM y no certifican la salida de cada objeto. La ejecución registró la relación incompleta `r15533903`. El visor de inspección encuadra el recorte y la exportación puede incluir vías que lo atraviesan. La toma usa la orientación común, con una extensión distinta y sin alineación al DEM de B6. [Conversión y descarga](https://github.com/AnymuzzOps/Santiago2D/actions/runs/47340424800/artifacts/15843042978) · [GLB optimizado](https://github.com/AnymuzzOps/Santiago2D/actions/runs/47340424800/artifacts/15843137928) · [Captura](evidencia-fase6/osm2world.jpg)

**Decisión.** Mantener el generador B6 para el paquete web. Evaluar OSM2World como generador offline de cubiertas, tableros de puente y perfiles de calle y vereda. El ensayo ya permite inspeccionar la forma de cubiertas, espacios verdes y malla viaria. Falta auditar visualmente y por identificador los puentes y veredas exportados, resolver relaciones completas, alinear cotas con el DEM y medir sus mallas por tesela. Los edificios resultantes usan atributos de mapa y materiales estimados. La licencia de OSM2World se verifica aparte de la de los datos ODbL y de los recursos de estilo. El piloto B6 distribuye sus propios activos, con los créditos de su inventario. [Licencia de OSM2World](https://github.com/tordanik/OSM2World/blob/master/LICENSE.txt) · [Licencias B6](../public/experimentos/ciudad/ATTRIBUTION.txt)

## Comparativa reproducible B / B6

En cada imagen B figura a la izquierda y B6 a la derecha. Tres cámaras ortográficas, mismo recorte de 325 huellas, suelo y DEM preparados en el PR #39, dos pasadas con orden alternado y contexto nuevo por visita. El modo comparativo fija el framebuffer en 740 × 740 y 374 × 374 para los perfiles de escritorio y móvil, respectivamente, y excluye los 47 sectores periféricos adicionales de B6. El navegador fue Chromium 156.0.8078.79 sobre ANGLE/Vulkan SwiftShader. Las mediciones móviles emulan pantalla y entrada táctil en la misma máquina.

| Perfil | Panorámica | Intermedia | Cercana |
| --- | --- | --- | --- |
| Escritorio | [Captura](evidencia-fase6/escritorio-panoramica.jpg) | [Captura](evidencia-fase6/escritorio-intermedia.jpg) | [Captura](evidencia-fase6/escritorio-cercana.jpg) |
| Móvil | [Captura](evidencia-fase6/movil-panoramica.jpg) | [Captura](evidencia-fase6/movil-intermedia.jpg) | [Captura](evidencia-fase6/movil-cercana.jpg) |

| Perfil y motor | Primer sector | Detalle seleccionado | Transferencia total | Buffers geom. CPU/GPU | Parseo acumulado | p95 al navegar |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Escritorio B | 0,81 s | 0,81 s | 1,34 MB | 4,59 MB | 116 ms | 183 ms |
| Escritorio B6 | 1,24 s | 3,05 s | 2,93 MB | 10,98 MB | 1.468 ms | 233 ms |
| Móvil B | 0,69 s | 0,69 s | 1,29 MB | 2,94 MB | 109 ms | 58 ms |
| Móvil B6 | 0,90 s | 1,36 s | 1,78 MB | 2,49 MB | 866 ms | 25 ms |

Medianas de seis visitas por combinación. El detalle seleccionado responde al presupuesto de cada motor. B6 conserva más geometría en pantalla, mientras B descarta sectores según su límite. La transferencia suma recursos de toda la página y los buffers geométricos estiman copias CPU/GPU. El parseo acumula tiempo de pared de operaciones que pueden solaparse e incluye la transcodificación en frío. Durante los desplazamientos de prueba ninguno de los motores tuvo muestras sin edificios. La repetición de gestos registró giro, inclinación y zoom alrededor del cursor, además de pinch táctil. Una respuesta HTTP 503 inyectada se recuperó con un reintento. [Datos brutos](evidencia-fase6/mediciones.json) · [Prueba de navegación](evidencia-fase6/navegacion.json)

Las panorámicas muestran la torre integrada en la silueta y mayor continuidad entre manzanas. A media distancia se distinguen mejor la base de los edificios y su contacto con el suelo. Persisten fachadas estimadas y ritmos repetidos. El coste frío de decodificar y refinar eleva la espera y la transferencia en ambos perfiles, y el p95 de escritorio empeora con SwiftShader. El ensayo carece de GPU física y teléfonos reales y de un umbral validado de realismo. Los resultados justifican mantener el motor experimental.

```sh
npm ci
npm run build
npx playwright install chromium
npm run preview -- --host 127.0.0.1
# En otra terminal
PASSES=2 node scripts/measure-city-phase6.mjs http://127.0.0.1:4173/Santiago2D/ /tmp/fase6
node scripts/check-city-navigation.mjs http://127.0.0.1:4173/Santiago2D/ /tmp/fase6-navegacion.json
```

Se puede repetir con `SANTIAGO_GPU=1` y `CHROMIUM_PATH` cuando se disponga de Chromium con GPU física. Confirmar el renderer de cada corrida antes de comparar. El estado de producción de Pages conserva su ruta por defecto tras fusionar. Para evaluar B6 se añade `?motor=B6` a la URL publicada.

## Tamaño y siguientes pruebas

Los 24 sectores del núcleo ocupan 1.814.724 bytes en GLB grueso y detallado. Los 47 sectores gruesos periféricos añaden 333.568 bytes y comparten el atlas de 17.981 bytes. Fuera del DEM disponible se usa la cota extrema más cercana como continuidad visual, con aviso en el visor. Esto no mide el peso de licenciados adicionales, terreno ni extensión metropolitana. Un ejercicio de capacidad de 2.000 a 5.000 sectores de densidad y tamaño equivalentes al núcleo estima **151–378 MB de GLB**, antes de sumar el suelo, el DEM y las texturas regionales. Es un escenario de almacenamiento y no un inventario de Santiago. Validar con varios barrios y tamaños de sector antes de fijar presupuestos de catálogo o de egreso.

La siguiente comparación debería separar los costes del primer transcode, la subida de buffers y los fotogramas de panorámica en una GPU real. Para ampliar la cobertura hay que paginar índices por distrito, medir el coste de navegación transfronteriza y preparar continuidad de DEM antes de extender el detalle. En el apartado gráfico conviene contrastar sombras horneadas por tesela y cubiertas semánticas con las mismas cámaras y con inventario individual de modelos y licencias.
