# Fase 5 · Realismo urbano en Providencia–Costanera

## Alcance y diagnóstico

El commit `3b7a3f6` ya publicó en Pages el distrito con 5.461 huellas verificadas. Esta iteración compara dos builds contra ese mismo GeoJSON y conserva su SHA-256, DEM configurado, atribución ODbL y fallback vectorial. El inventario trae 37 huellas con etiqueta de altura, 3.026 con pisos, 38 con material de fachada y 326 con forma de cubierta. Los recuentos describen etiquetas presentes y pueden solaparse. Los materiales y detalles que faltan se representan de forma estimada. [Despliegue de la fase 4](https://github.com/AnymuzzOps/Santiago2D/actions/runs/46673505696)

El atlas anterior repetía dos variantes de panel por familia, incluso en grandes medianeras. La iluminación ambiente era uniforme y las copas tenían un único volumen prismático. La cartografía daba más peso gráfico a los bordes de las vías que al contraste entre asfalto, veredas y vegetación. El Mapocho depende de la geometría cartográfica del proveedor. Las fachadas reales, la reflectancia urbana, el detalle de veredas y las sombras entre edificios requieren fuentes o técnicas adicionales.

## Implementación

- **Arquitectura.** Atlas original con vidrio, hormigón, ladrillo y metal. Se aplican los materiales etiquetados cuando se reconocen. Las variantes incluyen paños de servicio sin ventanas, bandas de vidrio, zócalos, logias y terrazas estimadas. Las cubiertas incorporan remates en edificios planos. LOD 2 los incluye dentro del lote de la fachada y LOD 3 reserva las piezas volumétricas para vistas cercanas. Se conservan huellas, alturas y cubiertas informadas por OSM y los cimientos adaptados al DEM.
- **Luz.** Luz solar direccional con el azimut de terreno y relleno hemisférico de cielo y suelo. El atlas aproxima oclusión de contacto y rebajes en ventanas. Todavía faltan sombras proyectadas de edificios y oclusión entre objetos.
- **Vegetación.** Las copas usan tres volúmenes con siluetas y tonos variados. Los registros configurados conservan prioridad y procedencia. Las estimaciones se limitan a polígonos de parques, jardines o bosques del proveedor, y mantienen comprobaciones de edificios, vías y agua. El límite se cuenta por árbol aunque cambie la geometría por copa.
- **Suelo y río.** Asfalto gris cálido con bordes claros que sugieren veredas, superficies de parque más apagadas y un realce del cauce donde el proveedor entrega el eje fluvial. Las líneas de vías siguen procediendo de la cartografía y no delimitan veredas levantadas en campo. El acabado de vidrio, las superficies y los detalles son interpretaciones procedurales.

## Decisión tecnológica

| Opción | Calidad y rendimiento | Almacenamiento y escalabilidad | Licencias |
| --- | --- | --- | --- |
| MapLibre + Three.js por sector | Cámara libre, terreno y fallback integrados. Atlas y lotes permiten controlar draw calls. El material procedimental tiene un techo visual sin imágenes o modelos. | Reutiliza estilos, shaders y geometría. El coste se limita a teselas y chunks residentes. | ODbL para derivados de OSM y licencia propia para código y materiales originales. |
| GLB selectivos con Blender | Silueta fiel y materiales horneados donde exista referencia autorizada. LOD y compresión necesarios para carga móvil. | Almacenar modelos por sector y cargar bajo demanda, con reemplazo por la huella si falta un archivo. | Modelo propio o licencia explícita para modificación y redistribución. |
| Teselas prerenderizadas con Blender | Sombras horneadas y acabado estable en un conjunto de ángulos. Una cámara libre exige escenas adicionales o cambia la técnica. | El volumen crece con cada ángulo, iluminación y nivel de zoom. Conveniente para vistas curadas. | Exige permisos para todos los modelos, imágenes y texturas usados en los renders. |
| 3D Tiles y fotogrametría | Mayor continuidad visual cuando existe cobertura. Texturas y mallas densas elevan consumo de memoria, red y GPU. | Necesita niveles de error, compresión, carga por frustum y presupuesto de memoria. | Cada proveedor impone sus condiciones de visualización, atribución y tratamiento de datos. |

Se mantiene MapLibre y Three.js para navegación, terreno y fallback. La extensión de mayor valor es un catálogo pequeño de GLB verificables sobre huellas reales. Se evalúa 3D Tiles cuando exista cobertura licenciada y haya mediciones de peso y tiempo de carga en teléfonos.

### Fuentes que merece la pena evaluar

- **OSM y datos públicos locales.** OSM ya aporta huellas verificables. IDE Chile y portales municipales son candidatos para ortofotos, inventarios de arbolado y capas urbanas. Hay que revisar cobertura y permiso de redistribución por cada descarga. [Licencia de OSM](https://www.openstreetmap.org/copyright) · [IDE Chile](https://www.ide.cl/)
- **Materiales y modelos.** Texturas y HDRI CC0 de Poly Haven o ambientCG pueden mejorar acabados genéricos. Para edificios identificables, preferir GLB original con referencias autorizadas o un modelo cuya licencia permita publicar derivados. [Poly Haven](https://polyhaven.com/license) · [ambientCG](https://docs.ambientcg.com/license/)
- **Ortofoto y fotogrametría.** Sentinel-2 aporta contexto regional a 10 m en bandas seleccionadas, insuficiente para veredas o fachadas. La fotogrametría comercial se evalúa de acuerdo con los términos del proveedor. Las imágenes de Google Earth y SimCABA no forman parte de los assets del piloto. [Sentinel-2](https://sentiwiki.copernicus.eu/web/s2-mission) · [Políticas de Map Tiles API](https://developers.google.com/maps/documentation/tile/policies)

## Hoja de ruta para el Gran Santiago

1. Definir un índice de sectores y paquetes de huellas versionados con bbox, hash, licencia, fuente, cobertura y fecha. Resolver los objetos que cruzan bordes con IDs estables y conservar relaciones con huecos.
2. Cargar por viewport y zoom. Mantener la cartografía base hasta que todos los sectores visibles estén listos. Priorizar el centro del encuadre, cancelar peticiones obsoletas y limitar workers, caché y bytes residentes.
3. Mantener LOD de huella y cubierta en distancia, materiales en el tramo medio y geometría y GLB selectivos cerca. Dividir los paquetes de edificios, arbolado y materiales para gestionar sus actualizaciones por separado.
4. Combinar arbolado registrado y estimado con exclusiones geométricas en tierra. Medir la transición de copas estilizadas a mallas instanciadas. Probar sombras de contacto y horneado selectivo antes de añadir sombras dinámicas globales.
5. Medir en GPU de escritorio y móviles físicos, con Stadia y DEM activos. Comparar memoria, peticiones, p95 de cuadro, carga del primer sector y estabilidad al cambiar de sector. Ampliar por zonas según esos resultados y la auditoría visual.

## Reproducir la comparación

Sirve los builds de `3b7a3f6` y de esta revisión bajo `/Santiago2D/`, con el mismo TileJSON público, el mismo DEM y los mismos datos. El script exige la misma cámara y SHA-256 en ambos builds. Una clave opcional de validación tomada de `SANTIAGO_STADIA_KEY` se aplica del lado del navegador únicamente al origen HTTPS de Stadia. El informe registra si cartografía y DEM llegaron a activarse. La comparación oculta el panel de diagnóstico y el aviso central de red para que el área de estudio permanezca visible. La aplicación publicada conserva esos avisos.

```sh
node scripts/compare-providencia.mjs \
  http://127.0.0.1:4185/Santiago2D/ \
  http://127.0.0.1:4186/Santiago2D/ \
  /tmp/providencia-comparacion
```

## Resultados de la comparación

Las cuatro capturas usan la cámara `-70.6048,-33.4191,16.65,55,-20`, calidad media y el mismo GeoJSON. Los cambios visibles incluyen cubiertas con juntas y bordes, tonos de fachada menos uniformes y torres con acristalamiento diferenciado. El proxy de Cloud bloqueó Stadia y Mapzen en ambos builds, por lo que estas capturas permiten evaluar edificios y luz. Suelo, Mapocho y vegetación requieren repetir las tomas con cartografía y relieve activos.

| Perfil | Capturas | Edificios visibles | Draw calls | Triángulos | Memoria de geometría y atlas | p95 de intervalo RAF durante el gesto |
| --- | --- | --- | --- | --- | --- | --- |
| Escritorio 1200 × 800 | [Antes](evidencia-fase5/escritorio-antes.jpg) · [Después](evidencia-fase5/escritorio-despues.jpg) | 185 → 185 | 12 → 12 | 74.595 → 76.447 | 9,89 → 10,12 MiB | 283 → 300 ms |
| Móvil emulado 390 × 844 | [Antes](evidencia-fase5/movil-antes.jpg) · [Después](evidencia-fase5/movil-despues.jpg) | 98 → 98 | 11 → 11 | 70.965 → 72.229 | 9,47 → 9,63 MiB | 150 → 250 ms |

Son mediciones exploratorias de una pasada por perfil y revisión en Chromium con SwiftShader. El p95 de la pasada móvil subió y debe volver a medirse en un dispositivo físico con todos los servicios activos. El intervalo RAF incluye el navegador y el gesto, y la memoria reportada excluye cartografía, DEM y vegetación. Pasaron las 34 pruebas y el build. [Mediciones sin redondear](evidencia-fase5/rendimiento.json)
