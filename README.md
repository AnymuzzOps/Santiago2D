# Santiago2D

Mapa interactivo de Santiago de Chile en MapLibre. La cámara parte en Providencia y puede recorrer el Gran Santiago. La vista isométrica combina huellas vectoriales, alturas estilizadas y un estudio arquitectónico original en Three.js.

## Desarrollo local

Requiere Node.js 22 o posterior.

```sh
npm ci
cp .env.example .env.local
npm run dev
npm test
npm run build
```

Abre `/Santiago2D/`. Sin una URL vectorial configurada, la app muestra la maqueta interactiva local. Para activar la cartografía, configura `VITE_TILE_URL` con un TileJSON o una plantilla XYZ y `VITE_TILE_ATTRIBUTION` con los créditos del proveedor. El estilo espera las capas OpenMapTiles `water`, `park`, `building`, `transportation` y `place`.

- **Cámara.** El selector ofrece 2D, la vista inicial isométrica y un encuadre del Cerro San Cristóbal. La brújula recupera el norte. La animación respeta la preferencia de movimiento reducido.
- **POIs.** `VITE_ENABLE_POI_EDITOR=true` permite capturar coordenadas con clic derecho o Alt + clic en el mapa vectorial. Los marcadores manuales tienen su propio interruptor, `VITE_ENABLE_MANUAL_POIS`, apagado por defecto.
- **Edificio piloto.** El GLB versionado se genera a partir de geometría original con `node --experimental-strip-types scripts/generate-pilot-model.mjs`. La escena es ilustrativa. Las alturas del diorama se estilizan a partir de los datos disponibles.
- **Visor WebP.** `VITE_ENABLE_RENDERED_TILE_VIEWER=true` añade un control para abrir el visor. Coloca tiles autorizados en `public/rendered-tiles/scene/{z}/{x}/{y}.webp` y efectos opcionales en `public/rendered-tiles/fx/{z}/{x}/{y}.webp`. Consulta el [contrato de tiles](docs/rendered-tiles-architecture.md).
- **Relieve.** La app acepta un servicio HTTPS de tiles DEM PNG, junto con su atribución, codificación, tamaño y zoom máximo. La configuración está vacía por defecto. Los candidatos y criterios de activación están en la [auditoría 2.0](docs/santiago2d-2.0.md#relieve).

## GitHub Pages

La publicación desde `main` conserva la ruta `/Santiago2D/`. Configura la autenticación de dominio en Stadia para el host `anymuzzops.github.io`, usando el subdominio exacto. Configura la variable del repositorio `SANTIAGO_TILE_URL` con `https://tiles.stadiamaps.com/data/openmaptiles.json`. Si cambias de proveedor, configura también `SANTIAGO_TILE_ATTRIBUTION`. Comprueba respuestas de TileJSON y MVT desde el navegador en Pages. [Documentación de Stadia Maps](https://docs.stadiamaps.com/authentication/#domain-based-authentication).

GitHub Pages usa autenticación por dominio para Stadia. El secreto `STADIA_API_KEY` se reserva para el workflow de validación y queda fuera del build público.

Pages usa Mapzen como DEM predeterminado. Para usar un DEM alternativo aprobado, configura `SANTIAGO_DEM_TILE_URL` y `SANTIAGO_DEM_ATTRIBUTION`. Los valores predeterminados para un servicio alternativo son Terrarium, 256 px y z12. Las variables `SANTIAGO_DEM_ENCODING`, `SANTIAGO_DEM_TILE_SIZE` y `SANTIAGO_DEM_MAX_ZOOM` permiten ajustar ese contrato.

[Publicación del distrito premium de Providencia–Costanera](docs/publicacion-providencia.md)

[Auditoría, pruebas y roadmap 2.0](docs/santiago2d-2.0.md) · [Zona premium de Providencia](docs/premium-zone-plan.md)

[Motor de terreno, fuentes, activación y resultados de la Fase 2](docs/terreno-real.md)

[Motor de arquitectura urbana, pipeline offline y capturas de la Fase 3](docs/arquitectura-urbana.md)

[Distrito premium de Providencia, auditoría ejecutable y pipeline de la Fase 4](docs/distrito-premium.md)

[Activación real de Providencia y revisión de artifacts](docs/activacion-providencia.md)

[Corrección de Chromium y reutilización del artifact de Providencia](docs/correccion-providencia.md)

[Reintentos, caché y validación con un ID de ejecución](docs/robustez-ingesta-osm.md)
