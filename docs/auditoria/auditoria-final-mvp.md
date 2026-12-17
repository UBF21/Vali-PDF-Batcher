# Auditoría final del MVP (lote E)

Fuente: `spec interno`, §1 a §18, recorrida sección por sección. Complementa a `docs/auditoria-2026-12-09.md` y a `docs/verificacion-manual-m1.md` (pasos humanos).

Estados: **Cumplido**, **Parcial**, **No cumplido**, **NV** = No verificable aquí.
Pruebas: U = unitaria (Vitest en `src/*.spec.*` o `cargo test`), E = e2e Playwright sobre la ventana real (`e2e/*.e2e.mjs`), C = captura en `docs/design/screenshots/`.
Las cifras de la corrida final están en el informe de cierre, no aquí.

Nota sobre §9: ese apartado trata de las referencias de diseño y no lista atajos de teclado. Los atajos salen de §5.20, §15 y `src/docsContent.ts`.
Lo diferido por el propio spec a v1.1 o v2 figura como No cumplido con la etiqueta «diferido por spec»; no es un defecto.

Marca de estado por fila: la columna Estado lleva una sola palabra de estado al principio; lo que sigue son matices.

## §1 a §3. Propósito, usuarios, glosario

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| 1.4 unir en lotes sin partir documentos ni tocar originales | `plan.rs`, `merge.rs` | U `plan`; `e2e_real.rs`; E `jornada-real`, `originales` | Cumplido | Rust y e2e con facturas reales |
| 1.5 no-objetivos (editar, OCR, nube) | n/a | n/a | Cumplido | No hay código de edición, OCR ni red |

## §4. Regla de agrupamiento

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| 4.1 orden preservado, nada partido, el «excede» va solo | `plan.rs` | U (incluye propiedades); E `layout` | Cumplido | `cargo test` |
| 4.2 peso estimado y holgura | `plan.rs`, `RulesPanel.tsx` | U | Cumplido | |
| 4.2 re-corte por peso real tras unir | `merge.rs` (`attempt`, `choose_cut`), `recut.ts`, `ResultLots.tsx`, `RulesLimits.tsx` | U (24 cargo en `merge.rs`, 7+9+14 vitest), E `recorte-peso` (UI real), E Rust `recut_real_*` con qpdf y el corpus de facturas | Cumplido | un caso se pasa del límite y se re-corta (lote `1` → `1`+`1b`, sin `.part`), otro no se puede partir y se sella con aviso; el re-corte exitoso no marca «con avisos» y se muestra en tarjeta, CSV (`lote` = `3b`, nota) e historial |
| 4.3 ejemplos P=50 | `plan.rs` | U `spec_example_sequence` | Cumplido | |
| 4.4 estadísticas | `plan.rs`, métricas | U; E `layout` | Cumplido | |
| 4.5 recalculado al instante | `hooks.ts` | U; E `lista` | Cumplido | |
| 4.5 destello de 1 s en los lotes afectados | `flash.ts` (`useLotFlash`), `LotList`/`LotGrid`, `index.css` (`lot-flash`) | U `flash.spec`, `LotListVirtual.spec`; E `plan-destello` (1 s medido, solo lotes cambiados, no al cargar, sin animación con reducir movimiento, también en Miniaturas) | Cumplido | lote F |

