# Fase 6.1 · Arranque y navegación de B61

B61 se abre con `/Santiago2D/?motor=B61`. Mantiene el recorte y los activos verificados de B6 y el resto de motores conserva sus rutas. El PR apunta a `main` e incluye la base del PR #40 mientras esa rama siga pendiente de integración. No se vuelve a adquirir el extracto de Chile.

## Perfilado y cambios

| Área | Hallazgo | Cambio |
| --- | --- | --- |
| Contexto WebGL y shaders | El perfil de Chromium en frío muestra bloques en la creación del contexto y en `WebGLProgram.onFirstUse`. Una parte del coste de los shaders ya ocurre al enviar las primeras escenas. | B61 hace pasadas de preparación de hasta 160 px detrás de la pantalla de carga, distribuye la primera subida y llama a `compileAsync`. Tras completarla se envía un cuadro con el viewport definitivo y se habilita la cámara en el siguiente RAF. |
| GLB y compresión | `GLTFLoader.parseAsync` prepara objetos en el hilo principal. En B6, el decodificador Meshopt asíncrono también ejecuta el WASM allí por defecto. Una promesa no desplaza ese trabajo por sí sola. | B61 usa un worker Meshopt y un worker Basis para KTX2. El cargador único comparte el atlas y prepara su textura antes de la entrada. La construcción de objetos y carga WebGL siguen en el hilo principal. |
| Selección y LOD | B6 filtra y ordena todos los sectores en cada repintado. Los cambios de cámara y las respuestas de red disparan el mismo camino. | B61 usa una cuadrícula de 192 m, consulta sectores al cambiar la cámara con un intervalo mínimo de 110 ms, y reutiliza la selección entre repintados. Conserva histéresis y malla gruesa mientras se carga el detalle. |
| Carga durante el movimiento | Una respuesta GLB puede completar mientras se pannea e instalar de inmediato su escena en B6. | La cola de B61 instala como máximo un GLB de sector por cuadro. La versión detallada espera una pausa de 130 ms de los controles. El horizonte puede llegar durante el gesto. Los grupos estáticos calculan sus transformaciones una vez y se retiran de la escena al salir del conjunto activo. |
| Memoria | El límite de 18 MiB de B6 incluye una aproximación de buffers de geometría, textura y framebuffer. El margen visible de detalle cambia con la resolución. Una admisión fallida podía agotar los reintentos de esa URL como si fuese un fallo de red. | B61 reserva primero la geometría gruesa visible, conserva los vecinos iniciales hasta la transición y trata los rechazos por presupuesto por separado. Los perfiles limitan buffers, distancia de detalle y DPR. El estimador se refiere a la carga residente ya instalada. El pico de parseo, objetos JS y VRAM física quedan fuera. |
| React | La escena se renderiza en Three según demanda. El callback de métricas invocaba el setter de estado incluso si el texto seguía igual. | El texto de estado se actualiza solo al cambiar. La pantalla de carga recibe cambios de etapas y recuentos, y los controles de Three permanecen desactivados durante el arranque. |

La precarga trabaja sobre el frustum inicial y hasta ocho vecinos gruesos. El margen por defecto es de 120 m al zoom base. Puede usarse `&margen=180` entre 0 y 400. El streaming amplía la búsqueda con el vector de desplazamiento del objetivo de cámara, estimado a 290 ms y limitado a 230 m. La orientación y el zoom entran por el frustum y el margen disminuye con el zoom. Los vecinos ya residentes quedan disponibles para el recorte de Three incluso entre consultas.

La barra cuenta etapas verificadas y muestra por separado los recursos gruesos iniciales que ya están instalados. A los 24 s el motor ofrece volver a intentar o entrar en bajo si el terreno se preparó y al menos un sector se puede mostrar. El modo de recuperación mantiene la geometría gruesa con los materiales que se hayan podido cargar y comunica que la cobertura es básica.

## Perfiles de calidad

