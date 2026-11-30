# Santiago2D 2.0 · Fase 2

La implementación parte de `c88949c` (merge del PR #28). Providencia conserva el encuadre inicial. Los límites ahora incluyen el Gran Santiago, los cerros del poniente y el frente andino. La cobertura depende del rectángulo de navegación y de los proveedores, sin un catálogo fijo de comunas.

## Fuentes y activación

| Fuente | Resolución y cobertura | Acceso, licencia y compatibilidad |
| --- | --- | --- |
| **Mapzen Terrain Tiles** | Cobertura mundial. La documentación de Tilezen indica SRTM a zoom medio y alto en esta latitud, con resolución nominal de entrada de unos 30 m y GMTED2010 en escalas generales. Una malla de píxel más fina no aumenta el detalle de la observación. | AWS Open Data ofrece PNG Terrarium XYZ de 256 px sin credencial. La app solicita hasta z14, por debajo del máximo documentado de z15. Se muestran créditos a Mapzen, USGS (SRTM/GMTED2010) y NOAA (ETOPO1), con enlace a condiciones y atribuciones. El registro público no publica una cuota ni un SLA para esta integración. [Registro AWS](https://registry.opendata.aws/terrain-tiles/) · [Fuentes](https://github.com/tilezen/joerd/blob/master/docs/data-sources.md) · [Atribuciones](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) |
| **Copernicus GLO-30** | DSM de unos 30 m con superficie de estructuras y vegetación. Cobertura global sujeta a disponibilidad de cada producto. | Los archivos de elevación requieren reproyección, codificación y alojamiento para servir XYZ a MapLibre. La licencia exige avisos específicos al redistribuir o adaptar. [Copernicus DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM) |
| **NASA SRTM / USGS** | Un segundo de arco (unos 30 m nominales). La cobertura incluye Santiago. | USGS documenta la distribución de los datos originales y el crédito. Para usar el producto independiente se necesita convertir y servir el recorte como Terrarium o Terrain RGB. [Catálogo USGS](https://www.usgs.gov/centers/eros/science/usgs-eros-archive-digital-elevation-shuttle-radar-topography-mission-srtm-1) |
| **Stadia Terrarium** | Cobertura global con tiles Terrarium de 256 px hasta z12. | Disponible para clientes en combinación con datasets facturables de Stadia, sujeto a los términos y créditos del proveedor. No se contrató ningún servicio. [Stadia Tilesets](https://docs.stadiamaps.com/tilesets/) |

Mapzen es el candidato integrado como opción. La política de red del entorno denegó el acceso a S3, Pages y Stadia. La configuración publicada de Cloud tampoco permitió agregar esos dominios. La cobertura, las respuestas y CORS de producción quedan por verificar y el sitio conserva el mapa plano por defecto.

1. Desde una red con acceso público, comprueba el PNG y su cabecera de CORS con una petición GET que envíe el origen de Pages. `Access-Control-Allow-Origin` debe aceptar ese origen. Usa DevTools para comprobar los tiles del centro de Santiago, Cerro Renca, Cerro Chena, Cerro Manquehue y la cordillera en el encuadre panorámico.

   ```sh
   curl -fsS -D - -o /dev/null -H 'Origin: https://anymuzzops.github.io' \
     'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/1244/2451.png'
   ```

2. Tras verificar el servicio, configura `SANTIAGO_DEM_PROVIDER=mapzen` en **Settings → Secrets and variables → Actions → Variables** del repositorio y ejecuta **Deploy GitHub Pages** desde `main`. Para la comprobación local usa `VITE_DEM_PROVIDER=mapzen`.
3. El relieve usa escala vertical 1×. `SANTIAGO_DEM_EXAGGERATION` o `VITE_DEM_EXAGGERATION` admiten valores de 0,5× a 1,5× por configuración. El botón **Relieve** alterna entre la superficie DEM y el mapa plano. Los errores de la fuente y la ausencia total de tiles en la carga inicial vuelven al mapa plano, con opción de reintentar.

Un DEM alternativo puede configurarse con `SANTIAGO_DEM_TILE_URL`, `SANTIAGO_DEM_ATTRIBUTION`, codificación, tamaño y zoom máximo. La URL debe ser HTTPS, contener `{z}`, `{x}`, `{y}` y ser pública para el navegador. El proyecto no necesita claves nuevas.

## Render y rendimiento

- **Terreno.** MapLibre carga los tiles por vista y zoom, aplica la superficie con `setTerrain` y reutiliza la misma fuente para iluminación y tintes de elevación. El azimut fijo de 315° alinea hillshade, iluminación de extrusiones y luz del GLB. La niebla y la paleta de altura ayudan a leer la distancia.
- **Vegetación.** El muestreo procedural usa parques, arbolado, matorral y bosque cuando están presentes en el esquema OpenMapTiles. La cuadrícula es determinista. Antes de dibujar se descartan puntos fuera de la vista y los que intersectan edificios, carreteras, puentes o agua en la cartografía visible. MapLibre agrupa las extrusiones por tile y apoya las copas y troncos sobre el relieve. Se registran por separado los orígenes `procedural` y `registrado`. Las sombras de contacto son aproximadas y no hay simulación forestal.
- **Árboles registrados.** El despliegue puede agregar un recorte GeoJSON con puntos `natural=tree` y su atribución con `SANTIAGO_TREE_GEOJSON_URL` y `SANTIAGO_TREE_ATTRIBUTION`. El sitio actual no tiene un inventario autorizado configurado. Para un inventario metropolitano conviene servir tiles vectoriales en lugar de aumentar el archivo GeoJSON.
- **Ciudad y agua.** Los edificios cartográficos se extruyen en metros, el GLB original consulta altura del terreno y los POIs conservan sus coordenadas. El río se dibuja desde `water` y `waterway` del proveedor. Los túneles etiquetados se ocultan de las calles superficiales, y los puentes se distinguen en planta. Sin cotas de tablero ni perfiles de ingeniería, los puentes siguen la superficie cartográfica y pueden verse drapeados. No hay simulación de reflejos.
- **Calidad.** Baja mantiene la malla DEM y omite hillshade, niebla y árboles. Media activa hillshade y niebla con hasta 144 árboles visibles. Alta agrega tinte por elevación, densidad y hasta 320 árboles. Las copas aparecen desde z14,8, los troncos y sombras al acercarse. Cada nivel limita la densidad del canvas a 1×, 1,5× o 2× respectivamente. La caché de tiles retenidos tiene un tope de 96 por fuente. El GLB usa instancing, carga diferida y exclusión por zoom y vista. Queda pendiente un presupuesto global de GPU y una prueba en hardware móvil real.

## Validación

Los tests unitarios cubren contratos DEM, cambio de calidad, orden de desmontaje y geometría y determinismo de la vegetación. Las capturas comparan el mismo mapa vectorial de prueba en la revisión anterior y en la Fase 2. El DEM de prueba permite comprobar el render y la recuperación de errores sin atribuir esas elevaciones a Santiago.

- `npm ci`, `npm test` (13 pruebas) y `npm run build` completados. Vite mantiene el aviso de tamaño del módulo Three.js.
- Playwright y Chromium comprobaron niveles distintos de elevación, distinción entre árboles registrados y procedurales, hillshade, vista superior e isométrica, los siete destinos del selector, cambio de calidad y alternancia del terreno. Se hicieron peticiones PNG y MVT válidas y se ejercitaron fallos HTTP 404 y 503 de la fuente DEM. No aparecieron errores JavaScript inesperados en las comprobaciones finalizadas.
- La prueba exploratoria de rendimiento a 640 × 480 usó WebGL por software con SwiftShader. Se observaron frames de 5 a 130 ms tras la carga en algunas muestras y pausas superiores a 3,5 s durante carga y cambios de calidad. La primera prueba de animación tampoco alcanzó más de dos eventos de render en 1,8 s. Estas cifras caracterizan este entorno emulado. El rendimiento en equipos con GPU queda por medir.

| Dispositivo | Antes | Después |
| --- | --- | --- |
| Chromium, escritorio (1024 × 650) | [Captura](screenshots/terreno/antes-escritorio.jpg) | [Captura](screenshots/terreno/despues-escritorio.jpg) |
| Chromium, móvil emulado (390 × 844) | [Captura](screenshots/terreno/antes-movil.jpg) | [Captura](screenshots/terreno/despues-movil.jpg) |
