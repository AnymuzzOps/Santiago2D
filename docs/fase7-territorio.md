# Territorio de Santiago Next

La extensión se genera con el GeoJSON publicado y verifica su SHA-256 contra el índice del motor. Sus huellas pertenecen a la misma colección OSM/Geofabrik de 5.461 registros. Se conserva el recorte y cada recurso de B6. La prueba de B7 con la misma cámara y cobertura excluye tanto el halo anterior como la extensión.

El exportador compara la envolvente de cada huella con el límite de la generación original y añade solamente huellas fuera del halo existente. Clasifica por la misma cuadrícula métrica de 180 m y agrupa 4 × 4 celdas por región. Las partidas con geometría inválida o fuera del rango admitido se excluyen del modelo y su número queda registrado en el manifiesto. Cada sector contiene índices de hasta 32 edificios por GLB y comparte un material opaco con color por vértice. Los techos se conservan por tipología. Las alturas usan etiquetas OSM cuando están disponibles y estimaciones del generador cuando faltan. No se afirma cobertura fuera del archivo validado.

La superficie exterior prolonga la altura del borde del DEM Mapzen en el sistema de coordenadas del piloto. Reutiliza las muestras del borde para ensamblar el terreno. Esta superficie es una aproximación y solo se muestra fuera de la comparativa de cobertura piloto. El conjunto actual no introduce nuevas calles o superficies de agua fuera de la cartografía local publicada. La extensión a comunas completas requiere añadir fuentes geográficas y elevaciones verificadas al índice antes de exportar.

Los GLB se generan al compilar. No requieren una descarga, gltfpack ni una copia de los binarios en Git.

~~~sh
npm run build
node scripts/check-santiago-territory.mjs
~~~
