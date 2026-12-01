# Fase 5.1 · LOD, rendimiento y Gran Torre Costanera

## Qué cambió

Antes, el detalle dependía de los umbrales globales 15,45 / 15,70 / 17,10 de zoom, pitch mayor a 4° y la calidad elegida. Todos los chunks de un encuadre usaban ese mismo nivel. El motor recorría y transformaba las 5.461 huellas tras los cambios de vista. Además, el orden por distancia entraba en la clave de caché. Eso podía generar otra malla para el mismo conjunto de edificios.

Ahora el motor indexa una vez las huellas OSM en celdas de 180 m y consulta solo las celdas del encuadre. Por encima del umbral de entrada 14,85/8° y hasta el de salida 14,65/5°, selecciona el LOD por tamaño proyectado. Usa el percentil 70 de los lados proyectados de las envolventes, en píxeles CSS por celda. El material entra a 13 px y permanece hasta 9 px. El detalle volumétrico de calidad alta entra a 82 px y permanece hasta 62 px. Prioriza edificios visibles cerca del centro, mantiene un margen mayor para celdas residentes y firma la geometría por ID en orden estable. Cuando cambia la firma, conserva la malla anterior hasta recibir la sustituta. El cambio discreto al cambiar de malla sigue existiendo. No hay fundido con transparencia que pueda duplicar edificios.

Se reutiliza la selección en desplazamientos menores de 45 píxeles con la misma orientación y escala. Los anclajes DEM se memorizan hasta recibir un cambio de terreno. El worker no recibe pedidos adicionales durante movimiento. La cámara conserva las mallas residentes y el motor repinta por cambios efectivos de escena. Tras ocho cuadros lentos en un gesto, la calidad alta difiere LOD 3 hasta que termina el movimiento y transcurre el plazo de 650 ms. Los mipmaps reducen el aliasing del atlas a distancia. Los diagnósticos registran el tiempo de selección, los pedidos al worker, los cuadros enviados, los draw calls y el tiempo de envío CPU. El tiempo CPU de envío no mide el tiempo GPU. Cambios reales de cobertura, altura DEM, LOD o membresía pueden seguir requiriendo regeneración. El fallback del proveedor se mantiene fuera del distrito.

## Alternativa híbrida ejecutable

El catálogo local `public/premium/r1/landmarks.json` incorpora un GLB de ~100 KB para la Gran Torre Costanera. Se carga bajo demanda sobre la huella `way/1179710949` con ID interno `2359421898`. El ancla geográfica `[-70.6067915, -33.4169269]` cae dentro de la huella. El modelo usa 300 m y 64 pisos declarados como referencias. Su estrechamiento, coronación, divisiones y material son una interpretación original, no un levantamiento. El GLB usa cuatro materiales opacos y una textura de vidrio original incrustada. No requiere peticiones de texturas externas ni decodificador. Se publica bajo CC BY 4.0 con atribución a Santiago2D y procedencia de la huella OSM bajo ODbL 1.0. Cuando el GLB está disponible y verifica el ID, sustituye la malla procedimental del mismo edificio. Si falla la carga, queda la geometría anterior. [Huella y atributos OSM](https://www.openstreetmap.org/way/1179710949) · [Ficha CTBUH](https://www.skyscrapercenter.com/building/gran-torre-santiago/521) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

```sh
node --experimental-strip-types scripts/generate-costanera.mjs
```

La vegetación cercana usa dos lotes instanciados, troncos y copas, cargados al acercar la cámara. Conserva las exclusiones por agua, edificios y transporte, la distinción entre árboles registrados y estimados y su sombra de contacto cartográfica. El zoom medio conserva la representación MapLibre. La adaptación al terreno de árboles y edificios usa el mismo DEM.

## Materiales y límites

ambientCG y Poly Haven ofrecen materiales CC0 para asfalto, hormigón, ladrillo y grava. El proxy local bloqueó las descargas de ambos catálogos. Esta revisión incorpora muestras originales repetibles de asfalto, piedra, pasto y agua, porosidad y variación periódica, y una sombra de contacto desplazada bajo la huella OSM. Las texturas son procedurales. Quedan pendientes texturas externas y sombras horneadas. Para el siguiente prototipo, empaquetar las texturas por material en un atlas de baja resolución para distancia y cargar normales y roughness de mayor resolución solo para GLB cercanos. Hornear AO y sombras estáticas por modelo antes de añadir sombras dinámicas a todos los chunks. Un modelo emblemático trazable puede crecer a un catálogo por sector, con GLB y texturas independientes del paquete de huellas. [ambientCG](https://docs.ambientcg.com/license/) · [Poly Haven](https://polyhaven.com/license)

## Validación y lectura de los resultados

El workflow **Compare Premium Graphics** compara los dos commits con el mismo archivo de huellas. Ejecuta tres pasadas alternando el orden de las revisiones en panorámica, barrio y cercana para escritorio y móvil emulado. Exige Stadia y DEM activos y exige el GLB en la vista cercana nueva. Deja visibles los avisos de cartografía. Guarda capturas de la primera pasada y las métricas de todas las pasadas. Los diagnósticos registran el renderer real indicado por Chromium. La clave de Stadia se usa en la petición al origen autorizado y queda fuera del build y del informe.

Para repetir un perfil localmente, sirve ambos builds y selecciona `SANTIAGO_SCENE=panoramica|barrio|cercana`, `SANTIAGO_DEVICE=escritorio|movil` y `SANTIAGO_PASSES=3`. Ejecuta `node scripts/compare-providencia.mjs URL_ANTES URL_DESPUÉS DIRECTORIO`. Usa `SANTIAGO_GPU=1` para solicitar la GPU del equipo y confirma el renderer efectivo. Los perfiles emulados con SwiftShader sirven para comparar carga y detectar regresiones. Los objetivos de 60 FPS en escritorio y 30 FPS en teléfonos requieren ensayos en hardware físico, con GPU y los servicios activos.
