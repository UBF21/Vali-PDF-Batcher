# Carpeta vigilada (spec G, lote 5b)

Comportamiento implementado de la carpeta vigilada. Spec: `spec interno`. Ayuda para la persona: tema «Carpeta vigilada» (`src/locales/*.docs.json`). Pasos manuales: `docs/verificacion-manual-m1.md` §7.19.

## 1. Qué hace

Vista «Vigilancia» de la barra lateral (icono de ojo, `Ctrl+6`). Apagada por defecto. Con «Vigilar ahora», la app observa una carpeta local y, cuando un conjunto de PDFs se estabiliza, lo une con el perfil elegido y lo guarda en «Guardar en», sin intervención. Requiere la app abierta: sigue con la ventana minimizada u oculta en la bandeja; no existe un servicio de Windows.

Mientras vigila, la barra lateral muestra un indicador permanente («Vigilando: C:\…», con «Detener»; con la barra plegada queda el icono con la ruta en su consejo).

## 2. Quién hace qué

| Parte | Archivo | Responsabilidad |
|---|---|---|
| Rust | `src-tauri/src/watch.rs` | Validación de la configuración (§5), constantes. |
| Rust | `src-tauri/src/watch/tracker.rs` | Lógica pura de estabilidad con reloj inyectado (sin E/S). |
| Rust | `src-tauri/src/watch/listing.rs` | Recorrido de la carpeta (sin seguir enlaces) y prueba de lectura. |
| Rust | `src-tauri/src/watch/worker.rs` | Hilo de sondeo cada 2 s y eventos `watch-state`, `watch-batch`, `watch-notice`. |
| Rust | `src-tauri/src/watch/commands.rs` | `watch_start`, `watch_stop`, `watch_ack`, `watch_status`; estado `Watch`. |
| TS | `src/watch/watchRunner.ts` | Pipeline sin interfaz: analizar, páginas en blanco, plan, comprobaciones, unir con `runId` propio, cola. |
| TS | `src/watch/watchFlow.ts` | Acuse a Rust, huellas, pendientes, registro, Historial («Automática»), notificación. |
| TS | `src/watch/useWatch.ts` | Arranque, parada, pausa, eventos, arranque automático. |
| TS | `src/watch/watchStore.ts` | `watch.json` (esquema 1, lectura tolerante, topes). |
| TS | `src/watch/WatchView.tsx` y vecinos | Pantalla, estado en vivo, pendientes, registro, indicador. |

Rust solo observa; la unión la hace la interfaz con el mismo motor y las mismas reglas que la unión manual (decisión G2).

## 3. Detección

- Sondeo cada **2 s** (`watch::POLL`), sin dependencias nuevas. Tope de **20 000** entradas por pasada; si se supera, aviso único.
- Se consideran solo archivos con extensión `.pdf`. Se ignoran: ocultos y de sistema, temporales (`~$…`; `*.part`, `*.tmp`, `*.crdownload` no terminan en `.pdf`), nombres reservados (`CON.pdf`…), enlaces simbólicos y junctions (no se siguen, tampoco al bajar a subcarpetas), PDFs **solo en la nube** (atributos de OneDrive; no se leen ni se descargan; aviso único por archivo) y las huellas ya procesadas o pendientes.
- **Estable** = (1) dos observaciones seguidas con el mismo tamaño y fecha (una suspensión del equipo no cuenta como espera sin una observación nueva); (2) `quiet` segundos sin cambios; (3) **prueba de lectura**: el archivo se abre negando la escritura compartida (`FILE_SHARE_READ`), con el reintento ×3 por bloqueo; si otro programa lo tiene abierto para escribir, vuelve a esperar. La prueba también lee los metadatos del archivo abierto: Windows actualiza el listado de la carpeta con retraso mientras alguien escribe, y si el tamaño o la fecha reales no coinciden, cuenta como un cambio. Por último exige la firma `%PDF-` (si no, se ignora mientras no cambie) y que su ruta canónica quede dentro de la carpeta.
- **Listo** = no hay ningún inestable y hay `minDocs` estables, o hay al menos uno estable y venció el temporizador desde el primero detectado. El temporizador nunca fuerza un archivo a medias.
- Un conjunto entregado queda **retenido** hasta el acuse: no se solapan dos conjuntos.

## 4. Una ejecución automática

1. Rust emite `watch-batch { runId, files }` con la instantánea (ruta, tamaño, fecha) de cada archivo.
2. La interfaz analiza sin contraseñas; lo que cambió desde la instantánea se deja para la siguiente pasada.
3. Páginas en blanco según el perfil: sin una persona solo se omiten con «omitir sin revisar»; con revisión, solo se anotan en el reporte.
4. Plan con las reglas del perfil (fábrica + perfil + destino de la vigilancia + idioma de la app). Un perfil con orden manual se une con el orden natural, con aviso.
5. Antes de unir: el destino debe existir y la unión debe caber en el disco. Si no, **se aborta antes de unir**, se registra «no se unió», se notifica y la vigilancia **se pausa** con el motivo.
6. `start_merge` con el `runId` de la vigilancia. Si hay una unión manual en curso, espera **en cola** y reintenta cada 5 s. La manual ignora los eventos de la automática y viceversa (filtro por `runId`). Si la persona pulsa «Unir» durante una automática, ve «Hay una unión automática en curso. Espera a que termine.».
7. Al terminar: acuse a Rust (`watch_ack`) con lo unido y lo pendiente (no se vuelven a tomar) y lo fallido (se reintenta tras otra espera; al **tercer** fallo queda en pausa hasta que el archivo cambie). Se guardan huellas, pendientes y una fila del registro; se anota en el Historial con la etiqueta «Automática (carpeta vigilada)»; se notifica si está pedido.