| Perfil | Presupuesto | DPR máximo | Umbral de detalle respecto de Alto | Objetivo de texturas |
| --- | ---: | ---: | ---: | ---: |
| Bajo | 18 MiB | 0,8 | 1,65× | 2 MiB |
| Medio | 24 MiB | 1,0 | 1,20× | 4 MiB |
| Alto | 32 MiB | 1,25 | 1,00× | 8 MiB |
| Ultra | 48 MiB | 1,5 | 0,80× | 16 MiB |
| Automático | Medio hasta 4 GB de RAM declarada, Alto en los demás casos | Según perfil y ritmo durante el gesto | Según perfil base | Según perfil base |

Si el conjunto de texturas supera el objetivo, B61 aumenta el umbral de detalle un 15 %. Mantiene un atlas y su cadena de mipmaps común. En Automático la resolución puede caer temporalmente al 85 % o 70 % durante un gesto lento y se recupera al detenerse. El modo `&comparar=1` fija DPR 1 y excluye el halo para medir el mismo recorte sin adaptación dinámica.

## Caché en GitHub Pages

`npm run build` genera `dist/b61-cache.js`. Solo B61 registra el worker bajo `/Santiago2D/`. El manifiesto de caché enumera los recursos publicados de ciudad, terreno, atlas, GLB y módulos identificados por el build. Excluye HTML, navegación, peticiones con parámetros, orígenes externos y recursos de proveedores de cartografía. Mantiene hasta 24 MiB o 180 entradas FIFO, reemplaza el depósito de versiones anteriores al activar un build y verifica tamaño y SHA-256. Si la copia persistente falla la verificación, se elimina y se vuelve a solicitar. Si Cache Storage está bloqueado, el visor usa la red normal. La caché de recursos no garantiza arranque offline desde un HTML nuevo.

## Repetición

```sh
npm ci
npm test
npm run build
npx playwright install chromium
npm run preview -- --host 127.0.0.1 --port 4179
# En otra terminal
PASSES=2 CAMERAS=panoramica,cercana node scripts/measure-city-phase61.mjs http://127.0.0.1:4179/Santiago2D/ /tmp/fase61
node scripts/check-city-phase61.mjs http://127.0.0.1:4179/Santiago2D/ /tmp/fase61-verificaciones.json
```

`SANTIAGO_GPU=1` evita forzar SwiftShader. Confirmar el nombre del renderer del informe antes de interpretar los resultados como GPU física.

## Resultados de la comparación

Mediciones de Chromium 156.0.8078.79, ANGLE/Vulkan SwiftShader, sin GPU física. Dos cámaras, dos pasadas con orden invertido y 32 visitas en total. Cada par comparte viewport y cámara. Cada segunda visita reutiliza el contexto de su primera visita. El framebuffer se mantiene en 740 × 740 (escritorio) y 374 × 374 (perfil móvil) con el mismo recorte y los mismos LOD de detalle disponibles. El gesto de paneo se repite con entradas de ratón en ambos perfiles. La resolución dinámica de Automático está desactivada en la comparativa. El dato por celda es la mediana de cuatro visitas.

| Perfil | Motor | Visita | Primer sector | Lista para navegar¹ | Decode acumulado | FPS paneo | p95 paneo | Selecciones al final |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Escritorio | B6 | Fría | 1,24 s | 2,77 s | 1.427 ms | 11,8 | 192 ms | 31 |
| Escritorio | B6 | Caliente | 1,10 s | 2,61 s | 988 ms | 12,1 | 186 ms | 32 |
| Escritorio | B61 | Fría | 1,12 s | 3,37 s | 1.089 ms | 8,5 | 217 ms | 15 |
| Escritorio | B61 | Caliente | 1,17 s | 2,95 s | 1.016 ms | 8,1 | 208 ms | 15 |
| Móvil | B6 | Fría | 0,94 s | 1,51 s | 957 ms | 43,2 | 50 ms | 30 |
| Móvil | B6 | Caliente | 0,75 s | 1,39 s | 901 ms | 47,5 | 50 ms | 30 |
| Móvil | B61 | Fría | 0,96 s | 2,30 s | 626 ms | 36,7 | 67 ms | 13 |
| Móvil | B61 | Caliente | 0,81 s | 2,04 s | 785 ms | 34,9 | 67 ms | 13 |

