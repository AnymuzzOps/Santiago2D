# Publicación de Providencia–Costanera en GitHub Pages

El piloto usa las 5.461 huellas reales de OpenStreetMap del artifact `15497517068`, ejecución `46665170178`, intento 2, sobre el commit `49fb3f056485eef2afcad77f48ab4f97129e8d01`. QA verificó 1.787 huellas teseladas en 104 celdas. El ZIP coincide con el SHA-256 de GitHub `cbd10fb47d9dbe8c11aab72107b84fe0ee5e0101b2695212d59e9c330554d28b`. El GeoJSON tiene SHA-256 `c8f018724f43a82eb6349cb9287f2612402fac1b461b0cda2a9d75513211aa4c`. [Ejecución aprobada](https://github.com/AnymuzzOps/Santiago2D/actions/runs/46665170178) · [Artifact validado](https://github.com/AnymuzzOps/Santiago2D/actions/runs/46665170178/artifacts/15497517068)

Los archivos `buildings.geojson`, `inventory.json`, `source.json` y `validation.json` están versionados en `public/premium/r1/` con los bytes del ZIP. Pages verifica la integridad y los resultados funcionales y visuales antes de subir el sitio. La web sirve el archivo desde su propio origen y seguirá funcionando cuando venza el artifact de validación. La procedencia registra el snapshot de Geofabrik y la licencia ODbL 1.0. [OpenStreetMap y ODbL](https://www.openstreetmap.org/copyright) · [Geofabrik Chile](https://download.geofabrik.de/south-america/chile.html)

## Publicar

1. Confirma que **Settings → Pages → Build and deployment → Source** esté en **GitHub Actions**. Para Stadia, confirma que la propiedad autorice por dominio el host exacto `anymuzzops.github.io`. En **Settings → Secrets and variables → Actions → Variables**, deja `SANTIAGO_TILE_URL` sin configurar para usar el valor predeterminado o configura `https://tiles.stadiamaps.com/data/openmaptiles.json`. El secreto `STADIA_API_KEY` se usa en Prepare Premium District. Si un despliegue anterior compiló esa clave, revócala o rótala en Stadia. [Autenticación por dominio de Stadia](https://docs.stadiamaps.com/authentication/#domain-based-authentication)
2. Fusiona el PR en `main`. El push activa **Deploy GitHub Pages**. Para repetirlo, abre ese workflow y selecciona **Run workflow → main**. El despliegue habitual omite Prepare Premium District y la descarga de Chile. [Workflow de despliegue](https://github.com/AnymuzzOps/Santiago2D/actions/workflows/deploy-pages.yml)
3. Cuando termine el job `deploy`, abre el enlace de revisión en escritorio y móvil. El panel debe mostrar edificios OpenStreetMap, cartografía activa y DEM activo. Cambia **Representación** a **Cartográfica** y vuelve a **Arquitectura detallada**. Después cambia **Perspectiva** a **Panorámica** para comprobar el regreso al proveedor vectorial fuera del piloto. Comprueba también que el archivo servido conserva el hash esperado. [Vista de revisión](https://anymuzzops.github.io/Santiago2D/?diagnostico=premium&camera=-70.6048,-33.4191,16.65,55,-20)

```sh
curl --fail --silent --show-error https://anymuzzops.github.io/Santiago2D/premium/r1/buildings.geojson \
  | sha256sum
```

La capa detallada usa las huellas premium al cargar la fuente y quedar el encuadre dentro de su cobertura. El resto de Santiago conserva la cartografía vectorial. Pages usa Mapzen para el relieve si no hay otra fuente configurada, y el motor de vegetación conserva su configuración existente. El piloto valida trazabilidad, geometría, representación y fallback. El fotorrealismo y la cobertura del Gran Santiago siguen siendo objetivos del proyecto. El crecimiento por sectores permite ampliar los datos sin tratar todo Santiago como un único GeoJSON de piloto.