Los originales solo se copian o mueven según el perfil y después de sellar todos los lotes (regla de siempre). Los cifrados y dañados **se quedan en la carpeta**, aparecen en «Pendientes de la vigilancia» y no se reintentan solos; «Abrir en un lote» los carga en Lotes para desbloquearlos.

## 5. Validación al arrancar (`watch_start`)

Se rechaza (código `engine.watch.*` o `engine.encrypt.watchRejected`):

- perfil con cifrado de salida (también lo rechaza la interfaz antes);
- espera fuera de 5–600 s, mínimo fuera de 1–1000, temporizador fuera de 0–1440 min;
- sin destino;
- carpeta relativa, con nombre reservado o flujo alternativo; de red (UNC, `\\?\UNC\…`, unidad de red asignada según `GetDriveTypeW`), o enlace/junction cuyo destino es remoto; inexistente; raíz de una unidad; carpeta del sistema (`%SystemRoot%`, `%ProgramFiles%`, `%ProgramFiles(x86)%` y lo que cuelga de ellas);
- destino o carpeta de «procesados» iguales, dentro o contenedores de la carpeta vigilada (comparación por componentes sobre rutas canónicas: un destino escrito a través de una junction también se detecta).

Una junction local como carpeta vigilada se acepta y se vigila su destino real.

## 6. Pausa, parada y cierre

- **Detener** (vista o indicador): para el hilo en < 3 s; si la unión automática en curso es la suya, la cancela (los lotes sellados se conservan y los originales no se tocan).
- **Pausa automática**: carpeta que desaparece o disco extraíble retirado (`engine.watch.folderGone`), carpeta ilegible, destino inexistente, falta de espacio o perfil borrado. El hilo termina, la vista muestra «En pausa: …» y se notifica. Se reanuda con «Vigilar ahora».
- **Cerrar la ventana** con la vigilancia activa pregunta antes («Hay una vigilancia activa» → «Seguir vigilando» / «Detener y cerrar»); «Salir» de la bandeja, igual. Al destruirse la ventana, el hilo se detiene. Con «Mantener en la bandeja al cerrar», la X oculta la ventana y la vigilancia sigue.
- Al abrir la app: no se vigila salvo «Reanudar al abrir la aplicación». Una recarga de la interfaz detiene un sondeo anterior antes de volver a empezar.

## 7. Persistencia (`watch.json`, esquema 1)

```json
{ "schemaVersion": 1,
  "config": { "folder": "…", "recursive": true, "profileId": "default", "dest": "…", "quietSecs": 30, "minDocs": 5, "maxWaitMins": 30, "notify": true, "autostart": false },
  "processed": [ { "path": "…", "size": 123, "mtime": 1700000000 } ],
  "pending": [ { "path": "…", "size": 1, "mtime": 1, "name": "x.pdf", "status": "needsPassword" } ],
  "log": [ { "at": 1700000000000, "pdfs": 5, "lots": 1, "result": "ok", "runId": "watch-…", "dest": "…", "historyId": "…" } ] }
```

Topes: 5 000 huellas (LRU), 500 pendientes, 20 filas de registro. Sin contraseñas ni contenido. Lectura tolerante: campos inválidos vuelven a su valor de fábrica; una versión futura se lee y no se sobrescribe.

## 8. Desviaciones del spec

| Spec | Implementado | Motivo |
|---|---|---|
| Atajo `Ctrl+5` | `Ctrl+6` | `Ctrl+5` ya es Ajustes en la app, en la ayuda y en los e2e; se añade al final para no mover un atajo existente. |
| Clave `watch.notify` (texto del interruptor) y `watch.notify.done` (notificación) | `watch.notify` y `watch.notification.*` | En JSON una clave no puede ser texto y objeto a la vez. |
| `watch.reject.sameFolder` / `.remote` | `engine.watch.sameFolder` / `.remote` | Los produce solo el motor; la guardia de i18n exige que cada clave se use. |
| `watch-state.phase` idle/settling/ready/paused | más `waiting` | Distingue «estabilizándose» de «todo listo, esperando al mínimo o al temporizador». |
| `watch.state.*` | más `off`, `preparing`, `waiting_*`, `timer` | Estados que la vista necesita mostrar. |
| Pausa = estado del hilo | La pausa detiene el hilo y deja el motivo a la vista | Reanudar es arrancar de nuevo con las huellas guardadas: no se repite nada. |
| Notificación de Windows solo sin foco (unión manual) | La de la vigilancia sale siempre que «Avisarme al terminar» esté encendido | Nadie lanzó la unión delante de la pantalla. |