¹ En B6 se usa el evento de carga completa, porque permite interactuar antes. En B61 la medición termina al renderizar la escena inicial y desbloquear la cámara. El decode acumula tiempo de pared de parseo y decodificación y puede incluir operaciones solapadas. El p95 se calcula a partir de intervalos RAF durante el gesto. Es una medida de cadencia observable, incluida la espera de composición.

La instalación acumulada de geometrías fue de 0,8 a 2,8 ms en escritorio frío (B6 a B61) y de 0,6 a 2,4 ms en el perfil móvil. La espera explícita de `compileAsync` de B61 fue de 12–14 ms en frío tras las pasadas de preparación. Esa espera excluye parte de la compilación y la subida que ya ocurrieron al enviar las primeras escenas. La suma de llamadas al render en frío fue de 290 a 315 ms para escritorio y de 260 a 249 ms para móvil. El perfil JS frío registra, como tiempo propio de muestras, unos 307/499 ms en creación de contexto y 206/247 ms en el primer uso de programas (B6/B61). Son muestras exploratorias de una visita de cada motor, no medianas ni tiempos GPU. Los perfiles pueden abrirse en DevTools. [B6](evidencia-fase61/B6.cpuprofile) · [B61](evidencia-fase61/B61.cpuprofile)

Se estimaron 16,00/16,06 MB residentes en escritorio y 8,80/8,86 MB en móvil (B6/B61, visitas frías). En caliente, B61 sirvió desde Cache Storage una mediana de 2,70 MB en escritorio y 2,17 MB en móvil. Son bytes lógicos del inventario. Resource Timing se registra por separado y puede atribuir cero a peticiones servidas por el worker aunque este haya solicitado el recurso a la red. Los fallos de Cache Storage pueden servirse desde la caché HTTP. Las cifras de fuentes distintas no se suman para obtener el tráfico en el cable.

La mediana de tareas de hilo principal de más de 50 ms hasta el arranque cambia de 4 a 3,5 en escritorio frío y de 2,5 a 3 en móvil frío. Durante el paneo la mediana de esas tareas fue 0 en todos los perfiles. Los retrasos de RAF son mayores y persisten incluso sin *long tasks* JS. No hubo muestras sin edificios ni recargas de sectores en estos recorridos cortos. Cada fila del JSON registra los fotogramas de más de 50 ms, tareas largas, errores, draws, triángulos y memoria. [32 visitas](evidencia-fase61/mediciones.json)

**Evaluación.** B61 reduce selecciones y latencia acumulada de decode en frío, y prepara la cobertura antes de desbloquear la cámara. El tiempo hasta esa entrada es mayor y la cadencia a resolución fija empeoró bajo SwiftShader. El análisis no respalda 60 FPS estables en escritorio ni 30 FPS estables en móvil. No se ha medido GPU física ni un teléfono real. Mantener B61 como ruta experimental. Una próxima sesión con GPU física debería aislar el coste del primer uso de programas y el envío de draw calls de terreno y edificios antes de atribuir la regresión a un único componente.

[Arranque, escritorio](evidencia-fase61/pantalla-de-carga.jpg)

La comprobación de navegador recuperó un índice corrupto en Cache Storage, leyó el índice con la red desactivada, reintentó un manifiesto que devolvió HTTP 503 y desbloqueó la escena en calidad baja con el atlas bloqueado. [Informe de recuperación](evidencia-fase61/verificaciones.json) · [Preparación de edificios en móvil](evidencia-fase61/preparando-edificios-movil.jpg) · [Escena lista en móvil](evidencia-fase61/ciudad-lista-movil.jpg)
