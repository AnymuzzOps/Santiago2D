# Corrección y revalidación de Providencia · Fase 4.2

La [ejecución original](https://github.com/AnymuzzOps/Santiago2D/actions/runs/46552038462) descargó Geofabrik, verificó el extracto, teseló 1.787 de 1.787 huellas del distrito en 104 celdas y auditó cuatro tiles de Stadia. El ZIP adjunto contiene 5.461 huellas en 2.016.157 bytes. El validador local confirmó el inventario y el SHA-256 `c8f018724f43a82eb6349cb9287f2612402fac1b461b0cda2a9d75513211aa4c`.

## Qué falló

El informe original registra 116 edificios visibles en escritorio y 54 en móvil. En ambos dispositivos, `dem` y `exclusive` eran `true`, el motor mostraba fuente `osm` y LOD 2. Esos campos solo se escribían después de comparar el GeoJSON servido con su hash y de confirmar la cobertura completa, las huellas cargadas, Stadia activa y DEM decodificado. Por tanto, la activación inicial funcionó también desde el navegador localhost. No hace falta cambiar el bbox, la cámara ni relajar el DEM.

El último campo escrito en ambos casos fue la métrica del motor, justo antes de ocultar el panel y tomar la captura. El ZIP carece de ambas capturas, de `cartography` y de `fallback`. El fallo se localiza en el bloque de ocultar el panel y tomar o guardar la primera captura. La excepción original no quedó registrada, por lo que no puede distinguirse retrospectivamente la operación exacta.

La corrección usa el compositor de Chromium con un plazo acotado y respaldo de Playwright, toma una captura diagnóstica ante fallos y registra fases por separado. El informe incluye estado DOM, cámara, viewport, LOD, métricas, errores de consola, respuestas HTTP y solicitudes fallidas. Las URLs del informe carecen de query y datos de autenticación. La clave Stadia se aplica solo durante las peticiones de Playwright al origen HTTPS de Stadia. No se añade al build.

## Repetir Actions con el mismo GeoJSON

1. Abre **Actions → Prepare Premium District → Run workflow** en la revisión corregida. Para garantizar que los campos estén registrados en la interfaz, selecciona `main` después de integrar el PR.
2. Introduce `15441617890` en **reuse_artifact_id** y `c8f018724f43a82eb6349cb9287f2612402fac1b461b0cda2a9d75513211aa4c` en **expected_geojson_sha256**.
3. Abre la nueva ejecución y descarga `providencia-premium-<run_id>-<run_attempt>`. Revisa `stadia.json`, `captures/browser.json` y las imágenes. Si se ha vencido el [artifact original](https://github.com/AnymuzzOps/Santiago2D/actions/runs/46552038462/artifacts/15441617890), los campos vacíos ejecutan la ingesta nacional original.

```sh
gh workflow run prepare-premium.yml --ref main \
  -f reuse_artifact_id=15441617890 \
  -f expected_geojson_sha256=c8f018724f43a82eb6349cb9287f2612402fac1b461b0cda2a9d75513211aa4c
```

La reutilización descarga solo el ZIP del mismo repositorio con un token de lectura y extrae los tres archivos de datos autorizados. Compara el hash, la procedencia y el inventario. No reutiliza una marca de aprobación. La auditoría Stadia y Chromium vuelven a comprobar servicios por separado. Si falla cualquiera, la ejecución falla y publica los diagnósticos disponibles.

Solo cuando la nueva ejecución produzca `validation.json` y termine con éxito, abre el PR de datos con `public/premium/r1/{buildings.geojson,inventory.json,source.json,validation.json}`. El build ya conecta ese recurso con Pages si pasa las comprobaciones de la Fase 4.1. Esta corrección no publica los datos sin la nueva validación.

## Comprobación local de la corrección

Pasaron `npm ci`, 27 pruebas y `npm run build`. La ruta de reutilización extrajo el ZIP adjunto y verificó su hash sin descargar Geofabrik. La compilación local bajo `/Santiago2D/` sirvió sus bytes reales. Chromium pudo renderizar la arquitectura OSM y capturar el compositorio en escritorio. El proxy de Cloud devolvió HTTP 403 a las comprobaciones directas de Stadia y Mapzen; la validación local no autoriza la publicación.
