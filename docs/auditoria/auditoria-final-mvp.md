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
| 4.2 re-corte por peso real tras unir | no existe | n/a | No cumplido | diferido por spec (M3) |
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
| 5.2 orden manual | `OrderKey::Manual`, `manualOrder.ts`, `movePath`, `MoveButtons` | U (Rust 2, manualOrder 5, hooks 2, rowKeys, LotList, LotGrid); E `orden-manual` (190, 191) | Parcial | Subir/Bajar y Alt+flecha; el PDF unido sigue el orden (marcadores). Arrastrar filas no está (choca con `dragDropEnabled` de Tauri). El orden manual no se guarda entre sesiones |
| 5.3 máx. páginas y peso, al menos uno, validación inline | `RulesPanel`, `settings.ts` | U; E `layout` | Cumplido | |
| 5.3 presets 25/50/100 págs y 5/10/20 MB | `LimitPresets.tsx` | U (3) | Cumplido | Sin e2e ni captura propios; la prueba del componente se escribió junto con él |
| 5.4 barra «Guardar en» visible | `BatchView` | E `layout` | Cumplido | |
| 5.4 destino por defecto `Unidos` junto al origen | `destination.ts`, `App.tsx` | U; E `destino-acciones` (188) | Parcial | Con un solo origen sí; con varios no propone «la última usada» |
| 5.4 disposición plana o subcarpeta | `merge.rs`, `naming.rs` | U; `e2e_real` | Cumplido | |
| 5.4 plantilla con variables y vista previa | `naming.rs` | U | Cumplido | |
| 5.4 conflictos renombrar, omitir, sobrescribir | `merge.rs` | `e2e_real conflict_policies` | Cumplido | La confirmación explícita de «Sobrescribir» en la UI no se verificó en e2e |
| 5.4 escritura atómica `.part` | `merge.rs` | U; `e2e_real` | Cumplido | |
| 5.5 dejar, copiar, mover, verificar antes de borrar | `originals.rs` | U; E `originales`; `originals_bookmarks_real.rs` | Cumplido | |
| 5.5 cancelar deja los originales intactos | `merge.rs` | E `cancelar-pausar` (150-152) | Cumplido | |
| 5.6 contraseñas | ver §6 | | Cumplido | |
| 5.7 CSV con BOM, una fila por documento | `report.rs`, `report.ts` | U; E `marcadores-reporte`, `reportes-b2` | Cumplido | |
| 5.7 marcadores y metadatos | `engine/qpdf.rs` | `lote_b2_real.rs`; E `orden-manual` | Cumplido | |
| 5.7 hoja índice opcional | `merge.rs` | E `reportes-b2` (94) | Cumplido | |
| 5.8 optimizar relleno | no | n/a | No cumplido | diferido por spec (v1.1) |
| 5.9 modo dividir | no | n/a | No cumplido | diferido por spec (v1.1) |
| 5.10 estados ok, contraseña, incorrecta, dañado, 0 páginas | `engine`, `PendingStatus` | U; E `pendientes`, `contrasenas` | Cumplido | |
| 5.10 solo lectura (permisos) | `DocFlags` | E `solo-lectura` (154-156), PDF real con `--modify=none` | Cumplido | |
| 5.11 duplicados por huella, aviso | `find_duplicates` | U; E `lista` (51, 53) | Parcial | Solo avisa; faltan acciones en bloque «excluir» y «conservar el primero» |
| 5.12 páginas en blanco | no | n/a | No cumplido | diferido por spec (v1.1) |
| 5.13 normalización de tamaño | no | n/a | No cumplido | diferido por spec (v2) |
| 5.14 cifrado de la salida | no | n/a | No cumplido | diferido por spec (v1.1) |
| 5.15 miniaturas, vista Lista/Miniaturas, detalle | `thumbs.rs`, `LotGrid`, `PreviewDialog` | U; E `miniaturas`, `miniaturas-detalle` (101-109) | Cumplido | Acciones de tarjeta fuera de la miniatura (E `destino-acciones`, 189) |
| 5.16 perfiles | `profiles.ts` | U; E `perfiles` | Cumplido | |
| 5.17 historial, límite 200 | `history.ts` | U; E `historial*` (131-141) | Cumplido | |
| 5.18 encadenar con el descompresor, argumentos de línea de comandos | no | n/a | No cumplido | diferido por spec (v1.1) |
| 5.19 carpeta vigilada | no | n/a | No cumplido | diferido por spec (v2) |
| 5.20 plan visible sin ejecutar | plan en vivo | E `layout` | Cumplido | |
| 5.20 exportar el plan como CSV | `planCsv.ts`, botón «Exportar plan» en `BatchView` (diálogo de guardar existente + `export_text`) | U `planCsv.spec`, `BatchView.spec` (3); E `plan-destello` (páginas y pesos reales contra qpdf, pendientes, cancelar, error) | Cumplido | lote F |
| 5.20 pausar, reanudar, cancelar | `RunPanel`, `merge.rs` | U; E `cancelar-pausar` (150-152) | Parcial | La pausa actúa entre lotes, no entre documentos |
| 5.20 reintentar solo fallidos | «Reintentar pendientes» | U BatchView | Parcial | Reintenta pendientes; el reintento de lotes fallidos no se verificó |
| 5.20 atajos de teclado | `shortcuts`, `rowKeys.ts`, `paste.ts` | U; E `ventana-teclado` (180-187) | Cumplido | |
| 5.20 paleta de comandos | `CommandPalette.tsx`, `paletteCommands.ts` | U (4+3+1); E `ventana-teclado` (192) | Cumplido | lote E |
| 5.20 interfaz en español, preparada para i18n | `labels.ts` | U | Parcial | Español sí; no hay capa de i18n |
| 5.20 modo claro/oscuro/sistema | `theme.ts`, `ThemeToggle.tsx` | U; E `tema-movimiento` (170-179) | Cumplido | lote E; contraste AA medido en cada vista |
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
| 7.3 menú contextual por fila | no, solo botones | n/a | Parcial | Sin clic derecho |
| 7.4 cuadrícula por lote | `LotGrid.tsx` | U; E `miniaturas` | Cumplido | |
| 7.4 virtualización con muchos documentos | filas de la vista Lista virtualizadas (`virtualRows.ts`, `DocRow.tsx`); miniaturas diferidas | U `LotListVirtual.spec`, `DocRow.spec`, `virtualJump.spec`; E `virtualizacion` (500 documentos), (102, 135) | Parcial | lote F: la lista se virtualiza; la vista Miniaturas (rejilla) NO se virtualiza, solo difiere las miniaturas |
| 7.5 panel de reglas | `RulesPanel` | U | Parcial | Faltan las opciones avanzadas de v1.1 y v2 |
| 7.6 ejecución: fases, documento, Pausar, Cancelar | `RunPanel` | U; E `cancelar-pausar` | Parcial | Más simple que la animación aprobada |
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
| 11.2 animación de proceso aprobada | `RunPanel` | n/a | Parcial | No comparada contra la referencia 02 |
| 11.3 contadores rodantes | contador | U | Cumplido | |
| 11.4 reducir movimiento | CSS | E `tema-movimiento` (`document.getAnimations()`) | Cumplido | |
| 11.5 la animación refleja el trabajo real | `RunPanel` | U | Cumplido | |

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
| 12.8 plan de 1000 documentos, 100 archivos en menos de 5 s | `plan.rs`, `e2e_real.rs` | los G4 son `ignored` | Parcial | G4 de 100 y 500 documentos no ejecutados en este lote |
| 12.8 60 fps con 500 filas virtualizadas | `LotList` virtualizada, filas `memo` | E `rendimiento-lista` (build de producción: `target/release`, interfaz empaquetada, 500 facturas reales, desplazamiento sostenido 3 s): 1500, 3000 (3 pasadas) y 6000 px/s: 179 fotogramas, media 16,67 ms (60,0 fps), p95 16,8 a 17,2 ms, máx 17,4 ms; umbral del e2e: media ≥ 58 fps y p95 ≤ 20 ms | Cumplido | Medido en producción, sin optimizaciones adicionales ni umbral rebajado; en desarrollo (React en modo dev) daba ≈ 54 fps y ya no se asevera allí. Es el techo del monitor (60 Hz): todo fotograma llegó a tiempo |
| 12.8 memoria pico menor de 1 GB con PDFs de 100 MB | n/a | n/a | NV | Requiere corpus grande y medición manual |

