# Robustez de la ingesta OSM de Providencia

## Validar con los datos originales

En **Actions → Prepare Premium District → Run workflow**, selecciona la rama del PR mientras esté en revisión, o `main` después de integrarlo. Elige `mode=validate`, indica `reuse_run_id=46552038462` y deja `refresh_extract` desactivado. Puedes dejar `reuse_artifact_id` vacío si la ejecución contiene un único artifact de datos elegible. Para fijar exactamente el ZIP y el GeoJSON de la ejecución original, usa estos parámetros.

```sh
gh workflow run prepare-premium.yml --repo AnymuzzOps/Santiago2D \
  --ref desarrollo/robustez-ingesta-osm \
  -f mode=validate \
  -f reuse_run_id=46552038462 \
  -f reuse_artifact_id=15441617890 \
  -f expected_geojson_sha256=c8f018724f43a82eb6349cb9287f2612402fac1b461b0cda2a9d75513211aa4c
```

GitHub comprueba la pertenencia del artifact a la ejecución y el workflow compara los bytes del ZIP con el SHA-256 de la API. Después verifica el GeoJSON, cobertura, celdas, conteos, identificadores OSM y procedencia. La ejecución original documenta 5.461 huellas, 1.787 teseladas en 104 celdas. El ZIP original vence el 14 de diciembre de 2026 a las 22:24, hora de Santiago. [Artifact original](https://github.com/AnymuzzOps/Santiago2D/actions/runs/46552038462/artifacts/15441617890)

Configura `STADIA_API_KEY` en **Settings → Secrets and variables → Actions**. El job de validación reejecuta la auditoría Stadia y Chromium en escritorio y móvil, incluida la arquitectura OSM, el DEM Mapzen y el fallback. El archivo `providencia-premium-<run_id>-<run_attempt>` contiene `ingestion.json`, `stadia.json` y `captures/browser.json`. La publicación de datos requiere un workflow exitoso y una nueva evidencia `public/premium/r1/validation.json`.

## Preparar y reutilizar otros snapshots

- `mode=acquire` prepara solo la cartografía y publica `providencia-data-<run_id>-<run_attempt>`. Usa ese ID de ejecución más adelante con `mode=validate`. Si hay varios artifacts de adquisición vigentes, fija el ID del ZIP que quieres validar.
- `mode=both` prepara y valida en jobs separados. Con un ID de recuperación, omite la adquisición para mantener la compatibilidad con las instrucciones anteriores.
- Cuando se adquieren datos, Actions restaura el último PBF de Chile disponible para la rama según las reglas de caché de GitHub. Antes de extraer, comprueba de nuevo el MD5 de Geofabrik y el encabezado de replicación. Ante un caché ausente se descarga y verifica un snapshot antes de guardarlo. Si falla la verificación, el job falla. Usa `refresh_extract=true` para reemplazar un snapshot corrupto o actualizarlo. GitHub puede expulsar cachés inactivos.
- Cada descarga dispone de tres intentos, con pausas de 2 y 4 segundos para errores recuperables y límites de tiempo y tamaño. Cada intento fallido elimina la descarga parcial. La adquisición y la validación generan diagnósticos por separado.

El PBF nacional verificado se puede reutilizar para preparar sectores adicionales. El piloto de Providencia conserva su cobertura, el teselado y la atribución a OpenStreetMap, y los datos derivados conservan ODbL 1.0. [OpenStreetMap](https://www.openstreetmap.org/copyright) · [Geofabrik](https://download.geofabrik.de/south-america/chile.html)
