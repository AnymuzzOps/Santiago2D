# Corrección de capturas de Providencia

El [artifact de la ejecución 46660651121](https://github.com/AnymuzzOps/Santiago2D/actions/runs/46660651121/artifacts/15495345138) pasa la verificación de su ZIP y del GeoJSON. Conserva las 5.461 huellas reales, con 1.787 teseladas en 104 celdas. La auditoría independiente de Stadia leyó cuatro tiles. El informe de Chromium registra todas las comprobaciones funcionales aprobadas en ambos perfiles, con detección de arquitectura detallada a los 12.111 ms en escritorio y 7.502 ms en móvil. MapLibre y DEM respondieron con HTTP 200 en las peticiones registradas. Las métricas del renderer documentan geometría del worker y draw calls de Three.js. El informe no registra errores de consola ni solicitudes fallidas.

## Dónde falló

En escritorio fallaron las capturas detallada, cartográfica y diagnóstica. En móvil falló la detallada y el ZIP contiene las otras dos. El log de Playwright confirma que las fuentes ya estaban cargadas al vencer el plazo. El intento por CDP tenía su propio límite de 12 segundos y su error quedaba descartado al entrar al respaldo. Los intervalos entre los errores consecutivos de escritorio, de unos 24 y 25 segundos, son compatibles con ambos plazos agotados. La etapa identificada es la lectura de la superficie de Chromium. El informe previo no permite atribuirla con certeza a saturación de CPU, al compositor de Headless Shell o a otro factor del runner.

Three.js comparte el contexto WebGL de MapLibre. La capa arquitectónica repinta al reconciliar cambios de cámara, terreno o geometría del worker, y su método `render` no pide otro repaint. El fallo se reproduce en el informe también en el modo cartográfico, donde el detalle OSM ya estaba fuera de escena. Se conserva la calidad, el DEM y la configuración de workers. SwiftShader sigue siendo el renderer software de CI. [Logs originales](https://github.com/AnymuzzOps/Santiago2D/actions/runs/46660651121/job/142689055218)

## Qué cambia en CI

Playwright usa el Chromium completo fijado por su versión, en modo headless. Cada captura de revisión espera dos cuadros de navegador con un límite de 10 segundos. Los checks funcionales son específicos de cada modo y consultan el DOM a intervalos de 200 ms. La captura usa el compositor de CDP con codificación rápida y admite un segundo intento por Playwright. Cada intento tiene un máximo de 60 segundos y conserva su resultado, duración y error redactado. Una captura diagnóstica puede intentarse también si falla la espera de cuadros.

El informe `captures/browser.json` registra el renderer real, la versión de Chromium, CPUs lógicas, memoria, workers observados, eventos de contexto WebGL, dimensiones del canvas y duración de cada fase. El resumen de Actions muestra el resultado funcional y visual por perfil. La auditoría de Stadia sigue siendo obligatoria. Solo se conserva `validation.json` cuando aprueban las comprobaciones funcionales y las capturas requeridas y supera la auditoría independiente.

## Comprobación local

Pasaron las 34 pruebas, el build con el GeoJSON real y actionlint. El Chromium 156 del entorno, con SwiftShader confirmado por CDP, generó seis JPEG en el primer intento, entre 29 y 64 ms por captura. El proxy local impidió acceder a Stadia y Mapzen y descargar el Chromium fijado para CI. La prueba local aprobó las comprobaciones de OSM y detalle, devolvió un fallo funcional y no generó `validation.json`. Queda por medir la captura con el Chromium fijado en GitHub Actions y los servicios activos.

## Repetir después de fusionar

Abre **Actions → Prepare Premium District → Run workflow**, selecciona `main`, usa `mode=validate` y deja `refresh_extract=false`. Los tres valores de recuperación fijan la ejecución, el ZIP y el GeoJSON exactos.

```sh
gh workflow run prepare-premium.yml --repo AnymuzzOps/Santiago2D --ref main \
  -f mode=validate \
  -f reuse_run_id=46660651121 \
  -f reuse_artifact_id=15495345138 \
  -f expected_geojson_sha256=c8f018724f43a82eb6349cb9287f2612402fac1b461b0cda2a9d75513211aa4c \
  -f refresh_extract=false
```

El job `acquire` queda omitido. La recuperación usa los datos del ZIP y genera evidencia nueva. Revisa las dos columnas en el resumen y los intentos individuales en `captures/browser.json`.