## §13. Errores y casos límite

| Caso | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| PDF dañado o truncado | `engine` | E `pendientes`, `errores` | Cumplido | Sin intento de reparación |
| 0 páginas | `engine` | U | Cumplido | |
| Cifrado sin clave o errónea | §6 | E | Cumplido | |
| Sin espacio en disco | `qpdf.rs merge_failure` | U | Parcial | Se clasifica el error de escritura; no hay estimación previa |
| Ruta larga o caracteres inválidos | `naming.rs` | U | Parcial | Se sanean; no se acorta con hash |
| Archivo bloqueado o en uso | `originals.rs` | E `originales` (88) | Parcial | Aviso en originales; el reintento x3 al leer no se verificó |
| Origen cambia o desaparece | `merge.rs seal_one`, `lib.rs check_request` | U (4 nuevos); `e2e_real`; E `errores` | Cumplido | lote E: se excluye con aviso y el resto del lote se une |
| Conflicto de nombre | §5.4 | `e2e_real` | Cumplido | |
| Documento enorme | `merge.rs` | `e2e_real` (miles de páginas) | Parcial | Se une; no hay aviso de tiempo |
| Cierre de la app durante la ejecución | `closeGuard.ts`, `ConfirmDialog` en `App` | U `closeGuard.spec`; E `cierre-union` (cerrar con el comando real de la ventana, «Seguir uniendo», «Cancelar y cerrar»: se conservan los lotes sellados, sin `.part`, originales intactos, la app termina) | Cumplido | lote F; la X de la barra de título real: NV (guía manual 7.5) |
| Rutas de red o unidades desconectadas | `check_request` | E `errores` | Cumplido | |
| OneDrive «solo en la nube» | `cloud.rs`, estado `cloudOnly`, `analyze.rs`, `merge.rs`, aviso en `BatchView` | U Rust (5, con los tres atributos); U Rust `cloud_placeholders` (marcadores de posición REALES de la API de archivos en la nube de Windows: detección sin leer, hidratación real al leer); U `BatchView.spec`, `DocActions.spec`; E `nube` (atributo `attrib +O`); E `nube-onedrive` (opt-in E2E_ONEDRIVE=1, OneDrive real con PDFs sintéticos; sin demostrar aquí); E `nube-real` (marcadores reales de un proveedor de pruebas: aviso, pendiente, no se descargan al analizar ni al unir, y tras descargarlos de verdad se unen) | Parcial | OneDrive REAL no se pudo demostrar: se reintentó con sesión iniciada (`UserEmail` presente, `LastSignInResult` 0). Con PDFs sintéticos en `OneDrive\vali-pdf-batcher-prueba-nube` (borrada al terminar, verificado), pasados más de 10 minutos OneDrive no los había marcado ni sincronizado (atributos 0x20, sin reparse point) y `attrib +U -P` solo puso UNPINNED (0x100020) sin liberar espacio ni RECALL_ON_*; el e2e `nube-onedrive` (E2E_ONEDRIVE=1) falló tras 180 s con esos atributos. La sesión de Windows estaba bloqueada y el asistente de primer uso de OneDrive probablemente pendiente; hay que repetirlo con OneDrive ya sincronizando (guía manual 7.6) La app NO descarga por su cuenta: deja el archivo pendiente |
| Plan vacío | `canStart` | U; E | Cumplido | |

