# Contrato de tiles WebP

El visor experimental se abre desde el mapa principal al activar `VITE_ENABLE_RENDERED_TILE_VIEWER`. Usa una cámara Mercator XYZ con tiles de 512 px, niveles 14 a 17 y centro inicial en Providencia. La escala fraccional conserva el punto bajo el puntero y redondea los bordes en píxeles físicos para evitar líneas entre imágenes contiguas.

| Ruta dentro de `public/rendered-tiles/` | Contenido |
| --- | --- |
| `scene/{z}/{x}/{y}.webp` | Escena georreferenciada. Calles, edificios, agua y vegetación estáticos. |
| `fx/{z}/{x}/{y}.webp` | Efectos transparentes opcionales en las mismas coordenadas. |

La interfaz y la interacción pertenecen a React. Los dos canvas comparten cámara y mantienen la composición independiente. El cliente limita la caché a 64 entradas resueltas y ocho solicitudes simultáneas, reutiliza las solicitudes en curso y reintenta un tile faltante al volver a consultarlo tras 30 segundos. Cerrar el visor cancela las descargas pendientes. Los archivos faltantes dejan espacios sin pintar y la interfaz indica cobertura parcial o ausente.

El pipeline del piloto debe entregar una pirámide **XYZ** en EPSG:3857. Una vista oblicua horneada necesita una proyección y un contrato propios para mantener la coherencia con la cartografía. Para este visor, la salida debe alinear puntos de control con el mapa y mantener continuidad entre tiles y zooms antes de ofrecerse como escena pública.

La aplicación respeta el prefijo `/Santiago2D/` al pedir imágenes. La distribución actual incluye el visor, sin una pirámide cartográfica publicada. Consulta el [roadmap](santiago2d-2.0.md#roadmap) para el plan de generación.
