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
