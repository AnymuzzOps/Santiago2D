# Activación real de Providencia · Fase 4.1

Esta revisión parte de `79f0a24`, que integra el PR #31. La activación con datos reales permanece pendiente. El intento local de descarga falló con HTTP 403 antes de recibir el extracto. El registro de ejecución local fue `{"stage":"download","exitCode":22}`. El repositorio todavía carece de GeoJSON, conteos reales, cobertura medida o capturas reales nuevos.

## Ejecutar la preparación

1. Revisa e integra el PR que incorpora el workflow. GitHub solo acepta `workflow_dispatch` si el workflow está en la rama predeterminada. [Eventos de GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)
2. En GitHub abre **Actions → Prepare Premium District → Run workflow**, selecciona **main** y confirma. La alternativa por CLI es `gh workflow run prepare-premium.yml --ref main`.
3. Abre la ejecución y descarga `providencia-premium-<run_id>-<run_attempt>`. Si falla, revisa el primer paso rojo y los JSON disponibles. `ingestion.json` indica la etapa de OSM, `stadia.json` registra el acceso a tiles y `captures/browser.json` distingue problemas de carga, DEM y fallback.
4. El auditor utiliza autenticación por origen o, cuando está disponible, el secret existente `STADIA_API_KEY`. El valor llega al auditor y al navegador de prueba a través del proceso. El build de validación contiene la URL de Stadia sin clave. Confirma que la propiedad Stadia permite esta auditoría. Un fallo de Stadia o DEM impide que se genere el marcador de validación, y conserva los artefactos ya producidos.

La ingesta usa Node 22, `npm ci`, Osmium con versión fijada y el Chromium asociado a la versión de Playwright del lockfile. Realiza una descarga por lotes de Geofabrik, con un límite de 650 MB, tiempo acotado y un reintento. Valida el checksum publicado y registra el SHA-256 y el timestamp de replicación. El PBF de Chile se usa como entrada temporal. El artifact contiene el recorte de edificios del piloto. [Geofabrik Chile](https://download.geofabrik.de/south-america/chile.html) · [Licencia ODbL de OpenStreetMap](https://www.openstreetmap.org/copyright)

Osmium recorta con margen y estrategia `smart` para completar vías y miembros de multipolígonos. El filtro conserva edificios, partes y áreas comerciales para inspección. `check-refs` comprueba referencias de relaciones y el exportador falla ante geometría inválida. El preparador conserva los polígonos de edificios completos y sus IDs persistentes. El cálculo de cobertura usa las huellas únicas del sector como denominador. El total teselado en LOD 1 es el numerador; el número visible durante la prueba queda en el informe de navegador. [Osmium extract](https://docs.osmcode.org/osmium/latest/osmium-extract.html)

## Publicar por revisión

1. Confirma que la ejecución terminó con éxito y revisa `inventory.json`, `stadia.json`, `costanera.json` y las capturas reales de escritorio y móvil. `browser.json` conserva tiempo hasta el estado validado, primera celda, generación, draw calls y triángulos; Chromium se ejecuta con SwiftShader.
2. Copia desde la raíz del artifact únicamente el directorio `public/premium/r1/` a una rama de revisión. Debe contener `buildings.geojson`, `inventory.json`, `source.json` y `validation.json`. Ejecuta `node --experimental-strip-types scripts/check-premium-release.mjs public/premium/r1 --require-browser` y después `npm run build`.
3. Abre un PR de datos hacia `main` e incluye el enlace a la ejecución, el inventario y el crédito ODbL. Una vez revisado e integrado, el flujo habitual de Pages publicará los archivos y el build seleccionará la ruta `/Santiago2D/premium/r1/buildings.geojson`. Retira cualquier override anterior de `SANTIAGO_PREMIUM_BUILDINGS_URL` si quieres que se seleccione el GeoJSON incluido en el repositorio.
4. Si el GeoJSON excede 12 MB o 10.000 huellas, divide la ingesta en sectores menores y valida cada publicación. Para almacenamiento externo puedes publicar la misma pareja de datos y manifiestos en una URL HTTPS versionada con CORS y configurar el override después de la revisión. No es necesario contratar infraestructura para el piloto.

Vite solo activa la ruta incluida cuando existe el directorio y pasan las comprobaciones de cobertura, IDs, procedencia, tamaño y hash. La evidencia de Chromium debe corresponder a esos bytes y pasar tanto en escritorio como en móvil. El workflow prepara artifacts de revisión con permisos de solo lectura. La publicación requiere su propio PR.

## Diagnóstico y puntos de interés arquitectónico

Añade `?diagnostico=premium` al URL. El panel muestra el host cartográfico sin credenciales, la fuente de edificios, las huellas OSM cargadas, los detalles con ancla en pantalla, los descartes geométricos en la vista, la cobertura, el DEM, el LOD y los errores de carga. El panel queda oculto en las visitas ordinarias. El número de huellas cargadas corresponde al catálogo OSM; el conteo visible depende de la cámara y del presupuesto del motor.

El informe `costanera.json` contrasta las siguientes referencias con la geometría y los atributos del extracto. Si encuentra una huella compatible, devuelve su polígono completo, límites, ancla interior propuesta e ID de runtime cuando el objeto está en el catálogo. Las referencias catalogadas a continuación siguen pendientes de corroboración con el PBF. Las coordenadas aproximadas del catálogo sirven para reconocer el sector; el futuro GLB debe anclarse a las coordenadas del informe verificado.

| Entidad | Referencia OSM por verificar | Coordenadas aproximadas [lon, lat] |
| --- | --- | --- |
| Complejo Costanera Center, área comercial | [way/1149795722](https://www.openstreetmap.org/way/1149795722) | −70.60671, −33.41800 |
| Cenco Costanera, centro comercial | [way/159707319](https://www.openstreetmap.org/way/159707319) | −70.60674, −33.41800 |
| Gran Torre Costanera, torre principal | [way/1179710949](https://www.openstreetmap.org/way/1179710949) | −70.60679, −33.41693 |

Referencias de catálogo. [Complejo](https://mapcarta.com/37333100) · [Centro comercial](https://mapcarta.com/W159707319) · [Torre](https://mapcarta.com/fr/W1179710949)

## Validación de esta revisión

Pasaron `npm ci`, 25 pruebas y `npm run build`. Chromium comprobó la compilación local en `/Santiago2D/`, el diagnóstico explícito y que el mapa no solicite el GeoJSON de revisión mientras no exista un candidato publicado. La ejecución real de Actions, el inventario, las capturas y el rendimiento de Providencia siguen pendientes. Esta revisión no despliega ni publica datos.