## §14. Seguridad y privacidad

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| Todo local, sin telemetría | repo | revisión | Cumplido | CSP `connect-src ipc: http://ipc.localhost` |
| Secretos en memoria | §6.5 | U | Cumplido | |
| Validación de rutas, rechazo de UNC | `check_request` | E `errores` | Parcial | Destino relativo y de red rechazados; enlaces simbólicos no tratados |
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
| 16.1 rendimiento 100 y 500 documentos | `e2e_real.rs` | `ignored` | Parcial | No ejecutado en este lote |
| 16.2 instalador NSIS por usuario | `tauri.conf.json` | n/a | NV | Guía manual 7.4 |
| 16.2 firma de código | n/a | n/a | NV | Sin certificado |
| 16.3 M0 a M2 | | | Cumplido | |
| 16.3 M3 (re-corte, verificación completa), M4, M5 | | | No cumplido | diferido por spec |

## §17. Decisiones abiertas y riesgos

| Requisito | Dónde | Prueba | Estado | Evidencia |
|---|---|---|---|---|
| Motor pdfium + qpdf | `engine/` | `engine_*.rs` | Cumplido | |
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

Re-corte por peso real (diferido por spec, M3), menú contextual por fila, virtualización de la vista Miniaturas (rejilla), acciones en bloque sobre duplicados y la capa de i18n. Arrastrar filas choca con `dragDropEnabled`; se cubre con Subir/Bajar y teclado.

## No verificable aquí

Bitdefender, diálogos nativos reales, Explorador real, instalador NSIS firmado, lector de pantalla, memoria con PDFs de 100 MB, la notificación real de Windows, la X de la barra de título, la descarga real desde OneDrive y los 60 fps con la app instalada: pasos en `docs/verificacion-manual-m1.md`, secciones 7.1 a 7.7.
