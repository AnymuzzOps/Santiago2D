# Santiago2D 2.0 · primera actualización

## Auditoría e implementación

La referencia de partida es `7e1ec4c`, en `main`.

| Área | Hallazgo | Cambio |
| --- | --- | --- |
| React y CSS | La cabecera y la tarjeta reducían el área de exploración. El diorama también movía la cámara, compitiendo con los presets. | Mapa a pantalla completa, controles flotantes, escala y atribuciones. `GameMap` controla las transiciones y `DioramaLayer` se dedica al render. |
| Cartografía | El estilo depende del esquema OpenMapTiles. Había contornos, sombras y falsos brillos de azotea superpuestos. Los polígonos del cerro no representaban elevación. | Se conserva el esquema, con una paleta urbana más sobria y menos capas duplicadas. Se retiraron los polígonos y las curvas de nivel ficticios. Los edificios con una altura disponible usan sus metros de origen y los demás reciben una altura ilustrativa. |
| Cobertura | Los límites de navegación estaban cerca del encuadre piloto. | Providencia conserva su cámara inicial. Los límites regionales son configurables e independientes del recinto premium. |
| Three.js | El diorama base solo podía dibujar volumen desde las huellas. | Una capa personalizada comparte el contexto WebGL de MapLibre. Carga un GLB original de 13 KB con geometría instanciada por material, lo ubica en metros sobre Mercator, evita dibujarlo fuera de la vista y libera recursos al desmontarse. La geometría fuente sirve también de respaldo. |
| Tiles WebP | El prototipo construía URLs sin solicitarlas y la cámara mezclaba unidades de diferentes zooms. | Descarga y decodificación real, caché LRU con límite de concurrencia, manejo de ausencias y cálculo XYZ con zoom fraccional. La escena se abre de forma explícita desde el mapa principal. |
| POIs y fallback | El editor y los marcadores estaban acoplados a la sección visual. Una fuente inválida podía dejar el mapa vacío. | Los POIs manuales se habilitan por separado. Se conserva el editor y es posible abrir la maqueta ante errores de la fuente vectorial. |
| Despliegue | Stadia se compilaba desde un secret de Actions. El navegador podía leer esa URL pública. | El workflow admite una URL de dominio registrada en Stadia y conserva la configuración heredada como transición. Se publican las atribuciones con enlaces y se ejecutan los tests antes del build. |

### Dependencias

Se compararon las versiones bloqueadas con las versiones estables del registro. MapLibre subió de 5.24.0 a 6.20.0 para cubrir el [aviso crítico de sanitización](https://github.com/advisories/GHSA-jrc7-96c5-q579). La migración exigió importar los nombres directamente y publicar el worker como asset explícito bajo el prefijo de Pages. Vite pasó de 7.3.3 a 7.3.8 en la misma major. Se ajustaron dependencias transitivas con `npm audit fix` sin forzar otras majors. Se agregó Three.js 0.187.0 y sus tipos de la misma versión.

Se mantuvieron React 19.2.6 y TypeScript 5.9.3. Vite 8 y TypeScript 7 tienen cambios de major ajenos a esta migración. El worker, MapLibre y Three.js viajan como recursos separados. El build sigue avisando del tamaño de los módulos de render, que deben medirse en dispositivos reales.

## Relieve

| Fuente | Evaluación |
| --- | --- |
| Copernicus GLO-30 | DSM de unos 30 m, con superficie de vegetación y estructuras. Los datos tienen condiciones y avisos específicos para distribución o modificación. La descarga de datos debe convertirse en tiles RGB de elevación para esta app. [Copernicus DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM) |
| SRTM 1 Arc-Second Global | Datos de unos 30 m. Candidato para generar una pirámide controlada a partir de un recorte local, con crédito al USGS. [Catálogo USGS](https://data.usgs.gov/datacatalog/data/USGS%3AEROS5e83a3ee1af480c5) |
| Stadia Terrarium | Servicio global listo para MapLibre, 256 px hasta z12. Se ofrece junto con datasets facturables de Stadia y requiere los créditos de las fuentes de elevación. [Stadia Tilesets](https://docs.stadiamaps.com/tilesets/) |
| Mapzen Terrain Tiles | Dataset global en AWS Open Data, con Terrarium y atribución por fuente. Confirmar los orígenes y créditos para el área y zooms publicados. [Registro AWS](https://registry.opendata.aws/terrain-tiles/) · [Créditos de Tilezen](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) |

El DEM queda configurable y desactivado en el despliegue por defecto. Falta confirmar un endpoint autorizado desde el origen de GitHub Pages, con PNG XYZ, CORS, cobertura y créditos para Cerro San Cristóbal, Parque Metropolitano y el resto del área navegable. El proxy del entorno impidió verificar solicitudes externas a GitHub Pages, Stadia y AWS. No se descargaron datasets externos ni se activó una fuente sin validar.

## Validación

- Instalación limpia, compilación TypeScript/Vite y auditoría de dependencias. Ocho pruebas unitarias cubren coordenadas Mercator, wrap XYZ, zoom fraccional, prefijo de Pages, cola, deduplicación, archivos ausentes y expulsión de caché.
- Playwright con Chromium y WebGL por software en escritorio (1440 × 900) y móvil emulado (390 × 844). Se ejercitaron los presets, escala, atribución, pantalla completa en escritorio, editor de POIs, carga HTTP del GLB y visor WebP con pan, zoom y tiles 404 intencionados. Los tiles vectoriales, WebP y glifos se sirvieron como fixtures de prueba.
- Se comprobó la maqueta sin configuración, la carga de un DEM Terrarium sintético y el retorno al mapa sin relieve ante HTTP 503.
- La comparación usa la misma cartografía sintética en ambas versiones. Las capturas documentan interfaz y composición local. La autenticación real, la calidad visual de los tiles de producción y el rendimiento en hardware móvil quedan pendientes.

### Capturas

| Dispositivo | Antes | Después |
| --- | --- | --- |
| Escritorio | [MVP](screenshots/antes-escritorio.jpg) | [Santiago2D 2.0](screenshots/despues-escritorio.jpg) |
| Móvil | [MVP](screenshots/antes-movil.jpg) | [Santiago2D 2.0](screenshots/despues-movil.jpg) |

[Estudio GLB de Providencia](screenshots/detalle-modelo.jpg) · [Visor WebP con cobertura parcial](screenshots/visor-webp.jpg)

## Roadmap

1. **Validar producción y relieve.** Confirmar Stadia por dominio, retirar la clave heredada, comprobar créditos y validar puntos de elevación entre la cuenca y Cerro San Cristóbal. Si el servicio no cumple, generar una pirámide de un recorte autorizado de SRTM o Copernicus, con licencia y procedencia registradas.
2. **Densificar el piloto en Providencia.** Procesar huellas, alturas, usos y parques por distrito. Distinguir alturas medidas, estimadas y desconocidas. Generar variantes propias de fachadas, techos y arbolado y limitar los modelos manuales a los elementos más visibles.
3. **Automatizar por celda.** Versionar entradas, licencias y manifiestos geográficos. Agrupar instancias por malla y material, definir niveles de detalle, cargar celdas por cámara y medir peso, latencia, frames y memoria. Renderizar WebP en lotes, verificar coincidencia geográfica y bordes antes de publicar.
4. **Extender por comunas.** Reutilizar el mismo pipeline y ampliar por etapas, con una validación común de cobertura, topografía, estilo y rendimiento.