## §5. Funcionalidades

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| 5.1 arrastrar y soltar, botón Añadir | `useDropTarget`, `api.ts` | U; E `lista`, `dialogos` (diálogo simulado) | Cumplido | Diálogo nativo real: NV |
| 5.1 pegar rutas (Ctrl+V) | `paste.ts` | U `paste.spec`; E `ventana-teclado` | Cumplido | lote E |
| 5.1 carpetas recursivas con opción «incluir subcarpetas» | `scan::expand_paths_opts`, ajuste `includeSubfolders`, pantalla Ajustes | U Rust (2), `settings.spec`, `hooks.spec`; E `ajustes` | Cumplido | lote F; encendido por defecto; un archivo suelto de una subcarpeta siempre entra |
| 5.1 firma `%PDF-` | `expand_paths` | U Rust | Cumplido | |
| 5.1 duplicados por ruta ignorados | `hooks.ts` | U | Cumplido | |
| 5.1 quitar, quitar seleccionados, limpiar, abrir ubicación, ampliar | `LotList`, `DocActions` | U; E `lista`, `miniaturas` | Cumplido | Explorador real: NV |
| 5.2 criterios natural, nombre, fechas, tamaño, páginas, asc/desc, estable | `order.rs`, `labels.ts` | U Rust y TS | Cumplido | |
| 5.2 orden manual | `OrderKey::Manual`, `manualOrder.ts` (`moveInOrder`, `moveBlock`, `rankOrder`), `useRowDrag.ts` (arrastre por eventos de puntero y por teclado), `dragTarget.ts`, `useListDrag.ts`, `useGridDrag.ts`, `DragHandle.tsx`, `DragOverlay.tsx`, `memoryStore.ts` + `MemoryControls.tsx` (`memory.json`, `STORES += "memory"`), `hooks.ts` (`moveTo`, `applyOrder`), `movePath`, `MoveButtons` | U (`manualOrder` + `moveBlock`/`rankOrder`, `dragTarget`, `useRowDrag` 17, `LotListDrag` 9, `LotGridDrag` 6, `memoryStore`, `MemoryControls`, `hooks` moveTo y memoria, `DocRow`, `LotCard`, `virtualRows`, `api`); E `orden-manual` (190, 191) y `orden-arrastre` (208) ejecutado (12 pruebas; 60 fps con 500 filas en producción) | Cumplido (e2e `orden-arrastre` sin ejecutar; lector de pantalla y táctil en la guía manual 7.15) | P1: arrastre por el asa (`GripVertical`, 40 px) con puntero, ratón o dedo, y con teclado (Espacio levanta, flechas, Espacio/Intro suelta, Esc cancela, anuncio `aria-live`); mueve el bloque de piezas del modo dividir y la selección múltiple; auto-desplazamiento en los bordes con la lista virtualizada. El orden se recuerda en `memory.json` (rutas normalizadas y posición, tope 5 000 con LRU) y se aplica al volver a añadir los archivos; «Olvidar el orden manual» en Ajustes. Los 55 fps de 500 filas solo se asertan con el build de producción (`E2E_RELEASE=1`) |
| 5.3 máx. páginas y peso, al menos uno, validación inline | `RulesPanel`, `settings.ts` | U; E `layout` | Cumplido | |
| 5.3 presets 25/50/100 págs y 5/10/20 MB | `LimitPresets.tsx` | U (3) | Cumplido | Sin e2e ni captura propios; la prueba del componente se escribió junto con él |
| 5.4 barra «Guardar en» visible | `BatchView` | E `layout` | Cumplido | |
| 5.4 destino por defecto `Unidos` junto al origen | `destination.ts` (`resolveDefaultDestination`, `commonAncestor`), `useDefaultDestination.ts`, `destinationHint.ts`, `DestinationBar.tsx`, `dirstatus.rs` (`dir_status`), `App.tsx` (`lastDestination`) | U `destinationResolve.spec`, `useDefaultDestination.spec`, `DestinationBar.spec`, `settings.spec`, `App.spec` (4), `dirstatus.rs` (5); E `destino-defecto` (escrito, NO ejecutado), `destino-acciones` (188) | Cumplido | P2 (lote 4 parte A): un origen, `Unidos` junto a él; varios, la última carpeta usada si existe y es escribible (`dir_status`), si no el ancestro común más `Unidos` (nunca la raíz de la unidad ni Windows, Program Files o ProgramData), si no vacío con la pista «Elige dónde guardar». No se sugieren rutas de red. `lastDestination` se guarda al sellar lotes o al elegir carpeta a mano y no entra en los perfiles |
| 5.4 disposición plana o subcarpeta | `merge.rs`, `naming.rs` | U; `e2e_real` | Cumplido | |
| 5.4 plantilla con variables y vista previa | `naming.rs` | U | Cumplido | |
| 5.4 conflictos renombrar, omitir, sobrescribir | `merge.rs` (`overwrite_targets`), `lib.rs` (`list_conflicts`), `hooks.ts` (`start`), `OverwriteDialog.tsx` | U `merge`/`lib`/`hooks.spec`/`OverwriteDialog.spec`; E `sobrescribir` (212); `e2e_real conflict_policies` | Cumplido | Con «Sobrescribir» y archivos ya presentes con el nombre de un lote (incluidas partes extra `b`, `c` si hay re-corte), la interfaz pregunta antes de lanzar la unión: lista los archivos, avisa de que no se puede deshacer, foco en «Cancelar»; Esc y Cancelar no tocan nada; si la consulta falla no se sobrescribe. Sin conflictos reales o con otra política no pregunta |
| 5.4 escritura atómica `.part` | `merge.rs` | U; `e2e_real` | Cumplido | |
| 5.5 dejar, copiar, mover, verificar antes de borrar | `originals.rs` | U; E `originales`; `originals_bookmarks_real.rs` | Cumplido | |
| 5.5 cancelar deja los originales intactos | `merge.rs` | E `cancelar-pausar` (150-152) | Cumplido | |
| 5.6 contraseñas | ver §6 | | Cumplido | |
| 5.7 CSV con BOM, una fila por documento | `report.rs`, `report.ts` | U; E `marcadores-reporte`, `reportes-b2` | Cumplido | |
| 5.7 marcadores y metadatos | `engine/qpdf.rs` | `lote_b2_real.rs`; E `orden-manual` | Cumplido | |
| 5.7 hoja índice opcional | `merge.rs` | E `reportes-b2` (94) | Cumplido | |
| 5.8 optimizar relleno | `plan.rs` (`plan_lookahead`, `Lot.advanced`), `lib.rs` (`plan_ordered`: orden manual fuerza k = 0), `RulesMore.tsx` (`FillRule`), `StatsStrip.tsx`, `report.rs`/`report.ts` (`orden_original` reconstruido, nota «adelantado desde #N») | U `plan.rs` (propiedades de 200 casos, k, pendientes, rendimiento 1000 docs < 20 ms), `splitFill.spec.ts`, `splitFillUi.spec.tsx`; I `cargo test --test e2e_real fill_real` (qpdf real: lote de 45 págs, marcador en la pág. 31); E `optimizar-relleno` | Cumplido | Apagado por defecto (k = 5, máx. 20); con orden manual no actúa; un documento que excede nunca se adelanta. Captura `200-optimizar-relleno.png` |
| 5.9 modo dividir | `plan.rs` (`expand_splits`, `split_one`), `merge.rs` (rangos, marcadores recortados, aviso único de original cambiado), `originals.rs` (el original se mueve una vez y solo si TODAS sus piezas quedaron selladas), `RulesLimits.tsx` (`SplitRule` con confirmación única), `lots.ts` (`docKey`), `DocRow.tsx`/`DocActions.tsx` | U `plan.rs`, `merge.rs`, `originals_tests.rs`, `report_tests.rs`, `splitFill.spec.ts`, `splitFillUi.spec.tsx`; I `cargo test --test e2e_real split_real` (qpdf real: 120 págs = 3 × 40, texto exacto, original movido o no); E `dividir` | Cumplido con límites | Apagado por defecto. Verificado con PDFs sintéticos (no con facturas reales: las del corpus son de una página). Un documento de una sola página que excede por peso no se parte y se avisa. Captura `201-dividir-piezas.png` |
| 5.10 estados ok, contraseña, incorrecta, dañado, 0 páginas | `engine`, `PendingStatus` | U; E `pendientes`, `contrasenas` | Cumplido | |
| 5.10 solo lectura (permisos) | `DocFlags` | E `solo-lectura` (154-156), PDF real con `--modify=none` | Cumplido | |
| 5.11 duplicados por huella, aviso y acciones en bloque | `find_duplicates`, `duplicates/` (`groups.ts`, `useDuplicateReview.ts`, `DuplicatesDialog.tsx`, `DuplicateGroupCard.tsx`), `useUndoRemoval.ts` | U `groups.spec` (incluye propiedades con semilla), `useDuplicateReview.spec`, `DuplicatesDialog.spec`, `DuplicateGroupCard.spec`, `useUndoRemoval.spec`; E `lista` (51, 53), `duplicados-bloque` (facturas reales copiadas con fechas distintas: criterios más antiguo, más reciente, de la carpeta y conservar todos; ajuste manual; deshacer; Ctrl+Z; invalidación al añadir; teclado; marca de la fila; reporte sin los quitados; 250 grupos); C 174, 175 | Cumplido | Panel «Revisar duplicados» con criterio global y ajuste por grupo, resumen exacto, nada se borra del disco y «Deshacer» devuelve la lista idéntica (Ctrl+Z también; se invalida si la lista cambia). 250 grupos: el panel abre en ≈ 0,1 s, cambia de criterio en < 0,1 s y monta solo las tarjetas visibles (virtualiza desde 30 grupos) |
| 5.12 páginas en blanco | `blank.rs` (detección con PDFium: objetos y tinta a baja resolución, sin márgenes del 3 %; anotaciones o algo de tinta se conservan), `engine/pdfium.rs` (`page_blankness`, `render_page`), `plan.rs`, `merge.rs`, `report.rs`; `RulesBlank.tsx`, `BlankSheet.tsx`, `BlankNotices.tsx`, `hooks/useBlankPages.ts`, `lots.ts`, `report.ts`, `planCsv.ts` | R `blank::tests` (15), `blank_real` (8: sintéticos, 11 facturas reales sin falsos positivos, 100 documentos x 10 págs), `plan::tests`, `report_tests`; U `blankDerive`, `useBlankPages`, `useBlankDetection`, `BlankSheet`, `BlankNotices`, `BlankBadge`, `PageThumb`, `lotsBlank`, `blankText`; E `paginas-en-blanco` (7), `touch-targets` (hoja de páginas en blanco), captura 202 | Cumplido | Apagado por defecto (sin acción no se lee ninguna página). «Marcar» solo anota; «Omitir» exige la hoja de revisión (miniatura por página, motivo, casilla marcada de entrada solo en las «en blanco») salvo «Omitir sin revisar». Conteos, plan, índice, marcadores y división usan las páginas restantes; un documento todo en blanco queda en Pendientes; el reporte añade la columna `paginas_omitidas` solo si hay omitidas. Límite: la sensibilidad es una heurística de tinta, no un OCR: una página con ruido de escáner por encima del umbral se ofrece como «casi en blanco» y nunca se omite sola |
| 5.13 normalización de tamaño | `engine/normalize.rs` (geometría pura), `normalize_update.rs` (JSON de qpdf), `qpdf_normalize.rs` (E/S), `merge_normalize.rs` (paso en la unión), `pagesizes.rs` (`page_sizes`), `indexsheet.rs` (tamaño objetivo), `report.rs`; `RulesSize.tsx`, `SizePreview.tsx`, `pageSizes.ts`, `usePageSizes.ts`, `lots.ts` (`postOf`) | R `normalize_tests`, `normalize_update_tests` (fixture real de `qpdf --json`), `merge_normalize_tests`, `report_tests`, `normalize_dest_tests`, `normalize_ap_tests`, `normalizar_real` (9), `normalizar_destinos_real` (67 destinos), `normalizar_capas_ap_real` (4: capas, apariencias, XFA) y `normalizar_medidas_real` (cancelación con qpdf real; mediciones `#[ignore]`), todas con qpdf y PDFium; U `normalizeSize.spec`, `SizePreview.spec`, `RulesSize.spec`, `lots.spec`, `settings.spec`, `profiles.spec`; E `normalizar-tamano` (8; 279-280) | Cumplido | Ruta A (qpdf `--json=2`), decidida en el spike N0 (`docs/spike-motor-pdf.md`). Enlaces, marcadores y destinos con nombre de todos los tipos (`/XYZ`, `/FitH`, `/FitV`, `/FitBH`, `/FitBV`, `/FitR`, `null`; `/Fit` y `/FitB` no llevan coordenadas) se transforman con la misma matriz (desvío 0,0000 pt contra una segunda implementación, 67 destinos; con giro de 90/270° `FitH`↔`FitV`). Las apariencias `/AP` en páginas giradas se envuelven con el giro (fallo real corregido: salían derechas y deformadas). Capas opcionales y XFA sintético comprobados; peso en 11 facturas reales +0,36 a +0,38 % (≈ 190 B por página tratada); tiempo +1,1 a 1,8 s por 100 páginas reales y, en release, +1,1 a 2,1 s por 1 000 y +7,2 a 8,2 s por 5 000 páginas sintéticas; cancelación con un qpdf real (100 MB) en 0,95 s sin restos. **Hallazgo (de la unión, no de normalizar):** `qpdf --pages` descarta `/OCProperties` (una capa oculta pasa a verse) y `/XFA` (quedan los campos AcroForm); desde el lote 3d se detecta y se avisa (fila §17 R2). **Pendiente humano:** abrir la salida en Acrobat/Edge (guía 7.14), firmas digitales y XFA REALES. Decisiones al implementar: ver el final del spec F |
| 5.14 cifrado de la salida | `encrypt.rs` (validación, JSON de trabajo privado), `engine/qpdf_post.rs` (`encrypt_in_place`, `verify_encrypted`), `merge.rs` (último paso, antes de medir el peso y de verificar), `lib.rs` `check_request`, `EncryptDialog.tsx`, `encryptPassword.ts`, `hooks.ts` (`encryptAsk`/`confirmEncrypt`), `RulesMore.tsx` (interruptor y permisos), `ResultLots.tsx` (candado) | U `encrypt.rs`, `qpdf_post.rs`, `qpdf.rs` (la clave no va en la línea de comandos ni en el error), `merge.rs` (orden, fallo sin PDF en claro, cancelación, re-corte), `lib.rs` (fuga: eventos, resultado, Debug, reportes), `report_tests`, `EncryptDialog.spec`, `encryptPassword.spec`, `encryptVerify.spec`, `hooks.spec`; R `cifrado_verificacion_real` (AES-256 R6, sin clave no abre, marcadores, clave exótica, solo permisos, re-corte); E `cifrado-salida` (captura 203) | Cumplido | AES-256 con qpdf vía `--job-json-file` (un JSON temporal privado: una clave que empieza por «-» rompería los argumentos posicionales); jamás en la línea de comandos, ajustes, perfiles, historial, reportes ni eventos. Los perfiles guardan solo interruptores. Se rechaza con carpeta vigilada (`reject_for_watch`, llamado por `watch::validate`; e2e `carpeta-vigilada`). Desviación: el diálogo se abre como ÚLTIMO paso, tras conflictos y espacio |
| 5.15 miniaturas, vista Lista/Miniaturas, detalle | `thumbs.rs`, `LotGrid`, `PreviewDialog` | U; E `miniaturas`, `miniaturas-detalle` (101-109) | Cumplido | Acciones de tarjeta fuera de la miniatura (E `destino-acciones`, 189) |
| 5.16 perfiles | `profiles.ts` | U; E `perfiles` | Cumplido | |
| 5.17 historial, límite 200 | `history.ts` | U; E `historial*` (131-141) | Cumplido | |
| 5.18 argumentos de línea de comandos e instancia única | `src-tauri/src/launch.rs` (parser propio, validación §4 de la spec E, agrupador con reloj inyectado), `pathsafe.rs` (`structure_problem`, `has_reserved_name` públicos), `scan.rs` (`dedup_key`), `lib.rs` (`take_launch_request`, `on_second_instance`, `tauri-plugin-single-instance` 2.5.5 primero en la cadena), `src/launch.ts`, `src/useLaunchRequest.ts`, `src/LaunchNotice.tsx`, `profileOps.ts` (`findProfileByName`), `App.tsx`, ayuda «Abrir desde otra aplicación»; contrato `docs/contrato-cli.md` | R `launch::tests` (20: opciones, `--`, sin valor, desconocidas sin valor filtrado, topes, no Unicode, tabla de rechazos estructurales, PDF por firma, duplicados, comilla final, `--dest`, junction local, enlace a UNC (saltada sin privilegio), fusión, ráfaga de 100, tope de 3 s, inundación, un solo consumo, JSON, catálogos), `pathsafe::tests`; U `launch.spec` (11), `useLaunchRequest.spec` (11), `LaunchNotice.spec` (3), `api.spec`, `profileOps.spec`, `App.spec` (bienvenida suprimida), `docsContent.spec`; E `lanzamiento-argumentos` (6; capturas 283-285) | Cumplido (salvo encadenado real) | Criterios 1-8 de la spec E con el binario real. Desviaciones: el evento `launch-request` no lleva datos (la interfaz recoge con `take_launch_request`, sin carrera); el agrupado es «300 ms sin ejecuciones nuevas, máximo 3 s» (con una ventana fija desde la primera, 100 ejecuciones en 1 s darían ≈ 4 entregas, contra el criterio 8); los avisos del motor van en `engine.launch.*` y los de la interfaz en `launch.*`. El criterio 9 (botón del descompresor) es del otro repositorio. Pendiente humano: «Abrir con» real, ventana al frente con el escritorio desbloqueado y encadenado real (guía 7.18) |
| 5.18 encadenar con el descompresor | contrato del lado de esta app en `docs/contrato-cli.md` §6 | n/a aquí | No cumplido (otro repositorio) | El apéndice §10 de la spec E se implementa en `descompresor-zip`; esta app ya acepta `-- <carpeta>` |
| 5.19 carpeta vigilada | `src-tauri/src/watch.rs` (validación §6: red, unidad de red asignada por `GetDriveTypeW`, raíz, sistema, contención con destino y procesados, rangos; cifrado vía `encrypt::reject_for_watch`), `watch/tracker.rs` (estabilidad pura con reloj inyectado: dos observaciones, `quiet`, prueba de lectura, mínimo, temporizador, retención hasta el acuse, 3 reintentos), `watch/listing.rs` (recorrido sin seguir enlaces/junctions, ocultos, temporales, reservados, solo en la nube, tope de 20 000; prueba con `FILE_SHARE_READ` + reintento ×3 + metadatos reales + `%PDF-` + canónico dentro), `watch/worker.rs` (hilo de 2 s, pausa por carpeta desaparecida, parada < 3 s), `watch/commands.rs` (`watch_start/stop/ack/status`), `lib.rs` (`STORES += "watch"`, parada al destruir la ventana), `tray.rs` («Salir» pregunta con vigilancia activa); `src/watch/*` (`watchRunner`, `watchFlow`, `useWatch`, `watchStore`, `WatchView`, `WatchIndicator`), `Sidebar.tsx`, `navigation.ts` (Ctrl+6), `closeGuard.ts`, `hooks.ts` (`watch.manualBlocked`), `history.ts` (`auto`), `notify.ts` (`notifyWatch`), ayuda «Carpeta vigilada»; comportamiento en `docs/carpeta-vigilada.md` | R `watch::tracker` (12), `watch::listing` (5), `watch::tests` (8), `lib` (almacén), `tests/carpeta_vigilada_real.rs` (8: 3 PDFs y unión con qpdf, copia lenta por trozos, archivo abierto por otro programa, acuse y no repetición, carpeta que desaparece, parada < 3 s, 1 500 archivos con tope, marcadores reales «solo en línea» sin descarga); U `src/watch/*.spec` (16 archivos), `hooks.spec`, `closeGuard.spec`, `Sidebar.spec`, `history*.spec`, `notify.spec`, `api.spec`, `docsContent.spec`; E `carpeta-vigilada` (5; capturas 299-306) | Cumplido | Criterios 1-8 del spec G con la app real (la notificación, simulada; la real la cubre `notificacion-real`). Desviaciones (ver `docs/carpeta-vigilada.md` §8): atajo Ctrl+6 (Ctrl+5 ya es Ajustes); `watch.notification.*` en vez de `watch.notify.*`; fase extra `waiting`; la pausa detiene el hilo y se reanuda con «Vigilar ahora». Pendiente humano: OneDrive real, USB retirado y ventana minimizada (guía 7.19) |
| 5.20 plan visible sin ejecutar | plan en vivo | E `layout` | Cumplido | |
| 5.20 exportar el plan como CSV | `planCsv.ts`, botón «Exportar plan» en `BatchView` (diálogo de guardar existente + `export_text`) | U `planCsv.spec`, `BatchView.spec` (3); E `plan-destello` (páginas y pesos reales contra qpdf, pendientes, cancelar, error) | Cumplido | lote F |
| 5.20 pausar, reanudar, cancelar | `RunPanel`, `RunActions`, `merge.rs` (`wait_if_paused` entre tramos, entre lotes, al verificar y entre originales), `steps.rs`, `lib.rs` `pause_merge` | U `RunPanel.spec` («Pausando…» hasta que el motor confirma, «En pausa» después), `merge.rs` (`a_paused_run_waits_between_lots_and_resumes`, `pausing_in_the_middle_of_a_big_lot_stops_after_the_step_and_resumes_to_the_same_result`, `cancelling_while_paused_between_steps_leaves_no_part_files`), `steps.rs`; E `cancelar-pausar` (150-152), `escena-union`, `lote1` (183) | Cumplido | P3 (lote 1): un lote grande se une por tramos de 150 páginas o 64 MB (`.part.tN`); la pausa actúa entre tramos, no solo entre lotes, los intermedios se borran siempre y la interfaz distingue «Pausando…» (pedida) de «En pausa» (confirmada por `Progress.paused`). Límite real: dentro de UN tramo la pausa espera a que qpdf termine esa llamada (segundos, no horas) |
| 5.20 reintentar solo fallidos (verificable) | `retry.ts`, `resultRetry.ts`, `hooks/useRetryFailed.ts`, `ResultActions.tsx`, `ResultBanner.tsx`, `ResultLots.tsx`, `report.rs` (`RetryInfo`, `MAX_RETRY_ATTEMPTS`), `merge.rs` (`plan_total`), `lib.rs` (`Finished.started_at`, validación del intento) | U `retry.spec` (22), `ResultRetry.spec` (10), `useRetryFailed.spec` (16), `historyRetry.spec`, `useRunRecorder.spec`, `useHistory.spec`; Rust `merge_retry_tests` (5), `lib_retry_tests` (3), `report_tests` (2), `tests/reintento_lotes_real` (2, qpdf real); E `reintento-lotes` (escrito, NO ejecutado) | Cumplido | P4 (lote 4 parte A): reintenta solo los lotes que fallaron enteros, con su número y nombre (reloj de la corrida original para `{fecha}/{hora}`), reporte `Reporte_<sello>_reintentoN.csv` sin reescribir el original, máximo 5 intentos, clave de cifrado pedida de nuevo (nunca guardada), confirmación de sobrescritura si aplica y una sola entrada de historial. Convive con el reintento de pendientes (`retryPending`) de abajo |
| 5.20 reintentar pendientes y lotes fallidos (revisión) | `hooks.ts` `retryPending` (pendientes + documentos de lotes fallidos, `LotResult.docs` desde `merge.rs`), `ResultBanner.tsx` | U `hooks.spec` (`retryPending devuelve también los documentos de un lote que FALLÓ…`: qué rutas vuelven y cuáles no, sin reanalizar, y la nueva petición lleva solo esas), `ResultBanner.spec`; E `lote1` («Reintentar lotes fallidos» tras un fallo real por archivo en uso: se une al cerrarlo) | Cumplido | Cerrado en el lote 1 |
| 5.20 atajos de teclado | `shortcuts`, `rowKeys.ts`, `paste.ts` | U; E `ventana-teclado` (180-187) | Cumplido | |
| 5.20 paleta de comandos | `CommandPalette.tsx`, `paletteCommands.ts` | U (4+3+1); E `ventana-teclado` (192) | Cumplido | lote E |
| 5.20 interfaz en español e inglés, preparada para más idiomas | `src/i18n/*`, `src/locales/{es,en}.json` y `{es,en}.docs.json` (la ayuda, de carga perezosa; el inglés también se descarga bajo demanda), `src-tauri/src/i18n.rs`, selector en Ajustes, `docs/i18n-anadir-un-idioma.md` | U: guardias de paridad es↔en, variables, plurales, claves usadas y sin usar, ratchet de literales (baseline vacío), `i18nAppEn.spec` (recorrido completo de la app en inglés sin español residual), `i18nViewsEn.spec`, `docsContent.en.spec`, `toyLocale.spec` (idioma de juguete `xx`: solo catálogos + entrada en `LOCALES`), `docs.spec`/`catalogs.spec` (carga bajo demanda); Rust: `cargo test` (reportes, hoja índice con título «Contents» y mensajes en inglés, diagnósticos del motor traducidos `engine/detail_tests.rs`); E `idioma-completo` (ventana real: todas las pantallas en inglés, unión con `Reporte_` en `,` y columnas estables, hoja índice en inglés leída del PDF, `Pendientes_`/`Resumen_` en inglés, notificación en inglés, error del motor traducido, ayuda, Automático con idioma de sistema simulado, cambio en caliente que conserva el lote, sin desbordes a 1280/900/720 px) y `idioma-deshacer` | Cumplido | CA6 y CA7 cumplidos (paquete principal 1 123,06 → 1 020,98 kB; crecimiento neto de i18n ≈ 72 kB < 80). Límites: el texto de error que no es de la aplicación (stderr de qpdf, biblioteca PDFium, errores del sistema operativo) viaja sin traducir dentro de su frase traducida; los nombres de las variables de plantilla (`{paginas}`, `{peso}`…) y de las columnas CSV son estables a propósito; las entradas de historial guardadas antes de la migración se muestran en el idioma en que se escribieron; no hay revisión de un hablante nativo; los diálogos del sistema operativo siguen el idioma de Windows |
| 5.20 modo claro/oscuro/sistema | `theme.ts`, `ThemeMenu.tsx` | U `theme.spec`, `ThemeMenu.spec`; E `tema-movimiento` (170-179) | Cumplido | lote E; contraste AA medido en cada vista |
| 5.20 notificación de Windows | `tauri-plugin-notification`, `notify.ts`, ajuste `notifyOnFinish` | U `notify.spec`; E `ajustes` (decisión, módulo sustituido); E `notificacion-real` (plugin y backend reales, sin sustituir nada) | Cumplido | e2e `notificacion-real`: la app termina una unión real con la ventana sin foco y el servicio de notificaciones de Windows (WPN, `wpndatabase.db`) recibe el aviso «Unión terminada» / «1 lote unido.» (el binario de depuración se atribuye al AppUserModelID de PowerShell). Atribución instalada: el instalador NSIS generado (`target/release/nsis/x64/installer.nsi` + `shell.nsh`) fija el AppUserModelID `vali.pdf.batcher` (= `identifier`, el que usa el plugin en la app instalada) en los accesos directos; no se pudo ejecutar el instalador aquí (la ejecución fue denegada), por eso la comprobación visual del banner y de la atribución instalada queda en la guía manual 7.5 |

## §6. Contraseñas

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| 6.1 estados y transiciones | `engine`, `hooks.ts` | U; E `contrasenas` | Cumplido | |
| 6.2 interfaz | `PendingPasswords.tsx` | U; E `contrasenas` | Cumplido | |
| 6.3 contraseña incorrecta | idem | E (31) | Cumplido | |
| 6.4 salida sin cifrar y aviso | `merge.rs` | U | Cumplido | |
| 6.5 secretos solo en memoria | `engine/qpdf.rs` | U (no filtra la clave a la línea de comandos ni al error) | Cumplido | e2e usa solo `TEST_PASSWORD` |

## §7. Pantallas

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| 7.1 barra lateral: Nuevo lote, Historial, Perfiles | `Sidebar.tsx` | E | Cumplido | |
| 7.1 «Ajustes» como pantalla | `SettingsView.tsx`, entrada «Ajustes» (Ctrl+5) en `Sidebar`, `navigation.ts`, paleta | U `SettingsView.spec`, `Sidebar.spec`, `navigation.spec`; E `ajustes` | Cumplido | lote F: tema, subcarpetas, notificación, límite del historial y bienvenida; cada control usa el mismo dato que su atajo (menú lateral, Historial) y las reglas de la unión siguen solo en «Reglas» |
| 7.1 pasos, métricas, gráfica, cuerpo, barras de destino y acción | `BatchView` | E `layout` (42) | Cumplido | |
| 7.2 estados de pantalla | `BatchView`, `RunPanel`, `ResultBanner` | E `jornada-real` | Cumplido | |
| 7.3 lista con chips de corte | `LotList.tsx` | U; E `lista` | Cumplido | |
| 7.3 menú contextual por fila, tarjeta, lote y archivo generado | `contextMenu/` (`menuModel.ts` puro, `RowContextMenu.tsx`, `performAction.ts`, `useMenuPerform.tsx`, `MoveDialog.tsx`, `suppressNative.ts`), `ResultLots.tsx` (`OutputMenu`) | U `menuModel.spec` (26), `targets.spec`, `RowContextMenu.spec`, `performAction.spec`, `useMenuPerform.spec`, `MoveDialog.spec`, `ResultLots.spec`, `suppressNative.spec`; E `menu-contextual` (ratón, Mayús+F10 y tecla Menú, copiar, quitar y deshacer, mover a otro lote, selección múltiple, lote con confirmación, contraseña, miniaturas, archivo generado, 500 documentos), `menu-nativo-produccion` (exe de producción); C 171, 172 | Cumplido | Clic derecho, tecla Menú y Mayús+F10; el foco vuelve a la fila al cerrar; abre en < 100 ms con 500 documentos. «Abrir PDF» y «Mostrar» pasan por comandos propios que validan y llaman al plugin oficial `opener` desde Rust (la ventana no tiene permisos `opener:*`). Lo que no se pudo ver aquí: lector de pantalla real (paso manual 7.9) |
| 7.4 cuadrícula por lote | `LotGrid.tsx` | U; E `miniaturas` | Cumplido | |
| 7.4 virtualización con muchos documentos | Lista (`virtualRows.ts`, `DocRow.tsx`) y rejilla de Miniaturas (`gridVirtual/`, `LotGridVirtual.tsx`, `LotCard.tsx` `memo`, `anchor.ts`) | U `LotListVirtual.spec`, `DocRow.spec`, `virtualJump.spec`, `LotGridVirtual.spec`, `LotCard.spec`, `LotGridParts.spec`, `gridKeys.spec`, `gridLayout.spec`, `useGridWidth.spec`, `anchor.spec`; E `virtualizacion` (500 documentos), `rejilla-virtual` (500 facturas reales: decenas de tarjetas pintadas, Inicio/Fin, flechas 2D, un solo tope de Tab, selección que sobrevive al desplazamiento, ancla Lista↔Miniaturas y al cambiar de ancho, quitar a mitad sin salto, miniaturas solo de lo visible), `rendimiento-rejilla`; C 173 | Cumplido | Con más de 120 documentos la rejilla solo pinta las tarjetas visibles (≈ 20 de 500). Hallado y corregido en el e2e: el ancla al cambiar de vista o de columnas se quedaba a varias filas hasta medir las alturas reales (`settleScroll`) y tomaba como referencia la primera fila pintada, no la primera visible |
| 7.5 panel de reglas | `RulesPanel.tsx` (acordeón: Límites, Orden, Salida, Extras), `RulesLimits.tsx` (selector de perfil), `RulesMore.tsx`, `RulesOutput.tsx`, `PendingPasswords.tsx` (`CommonPassword`, contraseña común) | U `RulesPanel*.spec` (6 archivos, 42 pruebas), `rulesDirty.spec`, `rulesSummary.spec`; E `reglas-panel`, `reglas-ui` | Cumplido | Cubre límites, orden, salida con plantilla y vista previa, originales, perfil activo y recálculo al instante. La contraseña común vive en la barra de pendientes, no en el panel. Optimizar relleno y dividir ya existen (filas 5.8 y 5.9); las páginas en blanco ya existen (fila 5.12); normalizar y cifrar siguen sin existir porque el spec las difiere (filas 5.13 y 5.14) |
| 7.6 ejecución: fases, documento, Pausar, Cancelar | `RunPanel`, `RunPhases`, `RunHeader`, `RunWall`, `RunRail`, `RunLots`, `RunStats`, `RunActions`, `runModel.ts` `stageLine`; motor: `merge.rs` `verify_documents`, `group_lots`, `Progress.doc/paused/excluded/lotName` | U `RunScene.spec`, `RunStage.spec`, `RunPanel.spec`, `runModel.spec`, `merge.rs` (`the_four_phases_are_announced_in_order…`, `grouping_announces_each_lot…`, `documents_that_changed_since_the_analysis…`); E `escena-union`, `cancelar-pausar`, `lote1` (la línea nombra el documento de cada lote) | Cumplido | P6 (lote 1): Analizar verifica documento a documento (eventos agrupados cada 16), Agrupar fija el nombre final de cada lote antes de unir (acortados y conflictos incluidos) y Unir nombra el documento en curso y avanza por tramos. Límite real: `qpdf --progress` no sirve en vivo por tubería (spike S-P), así que dentro de una sola llamada de qpdf el avance salta al terminar el tramo; los lotes de un solo tramo avanzan por lotes terminados |
| 7.7 resultado y acciones | `ResultBanner` | U; E `jornada-real` (71) | Cumplido | |

## §8. Datos de salida

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| 8.1 convenciones de archivo | `report.rs`, `naming.rs` | U | Cumplido | |
| 8.2 CSV principal y columnas | `report.rs` | U; E `marcadores-reporte` | Cumplido | |
| 8.3 marcadores | `engine/qpdf.rs` | `originals_bookmarks_real.rs` | Cumplido | |
| 8.4 reporte de pendientes | `report.rs` | U; E `reportes-b2` (90) | Cumplido | |

## §9 a §11. Diseño, tokens, movimiento

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| 9.1 decisiones de layout | `BatchView` | E `layout`; `ventana-teclado` sin desbordes en 720x560, 900x640 y 1600x900 (180-182) | Cumplido | |
| 9.2 pantallas por construir (las del MVP) | vistas | E | Cumplido | |
| 10.1 a 10.4 color, tipografía, espacio | tokens CSS | E `tema-movimiento` | Cumplido | |
| 10.2 errores en tinta neutra | componentes de error | E `errores` (160-166) | Cumplido | Capturas 162 y 165 revisadas a ojo |
| 10.5 iconos | lucide-react | n/a | Cumplido | |
| 11.1 reglas de movimiento | CSS | E `tema-movimiento` | Cumplido | |
| 11.2 animación de proceso aprobada | `RunStage.tsx`, `RunWall.tsx`, `RunRail.tsx`, `RunLotCard.tsx` (anillo, montón, cuadernillo con lomo y cinta), `runFlight.ts`/`useRunFlights.ts` (vuelo con estela, onda), `run-motion.css`, `RunHeader.tsx` (NumberFlow 48 px), `RunStats.tsx` (tiempo y ETA) | U `useRunFlights.spec`, `RunStage.spec`, `RunScene.spec`, `RunStats.spec`; E `escena-union` (capturas 212, 266-268, 273) | Parcial | Implementados los puntos 1 a 3, 5 (vuelo, anillo, onda, sello, cuadernillo, riel), 7 en parte y 9 (ETA). No hay: aceleración progresiva de ritmo (+70 %), lista de verificaciones de «Guardar» (marcadores, originales, reporte) ni lista de actividad con FLIP, ni cierre con número de lotes y ola de barras. Nunca se comparó punto por punto con la referencia 02 |
| 11.3 contadores rodantes | contador | U | Cumplido | |
| 11.4 reducir movimiento | CSS | E `tema-movimiento` (`document.getAnimations()`) | Cumplido | |
| 11.5 la animación refleja el trabajo real | `runModel.ts`, `RunPhases.tsx`, `merge-progress.outcomes` | U `runModel.spec`, `RunScene.spec`; E `escena-union` | Cumplido | Fases y estado de cada lote vienen del motor; no hay simulación |

## §12. Arquitectura

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| 12.1 pila | repo | `pnpm build`, `cargo build` | Cumplido | |
| 12.3 motor PDF con contención de fallos | `engine/` | U; `engine_*.rs` | Cumplido | |
| 12.4 comandos IPC | `lib.rs` | U Rust | Cumplido | |
| 12.5 eventos de progreso | `lib.rs`, `hooks.ts` | U | Cumplido | |
| 12.5 limitar eventos a 30/s | `throttle.rs` (`Throttle`, `MergeGate`, `AnalyzeGate`), `lib.rs` | U Rust (7); E `virtualizacion` (análisis de 500 documentos: 33 eventos, máximo 30/s, el último siempre llega) | Cumplido | lote F; el cambio de lote y el 100 % nunca se descartan |
| 12.6 miniaturas y caché | `thumbs.rs` | U; E | Cumplido | |
| 12.7 persistencia JSON atómica | `settings`, `profiles`, `history` | U | Cumplido | |
| 12.8 analizar 100 PDFs en menos de 5 s | `e2e_real.rs` (`g4_hundred_files…`, `g4_five_hundred_files…`, NO ignorados) | `cargo test --test e2e_real g4`: 100 archivos, análisis 88 ms y unión 1,49 s; 500 archivos, análisis 760 ms y unión 2,41 s | Cumplido | Corpus sintético de 3 páginas por archivo, no «PDFs típicos de 5 MB»; la cota del test es holgada (60 s y 120 s). Solo se ignora `write_g4_corpus_for_memory_measurement` |
| 12.8 `plan_lots` de 1000 documentos en menos de 20 ms | `plan.rs` | n/a | Parcial | Hay pruebas de propiedades, pero ninguna mide el tiempo con 1000 documentos. Cerrable con una prueba corta |
| 12.8 60 fps con 500 filas virtualizadas | `LotList` virtualizada, filas `memo` | E `rendimiento-lista` (build de producción: `target/release`, interfaz empaquetada, 500 facturas reales, desplazamiento sostenido 3 s): 1500, 3000 (3 pasadas) y 6000 px/s: 179 fotogramas, media 16,67 ms (60,0 fps), p95 16,8 a 17,2 ms, máx 17,4 ms; umbral del e2e: media ≥ 58 fps y p95 ≤ 20 ms | Cumplido | Medido en producción, sin optimizaciones adicionales ni umbral rebajado; en desarrollo (React en modo dev) daba ≈ 54 fps y ya no se asevera allí. Es el techo del monitor (60 Hz): todo fotograma llegó a tiempo. Rejilla de Miniaturas (e2e `rendimiento-rejilla`, mismo método y umbrales, 500 facturas reales): 1500, 3000 (3 pasadas) y 6000 px/s: 179 fotogramas, media 16,67 ms (60,0 fps), p95 17,0 a 17,1 ms, máx 17,2 ms. |
| 12.8 memoria pico menor de 1 GB con PDFs de 100 MB | n/a | n/a | NV | Requiere corpus grande y medición manual |

## §13. Errores y casos límite

| Caso | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| PDF dañado o truncado | `engine` | E `pendientes`, `errores` | Cumplido | Sin intento de reparación |
| 0 páginas | `engine` | U | Cumplido | |
| Cifrado sin clave o errónea | §6 | E | Cumplido | |
| Sin espacio en disco | `space.rs` (`required_bytes`, `check`, `lot_needs`), `merge.rs` `space_problem`, `lib.rs` `estimate_space`/`free_space`, `SpaceDialog.tsx`, `hooks.ts` `checkSpaceThenLaunch` | U `space.rs`, `merge.rs` (`a_lot_that_does_not_fit_stops_the_run_cleanly…`), `SpaceDialog.spec`, `hooks.spec` (espacio); E `lote1` (espacio, crítico) | Cumplido | P7 (lote 1): estimación previa por volumen (×1,15 + 64 MB + reportes; copiar suma los originales; mover en el mismo volumen, 0), aviso con «Unir de todos modos» salvo faltante crítico (< 5 %), y comprobación por lote que detiene la corrida sin dejar `.part`. Si el sistema no informa del espacio, no bloquea. Prueba con volumen imaginario `VALI_E2E_FREE_BYTES` (solo depuración); el disco lleno real queda en `docs/verificacion-manual-m1.md` (VHD) |
| Ruta larga o caracteres inválidos | `naming.rs` (`sanitize`, `fit_to_path`: ruta ≤ 240 UTF-16, `~` + 8 hex de SHA-256), `merge.rs` `lot_target`/`group_lots`/`fs_long`, `engine/qpdf.rs` `run_staged` | U `naming.rs` (tabla), `merge.rs` (`a_name_too_long_for_the_path_is_shortened…`, `a_destination_too_long_for_any_name_fails_every_lot_in_the_group_phase…`), `lote_b2_real` (destino de 200 caracteres), `engine_spike` (origen de 300); E `lote1` (181) | Cumplido | P8 (lote 1): el nombre se acorta con hash y se avisa (`engine.naming.shortened`, columna `nombres_acortados` del resumen); un destino tan largo que no cabe ningún nombre falla en Agrupar con `engine.path.destTooLong`, sin escribir nada. Cambio de contrato: ya no se aceptan rutas de SALIDA de más de 240 caracteres (antes de P8 algunas pasaban de 260 con `\\?\`); tres pruebas de integración que usaban 270 caracteres ahora usan 200 |
| Archivo bloqueado o en uso | `retry.rs` (`open_read`, `LOCK_BACKOFF` 150/400/900 ms, `WaitBudget` 30 s), `analyze.rs` (`DocStatus::InUse`), `engine/qpdf.rs` (`merge_failure_for`: «Permission denied» sobre un original retenido = bloqueo), `merge.rs` `merge_retry`, `BatchView` («Reintentar lectura») | U `retry`, `analyze`, `qpdf` (`a_permission_denied_on_an_input_held_open…`), `merge.rs` (`a_merge_blocked_by_another_program_is_retried…`), `hooks.spec`, `BatchView.spec`; E `lote1` (original retenido por otro proceso al analizar y después de analizar) | Cumplido | P5 (lote 1): lectura, miniaturas, análisis, unión y originales reintentan ×3 con espera creciente; un documento que sigue en uso queda «En uso» (pendiente recuperable) y una unión bloqueada falla con esa causa sin `.part` y se reintenta con «Reintentar lotes fallidos». Un antivirus que retenga el archivo más de ~1,5 s agota los reintentos (se informa, no se pierde nada) |
| Error de qpdf, PDFium o Windows | `engine/classify.rs` (tabla de patrones de qpdf comprobada contra qpdf 12.4; códigos de `FPDF_GetLastError`; errores de Windows por `raw_os_error`, nunca por texto), `engine/qpdf.rs` (`merge_failure`, `launch_error`, `io_error`), `engine/pdfium.rs` `map_err`, `merge.rs`/`pathsafe.rs` (`io_msg`), `TechDetail.tsx` + `ResultSide.tsx`/`ResultLots.tsx`/`HistoryDetail.tsx`/`DocPreviewInfo.tsx`, catálogo `engine.tool.*` | U `classify_tests.rs` (cada patrón con texto real, texto desconocido, códigos 5/32/112/3 y la tabla completa); integración `errores_herramientas.rs` (qpdf y PDFium reales sobre PDFs dañados, sin raíz, sin páginas, protegidos con «clave-e2e»); U `ErroresHerramientas.spec.tsx`; E `errores-herramientas` (capturas 167 a 169) | Cumplido | El motivo sale traducido y a nivel de error; el texto original va como «Detalle técnico» plegable (teclado, seleccionable, copiable). Lo que no se reconoce conserva el texto crudo de siempre |
| Origen cambia o desaparece | `merge.rs seal_one`, `lib.rs check_request` | U (4 nuevos); `e2e_real`; E `errores` | Cumplido | lote E: se excluye con aviso y el resto del lote se une |
| Conflicto de nombre | §5.4 | `e2e_real` | Cumplido | |
| Documento enorme | `merge.rs` | `e2e_real` (miles de páginas) | Parcial | Se une; no hay aviso de tiempo |
| Cierre de la app durante la ejecución | `closeGuard.ts`, `ConfirmDialog` en `App` | U `closeGuard.spec`; E `cierre-union` (cerrar con el comando real de la ventana, «Seguir uniendo», «Cancelar y cerrar»: se conservan los lotes sellados, sin `.part`, originales intactos, la app termina) | Cumplido | lote F; la X de la barra de título real: NV (guía manual 7.5) |
| Rutas de red o unidades desconectadas | `check_request` | E `errores` | Cumplido | |
| OneDrive «solo en la nube» | `cloud.rs`, estado `cloudOnly`, `analyze.rs`, `merge.rs`, aviso en `BatchView` | U Rust (5, con los tres atributos); U Rust `cloud_placeholders` (marcadores reales de la API de archivos en la nube de Windows); U `BatchView.spec`, `DocActions.spec`; E `nube` (`attrib +O`); E `nube-real` (proveedor de pruebas); E `nube-onedrive` (OneDrive REAL, `E2E_ONEDRIVE=1`) | Cumplido | Con OneDrive ya sincronizando (cuenta personal, `cid` presente), el e2e `nube-onedrive` sube 3 PDFs sintéticos (nunca del corpus) a `OneDriveali-pdf-batcher-prueba-nube`, OneDrive los sincroniza, `attrib +U -P` libera el espacio y Windows los marca con RECALL_ON_DATA_ACCESS / RECALL_ON_OPEN (0x400000 / 0x40000); la app muestra el aviso «solo en la nube (OneDrive)», los deja pendientes «Solo en la nube · no se unirá», analizar y unir NO los hidrata (los atributos siguen) y el lote solo trae el documento local. Tras hidratar uno de verdad (leerlo), pierde la marca, la app ya lo une (lote de 4 páginas) y desaparece el aviso. La subcarpeta se borra al terminar (verificado: solo queda lo del usuario). La app no descarga por su cuenta: deja el archivo pendiente (decisión de producto). Es opt-in porque sube a la nube del usuario; captura 214 |
| Plan vacío | `canStart` | U; E | Cumplido | |

## §14. Seguridad y privacidad

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| Todo local, sin telemetría | repo | revisión | Cumplido | CSP `connect-src ipc: http://ipc.localhost` |
| Secretos en memoria | §6.5 | U | Cumplido | |
| Validación de rutas, rechazo de UNC | `pathsafe.rs` (`resolve_local`, `resolve_for_write`, `has_link_ancestor`), `scan.rs` (`Expanded`), `check_request`/`check_dest`/`export_target` en `lib.rs`, `originals.rs` | U `pathsafe`, `scan`, `lib.rs` (junction y enlaces), `merge.rs` (`a_destination_that_is_a_junction…`); E `errores`, `lote1` | Cumplido | P9 (lote 1): enlaces y junctions dentro de carpetas se omiten con aviso; una entrada explícita o un destino que sea un enlace se sigue solo si lleva a un recurso local (la red y los dispositivos se rechazan) y se revalida antes de renombrar (TOCTOU); un archivo enlazado nunca se mueve ni se borra como original; el reporte no se escribe a través de un enlace |
| PDFs como entrada no confiable | `engine/` | `engine_spike.rs` | Cumplido | |
| Permisos mínimos y CSP | `tauri.conf.json` | revisión | Cumplido | |
| Escaneo del antivirus (G5) | n/a | n/a | NV | Guía manual 7.1 |

## §15. Accesibilidad

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| Contraste AA | tokens | E `tema-movimiento` (detector WCAG 4,5 con control de umbral) | Cumplido | |
| Foco visible | `focus-visible` | E `ventana-teclado` (185) | Cumplido | |
| Teclado: flechas, Espacio, Supr, Intro | `rowKeys.ts` | U; E | Cumplido | |
| Roles ARIA y `aria-live` | varios | U | Parcial | Sin prueba con lector de pantalla |
| Objetivo táctil de al menos 40 px | tarjetas `h-10` | E (189) | Parcial | Solo se midieron las acciones de las tarjetas |
| Tamaños de ventana mínimos | layout | E (180-182) | Cumplido | |
| Lector de pantalla real | n/a | n/a | NV | |

## §16. Calidad, pruebas y entrega

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| 16.1 unitarias Rust y propiedades de `plan` | `plan.rs` | `cargo test` | Cumplido | |
| 16.1 corpus malformado | `engine_spike.rs` | `cargo test` | Cumplido | |
| 16.1 integración con PDFs reales | `tests/*_real.rs` | `cargo test` | Cumplido | |
| 16.1 UI con Vitest | `src/*.spec.*` | `pnpm vitest run` | Cumplido | |
| 16.1 e2e, claro/oscuro, movimiento reducido, capturas | `e2e/` | E | Parcial | Las capturas se guardan y se revisan a ojo; no se comparan automáticamente con las de referencia |
| 16.1 rendimiento 100 y 500 documentos | `e2e_real.rs` (G4), e2e `rendimiento-lista`, `rendimiento-rejilla`, `virtualizacion` | G4 ejecutado en la revisión final (ver 12.8); 500 facturas reales a 60 fps | Cumplido | Las cotas de G4 son holgadas (detectan regresiones de órdenes de magnitud, no miden contra un objetivo fino) |
| 16.2 instalador NSIS por usuario | `tauri.conf.json` | n/a | NV | Guía manual 7.4 |
| 16.2 firma de código | n/a | n/a | NV | Sin certificado |
| 16.3 M0 a M2 | | | Cumplido | |
| 16.3 M3: miniaturas, duplicados, límite por peso con re-corte | ver 5.15, 5.11, 4.2 | ver esas filas | Cumplido | Estaban en «No cumplido» por error de redacción |
| 16.3 M3: páginas en blanco | ver 5.12 | ver 5.12 | Cumplido | Implementadas con revisión obligatoria por defecto |
| 16.3 M3: «verificación completa» | `verify.rs` (niveles rápida/estándar/completa, muestreo, tope de 120 s, cancelación), `engine/qpdf_post.rs` (`check_file`, `outline_page_targets`), `engine/pdfium.rs` (`render_check`, `text_of`), `merge.rs` (`Staged::seal`, fase `verify`), `report.rs`/`report.ts` (columna `verificacion`), `RulesOutput.tsx`, `ResultLots.tsx` | U `verify_tests.rs` (27), `merge.rs`, `report_tests`, `encryptVerify.spec`; R `cifrado_verificacion_real` (sano pasa; truncado al 50 %/90 % y xref pisada fallan con `engine.verify.structure`; páginas distintas fallan); E `verificacion` (captura 207) | Cumplido | Definida en el spec H. El lote que no pasa no se sella, no deja `.part` y no mueve originales. Sin PDFium el nivel queda «parcial». La comparación de texto de los documentos es solo un aviso. NO implementado: detección de una imagen corrupta incrustada (criterio 6 del spec: PDFium es indulgente y no hay fixture); no se midió el tiempo del e2e `jornada-real` (criterio 1) |
| 16.3 M4: hoja índice | `indexsheet.rs`, `merge.rs` | E `reportes-b2` (94) | Cumplido | Ver 5.7 |
| 16.3 M4 (dividir, optimizar relleno, cifrar) | ver 5.9, 5.8, 5.14 | ver esas filas | Cumplido | Definidos en el spec H, parte B2. Normalizar (5.13): hecho (spec F) |
| 16.3 M5 (argumentos de línea de comandos, encadenado, carpeta vigilada) | ver 5.18 y 5.19 | ver esas filas | Cumplido salvo el encadenado | Argumentos e instancia única (lote 5a) y carpeta vigilada (lote 5b) hechos; el botón del descompresor es de otro repositorio. La bandeja (D7) quedó fuera de M5 y ya existe aparte |

## §17. Decisiones abiertas y riesgos

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| Motor pdfium + qpdf | `engine/` | `engine_*.rs` | Cumplido | |
| R2 PDFs exóticos (firmas digitales, XFA, capas): «se avisa si se detectan» | `engine/pdfium.rs` (`features_of`: firma con valor y XFA en la MISMA apertura del análisis), `engine/features.rs` (capas y firmas anidadas bajo `/Kids`, que PDFium no ve: filtro en Rust sobre los bytes y los `/ObjStm` descomprimidos; qpdf solo para confirmar), `engine/qpdf.rs` (`WithRestrictions::inspect_full`), `analyze.rs`, `models.rs` (`signed`/`xfa`/`layers` en `DocInfo`, `#[serde(default)]`), `report.rs` (`features_note`), `merge.rs` (`LotDoc.features`); `mergeLoss.ts`, `MergeLossBadges.tsx` (insignias y aviso), `DocActions.tsx` (`DocFlags`, lista y miniaturas), `BatchView.tsx`, `report.ts`, `planCsv.ts`, `lots.ts`, ayuda «Firmas, XFA y capas» | U `features_tests` (11), `analyze` (rasgos y compatibilidad de historial), `report_tests` (nota es/en, solo en lotes sellados); R `avisos_firma_xfa_capas_real` (6: detección tal cual, con flujos de objetos y cifrada AES-256 desbloqueada; firma anidada; campo de firma vacío y PDF normal sin aviso; lo que hace la unión con cada caso; 500 documentos); U `mergeLoss.spec`, `MergeLossBadges.spec`, `lots.spec`, `planCsv.spec`, `report.spec`, `docsContent.spec`; E `avisos-firma-xfa-capas` (3; C 281-282) | Cumplido | Medido con qpdf real (no supuesto): la unión COPIA el campo de firma con su `/V` y su `/ByteRange` antiguo (que ya no cubre el archivo unido, y `/SigFlags` se pierde), así que la firma queda inválida; descarta `/AcroForm /XFA` y deja el campo AcroForm de respaldo con su valor; descarta `/OCProperties` y la capa oculta pasa a verse. Los avisos dicen exactamente eso. La cabecera del reporte (§8.2) no cambia: va en `nota`. Coste (debug, 500 documentos en caliente): +0,6 a 0,75 s sin capas (277 ms → 0,9-1,0 s); cada documento con capas suma una confirmación con qpdf (~65 ms). Hallazgos de PDFium: cuenta también los campos de firma vacíos (se exige `/Contents` o `/ByteRange`) y no cuenta una firma anidada bajo `/Kids` (la completa qpdf). Pendiente humano (guía 7.17): firmas, XFA y capas REALES en Adobe |
| Falsos positivos del antivirus | n/a | n/a | NV | Guía manual 7.1 |
| Certificado de firma | n/a | n/a | NV | |

## §18. Uso de las referencias de diseño

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| Referencias como guía de layout y tokens | `docs/design/references` | C `docs/design/screenshots` | Cumplido | |
| Comparación fiel con la referencia 02 | n/a | n/a | Parcial | No hecha |

## Implementado en este lote a partir de la auditoría

Orden manual, paleta Ctrl+K, chips de límites, destino «Unidos», pegar rutas, teclado de filas, selector de tema, exclusión de documentos desaparecidos o cambiados, error de inicio persistente, clasificación de errores de escritura, acciones de tarjeta fuera de la miniatura y ayuda actualizada.

## Lote F (cierre de lo viable)

Destello de lotes (§4.5), exportar el plan como CSV (§5.20), notificación de Windows (§5.20, con la salvedad de arriba), pantalla Ajustes (§7.1), límite de 30 eventos de progreso por segundo (§12.5), lista virtualizada (§12.8, 60 fps demostrados en producción), confirmación de cierre durante una unión (§13), aviso y exclusión de archivos solo en la nube (§13) e interruptor «Incluir subcarpetas» (§5.1). Un archivo solo en la nube es un nuevo estado de documento (`cloudOnly`): va a pendientes, sale en `Pendientes_…csv` y en el historial.

## Viable pero no implementado

Arrastrar filas choca con `dragDropEnabled`; se cubre con Subir/Bajar, «Mover a otro lote…» del menú contextual y teclado.

## Fase 2 (rejilla virtual, menú contextual y duplicados en bloque)

Cerrado: virtualización de la rejilla (§7.4), menú contextual (§7.3) y acciones en bloque sobre duplicados (§5.11). Decisión del usuario: abrir PDF y mostrar ubicación con el plugin oficial `tauri-plugin-opener`, sin código manual de `explorer.exe`.

**Modelo de seguridad del opener (lista blanca)**: `capabilities/default.json` no concede ningún permiso `opener:*`, así que la interfaz no puede invocar el plugin; abrir y mostrar solo se hace con los comandos propios `open_document` (PDF local existente con extensión `.pdf` real tras canonizar), `open_folder` y `reveal_in_folder`, que validan (sin UNC ni URL, existente, del tipo esperado) y llaman al plugin desde Rust. No existe lista de bloqueo de extensiones. Verificado: pruebas Rust (rechazo de `.exe`, `.msc`, `.rdp`, `.inf`, `.lnk`, UNC, URL, carpeta como PDF, inexistente, doble extensión) y e2e `lista` en el exe real (los comandos rechazan sin llegar al plugin; `plugin:opener|open_path`, `reveal_item_in_dir` y `open_url` fallan por permiso; «Abrir PDF» funciona por el comando). En depuración, `VALI_OPENER_LOG` anota la llamada al plugin en vez de abrir el Explorador (en release no existe). No se prueba abrir de verdad un archivo inexistente: Windows muestra un cuadro modal; la validación previa lo evita.

Destino de los avisos: `ctx.*` y `dupes.*` en `es.json` y `en.json` (paridad, plurales y uso comprobados por los guardas de i18n).

## No verificable aquí

Bitdefender, diálogos nativos reales, Explorador real, instalador NSIS firmado, lector de pantalla, memoria con PDFs de 100 MB, la atribución del aviso de Windows con la app instalada (solo comprobada en el script del instalador), la X de la barra de título, el clic real sobre el icono de la bandeja de Windows y su menú contextual (marcado como paso manual en 7.12) y la impresión humana de fluidez con la app instalada: pasos en `docs/verificacion-manual-m1.md`, secciones 7.1 a 7.7 y 7.12.

## Lote G (lote fallido en vivo, fases reales, escena adaptable y revisión visual)

**A. Lote fallido en vivo.** `merge-progress` lleva ahora `outcomes: [{n, status}]` (sealed | skipped | failed), emitido desde `merge.rs` en el instante en que cada lote termina. `deriveRun`, `RunLots`, `RunWall` y `RunRail` leen esa lista; la inferencia por orden se eliminó. Un lote omitido por «Conflict::Skip» es ahora `skipped`, ya no se confunde con fallo. `#[serde(default)]` mantiene compatible el contrato anterior. Pruebas: cargo (fallo en el lote del medio, omitido, deserialización antigua), vitest (modelo, lotes, muro, riel, demo `?demo=fallo-medio`) y e2e real `escena-union` («lote fallido en vivo»: PDF roto sin cambiar tamaño ni fecha, se marca ESE lote, los demás se sellan; captura 273).

**B. Fases reales.** El motor anuncia `analyze`, `group`, `merge`, `index`, `seal`, `save`, `originals`, `reports`. `RunPhases` se enciende con ellas (`data-state`), sin simulación.
- Analizar = repaso por documento al empezar la unión (comprueba que cada archivo no cambió desde el análisis). El análisis profundo real ocurre antes, en `analyze-progress`.
- Agrupar = fijar el plan y los totales al empezar; la agrupación real se calcula antes de pulsar Unir (plan.rs), por eso es breve.
- Unir = lotes (qpdf une cada lote de forma atómica: no hay avance por documento dentro de un lote; los documentos se cuentan al sellar el lote).
- Guardar = guardar, mover originales y escribir reportes. Su estado «hecho» casi nunca se ve: el panel se sustituye por el resultado al terminar. La referencia 02 dibuja estos cuatro pasos solo como adorno (clases `.on`, sin lógica); aquí se vinculan a eventos reales, no hay fase de la referencia sin correspondencia.

**C. Escena para pantallas grandes.** `wallLayout` elige el recuadro más grande que cabe (subcolumnas para lotes con muchos documentos, densidad adaptable, sin números si no caben), `useBoxSize` mide el contenedor y la tarjeta pasa a la derecha con contenedor ≥ 860 px. Verificado visualmente con 1, 2, 5 y 30 lotes y de 3 a 500 documentos, sin scroll global.

**D. Revisión visual real.** El `resize_window` de Chrome MCP no cambia el tamaño real de la ventana; se usó `playwright-core` sobre Chrome real con emulación CDP (`Emulation.setDeviceMetricsOverride`) a 1600/1200/900/720, claro y oscuro, y `reducedMotion`. No es un iframe. Correcciones hechas: resultados a 720×560 (estadísticas compactas, acciones siempre visibles), visor de PDF a <900 px (la vista previa y el detalle ya no se tapan; el zoom funciona) y **foco por teclado** (contorno de 2 px con `--focus-ring`, ≥3:1 en claro y oscuro, comprobado en `contrast.spec.ts`). Capturas finales 274-298 en `docs/design/screenshots/` (`NNN-revision-*`).

Límites: no se abrió una a una cada combinación oscuro × cada ancho (se abrieron representativas); la emulación de reducir movimiento la cubre el e2e existente, no una captura propia nueva.

## Conciliación posterior a los lotes F y G

Cada fila se contrastó con el código y las pruebas de la rama (`2ed86c0`). Se confirmó que existen los archivos y las pruebas citados, salvo `ThemeToggle.tsx` (hoy `ThemeMenu.tsx`, corregido). Estado de las pruebas en esa fecha: `pnpm vitest run` 1179 pruebas en verde; `cargo test --test e2e_real g4` en verde (100 archivos: análisis 88 ms, unión 1,49 s; 500 archivos: análisis 760 ms, unión 2,41 s). No se volvieron a correr los e2e de ventana real: su evidencia es la registrada en cada fila.

Filas cambiadas: 5.4 conflictos (Cumplido a Parcial: falta la confirmación explícita de «Sobrescribir»), 5.4 destino (matizada), 5.20 reintentar fallidos (matizada, sigue Parcial), 5.20 pausar (evidencia), 5.20 tema (archivo corregido), 7.5 (Parcial a Cumplido), 7.6 (matizada, sigue Parcial), 11.2 (matizada con lo hecho y lo que falta, sigue Parcial), 11.5 (evidencia), 12.8 (dividida: análisis de 100 archivos Cumplido; plan de 1000 documentos Parcial sin medición), 13 ruta larga (la descripción anterior era falsa: ya hay recorte con hash), 16.1 rendimiento (Parcial a Cumplido) y 16.3 (dividida por hito; M3 sin «No cumplido» indebido).

## Clasificador de errores de herramientas

Los mensajes de qpdf (stderr, en inglés), de PDFium (`FPDF_GetLastError`) y de Windows (`raw_os_error`) se muestran traducidos y como error; el texto original queda como «Detalle técnico» plegable. Texto de qpdf: tabla de patrones en `engine/classify.rs`, comprobada ejecutando el qpdf del proyecto (12.4.3) sobre PDFs sintéticos (sin cabecera, sin raíz, sin árbol de páginas, solo cabecera, protegido sin clave y con clave errónea, cifrado desconocido, rango fuera de límites, archivo inexistente, destino no escribible, nombre no válido). PDFium: por el código numérico (formato 3, seguridad 5, página 6, desconocido 1; contraseña 4 sigue siendo `WrongPassword`). Windows: por número (2/3 no se encuentra, 5 acceso denegado, 19 solo lectura, 21 unidad no lista, 32/33 en uso, 39/112 disco lleno, 53/67 red, 123/161/267 nombre no válido, 206 ruta larga, 1117 error de E/S); un código no listado conserva el texto del sistema. Un texto que no coincide con ningún patrón se muestra crudo como antes.

Límites honestos:

- qpdf no emite códigos de error finos: se reconoce por el texto en inglés de qpdf 12.x. Una versión futura que lo reescriba caería en «sin clasificar» (texto crudo), nunca en un error falso. La coincidencia es por fragmento sobre todo el stderr, así que una ruta que contenga esas frases podría confundirla (improbable).
- Patrones no reproducidos aquí con qpdf real, tomados de su código fuente: «object N M not found in file after regenerating cross reference table» (`badObject`), «unknown security handler» (`unsupportedEncryption`), «Too many open files», «Input/output error» y «File name too long». Están en la tabla y en las pruebas unitarias con el texto esperado, pero sin verificar contra el ejecutable.
- Firma digital: qpdf no falla por una firma, así que no hay patrón de «firma no soportada»; un cifrado desconocido sí está cubierto.
- En un fallo de unión por «Permission denied», la frase sigue siendo la del destino («permisos o espacio en disco»), porque qpdf no distingue el original del destino; el original sondeado y retenido por otro programa sigue siendo «en uso».
- El CSV del reporte y el historial guardan el motivo traducido; el detalle técnico se ve en el resumen final, la tarjeta del lote, el detalle del historial y el panel de detalles del documento, no en el CSV.
- Los errores que llegan a la interfaz como texto (no como mensaje con código) no tienen detalle técnico plegable: se muestran como antes.

## Trabajo restante

Lista cerrada y priorizada. Nada de lo que no está aquí queda pendiente en el alcance del MVP.

### (a) Parciales cerrables por código

1. ~~**Confirmación explícita de «Sobrescribir»** (§5.4)~~ **Hecha** (tarea 0-X, ver fila 5.4): el spec la pide y la interfaz no la tenía. Un `ConfirmDialog` al elegir la opción o al pulsar Unir, más prueba unitaria y e2e. Es la única diferencia del spec que cambia el comportamiento de forma visible y con riesgo de pérdida de datos.
2. ~~**Reintento de lotes fallidos** (§5.20)~~ **Hecho (lote 1)**: prueba de `retryPending` con un lote fallido y e2e que reintenta tras el fallo real por archivo en uso. **Ampliado (lote 4, P4)**: reintento verificable solo de los lotes fallidos (hasta 5 veces, mismo nombre, reporte `_reintentoN`). Pendiente de ejecutar el e2e `reintento-lotes`.
3. ~~**Medir `plan_lots` con 1000 documentos < 20 ms** (§12.8)~~ **Hecho (lote 1)**: `planning_a_thousand_documents_takes_under_twenty_milliseconds` (mejor de 5, cota generosa y deliberada).
4. **Lista de verificaciones de «Guardar» y cierre de la animación** (§11.2 puntos 6 y 7): se pueden enlazar a las fases `index`, `originals`, `reports` que el motor ya anuncia. Aceleración progresiva y lista de actividad con FLIP son cosméticos y pueden quedar fuera.
5. ~~**Destino por defecto con varios orígenes** (§5.4)~~ **Hecho (lote 4, P2)**: última carpeta usada si existe y es escribible, si no ancestro común. Pendiente de ejecutar el e2e `destino-defecto`.
6. ~~**Ruta completa larga** (§13)~~ **Hecha (lote 1, P8)**.
7. ~~**Orden manual: persistencia y arrastre** (§5.2)~~ **Hecho (lote 4, P1)**: arrastre por eventos de puntero (no HTML5; `dragDropEnabled` sigue encendido) y orden recordado en `memory.json`. Pendiente de ejecutar el e2e `orden-arrastre` y la guía manual 7.15.
8. **Objetivos táctiles de 40 px en el resto de controles** (§15): solo se midieron las acciones de tarjetas; extender la medición del e2e a filas, barra lateral y botones de iconos.
9. ~~**Reintento ×3 al leer un archivo en uso** y **estimación previa de espacio en disco** (§13)~~ **Hechos (lote 1, P5 y P7)**.
10. ~~**Enlaces simbólicos en rutas de entrada y destino** (§14)~~ **Hecho (lote 1, P9)**.

### (b) Diferidos por el spec (v1.1, v2, M3 a M5)

- v1.1: ~~páginas en blanco (5.12)~~ **hecho (spec C)**, ~~cifrado de la salida (5.14)~~ **hecho (spec D)**, ~~argumentos de línea de comandos (5.18)~~ **hecho (lote 5a, spec E)**; encadenar con el descompresor queda en ese repositorio.
- v2: ~~normalización de tamaño (5.13)~~ **hecha (spec F)**, ~~carpeta vigilada (5.19)~~ **hecha (lote 5b, spec G)**. La bandeja del sistema (D7) ya NO está diferida: se implementó como opción apagada por defecto («Mantener en la bandeja al cerrar»); solo queda su paso manual (d.9).
- Opciones avanzadas del panel de reglas (7.5): ~~faltan las de normalizar~~ **hechas (spec F)**. ~~«Verificación completa» de M3~~ **hecha (spec H)**; definiciones de M3, M4 y M5 en `spec interno`, parte B.

### (c) Límites conocidos (no se corrigen sin cambiar de diseño)

- Dentro de UNA llamada de qpdf (un tramo de hasta 150 páginas o 64 MB) la pausa espera a que termine y el avance salta al terminar el tramo: `qpdf --progress` no sirve en vivo por tubería (spike S-P). Entre tramos, lotes, documentos verificados y originales, la pausa y el progreso sí son inmediatos.
- Arrastrar filas para reordenar choca con `dragDropEnabled` de Tauri (se cubre con Subir/Bajar, «Mover a otro lote…» y teclado).
- Texto de error ajeno a la app (stderr de qpdf, PDFium, sistema operativo) viaja sin traducir dentro de su frase traducida; nombres de variables de plantilla y columnas CSV son estables a propósito; los diálogos nativos siguen el idioma de Windows.
- La app no descarga archivos «solo en la nube»: los deja pendientes (decisión de producto).
- Los e2e comparan a ojo con las capturas de referencia; no hay comparación automática de píxeles (§16.1).
- Los G4 usan un corpus sintético de pocas páginas y cotas holgadas, no PDFs de 5 MB ni de 100 MB.

### (d) Pasos manuales del usuario (guía `docs/verificacion-manual-m1.md`, 7.1 a 7.7)

1. Escaneo de Bitdefender y falsos positivos del antivirus (§14, §17).
2. Instalar el NSIS generado, ver el banner de notificación con la atribución instalada, la X real de la barra de título y la impresión de fluidez con la app instalada.
3. Diálogos nativos reales (elegir carpeta, abrir archivos) y Explorador real.
4. Lector de pantalla real (NVDA o Narrador) sobre roles ARIA y `aria-live` (§15).
5. Memoria pico con PDFs de 100 MB (§12.8, < 1 GB).
6. Certificado de firma de código: decidir si se compra; sin él quedan los avisos de SmartScreen (§16.2).
7. Revisión de un hablante nativo del catálogo inglés.
8. Comparar la animación de proceso con la referencia 02 a ojo, para decidir cuánto del punto (a)4 hace falta.
9. **Bandeja del sistema** (D7, implementada de forma opcional y apagada por defecto): **paso manual pendiente** (`docs/verificacion-manual-m1.md`, 7.12): el clic real sobre el icono de la bandeja de Windows y su menú contextual no se automatizan. Lo demás lo cubren el e2e `bandeja` (ajuste, persistencia, icono creado/quitado, X oculta o cierra, «Abrir»/«Salir» con y sin unión en curso, idioma) y `cargo test tray`.

## Cifrado de salida y verificación completa (lote 3a)

Cifrado AES-256 de cada lote (spec D) y verificación en tres niveles (spec H). Límites honestos: (1) el diálogo de clave se abre tras confirmar conflictos y espacio, no antes; (2) JavaScript no puede borrar una cadena de la memoria, así que la clave vive en el estado del diálogo hasta que se desmonta; (3) la columna `verificacion` solo existe si el nivel es estándar o completa, para que el reporte rápido sea idéntico al de siempre; (4) la detección de una imagen incrustada corrupta no está implementada; (5) la comparación del texto entre original y lote es solo un aviso; (6) con el cifrado de origen (PDF protegido) y cifrado de salida a la vez, el lote sale cifrado con la clave nueva. Prueba humana: `docs/verificacion-manual-m1.md`, 7.13.
