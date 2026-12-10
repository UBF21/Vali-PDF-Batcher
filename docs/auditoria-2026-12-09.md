# Auditoría 2026-12-09 (M0/M1)

Tres revisiones independientes de solo lectura (backend contra el spec, frontend contra el spec, seguridad) sobre la rama `feat/nucleo-m0-m1`. Cada hallazgo se contrastó con el código antes de actuar; los que se arreglaron lo hicieron con una prueba que **falló primero** (salvo donde se indica).

## Arreglado

| Hallazgo | Qué pasaba | Prueba |
|---|---|---|
| Verificación de páginas tautológica (backend #1) | `QpdfMerger` devolvía la suma de páginas declaradas: un PDF de 2 páginas se selló como `Lote_001_p7.pdf` con `pages: 7` en el reporte. | `engine_spike::merge_reports_the_pages_really_written…`, `a_lot_with_wrong_declared_pages_fails…` |
| `Skip`/`Overwrite` entre lotes de la misma corrida (backend #2, #3) | Con una plantilla sin `{n}` (o nombres truncados que colisionan) el lote 2 se omitía (`Skip`) o pisaba al lote 1 (`Overwrite`). | `merge::skip_only_skips_files_that_existed_before_the_run`, `overwrite_never_replaces_a_lot_sealed_by_the_same_run` |
| Carpeta vacía tras un lote fallido en subcarpetas (#13) | `create_dir_all` antes de resolver el conflicto. | `merge::a_failed_or_skipped_lot_leaves_no_empty_subfolder` |
| Desbordes con límites enormes (#14) | `max_pages = u32::MAX` desbordaba en `plan.rs:56` (pánico en debug, envuelve en release). | `plan::absurd_limits_are_rejected_instead_of_overflowing` |
| Duplicados por mayúsculas o `/` (#7) | El mismo PDF con otra capitalización o separador se unía dos veces. | `scan::the_same_file_with_another_case_or_separator…` |
| Inyección de fórmulas en el CSV (seguridad M1) | Una celda que empieza por `= + - @` se evalúa en Excel aunque vaya entre comillas. | `format.spec.ts` (6 casos + 2 de no regresión) |
| `pdfium.dll` ajena (seguridad M3) | Si faltaba la empaquetada, se cargaba una `pdfium.dll` del sistema o del PATH. | `pdfium::new_fails_cleanly…` (rojo comprobado dejando una DLL junto al ejecutable de pruebas) |
| Destino UNC, lotes vacíos, orígenes relativos o inexistentes (seguridad M4, B1; backend #11) | `start_merge` solo exigía destino absoluto. | `lib::check_request_*` (4 pruebas) |
| `@args` huérfanos con contraseñas (seguridad M2) | Si el proceso moría, el archivo quedaba en `%TEMP%`. | `qpdf::remove_orphans_deletes_only_old_args_files_of_ours` (se llama al arrancar) |
| `explorer` sin ruta (seguridad B2) | Se buscaba primero en la carpeta de la app. | sin prueba (lanza un proceso); revisado en el código |
| Límites mal escritos se aplicaban como 1 (frontend M1) | `parseLimit("abc")` y `"2,5"` daban 1; había una prueba que lo daba por bueno. | `settings.spec.ts` (4 casos) |
| Nombre del reporte en UTC (frontend B1) | Por la noche en Lima salía la fecha del día siguiente; faltaba la hora (spec §8.1). | `report.spec.ts::reportFileName` |

## Descartado tras contrastar

- «qpdf recorta los espacios finales de la contraseña en el archivo `@`» (seguridad B4): **falso**, probado con qpdf 12.4.3 (una contraseña `" sp "` abre; recortada falla). Ya hay una prueba con espacios iniciales y finales.
- «Pdfium sin timeout» (B5) y el `unsafe` de pdfium-render: riesgo inherente aceptado; no hay `unsafe` propio.

## Pendiente (no arreglado)

Con decisión tuya necesaria:

- **Holgura de peso y «excede»** (backend #15): `plan.rs` marca «excede» con el límite *con holgura* (un documento de 9,6 MB con W = 10 MB y 5 % sale «excede»); el spec §4.1 dice `peso > W`. Es una interpretación, no la cambié.
- **Contraste de `--faint`** (frontend M3): ≈ 3,2:1 en claro y ≈ 3,8:1 en oscuro como texto de 14 px; WCAG AA pide 4,5:1. Es un token de diseño, hay que elegir el color.

Sin hacer (trabajo mayor, sin urgencia en M1):

- **Tiempo límite de qpdf y cancelación a mitad de lote** (#4): hoy `cancel` solo se mira entre lotes y un PDF que cuelgue a qpdf deja la unión «en curso».
- **Un pánico pierde los lotes ya sellados** (#5) y la **carrera entre `merge-finished` y un nuevo `start`** sin id de corrida (#6).
- **Revalidar tamaño y fecha de los originales antes de unir** (spec §13); ahora al menos se comprueba que existan y que las páginas escritas coincidan.
- **Errores de E/S se muestran como «dañado»** (#8), **rutas > 260 caracteres / hash en nombres largos** (#10), **zeroize de contraseñas** (#9, §6.5), **`unlock_pdf` y estados `duplicado`/`solo lectura`**, **ordenar por fecha de creación**, **`{carpeta}`**, evento `analyze-progress` (#12).
- Frontend: salida del estado de error del análisis (A1; se recupera soltando otro archivo), cancelar que falla deja el botón en «Cancelando…» (A2), errores de `invoke` mostrados crudos (M2), re-análisis completo al quitar un archivo (M4), botón «Quitar» de 24 px y sin teclado (M5), «Dañado» en ámbar y línea del límite en la gráfica (B3, B5). No hay Testing Library, así que `useBatch`, `BatchView` y `RunPanel` siguen sin pruebas de componente.
- TOCTOU y enlaces simbólicos en el destino (seguridad B3, requiere escritura previa en la carpeta elegida), dependencia `shadcn` en `dependencies` (B7).

## Lo que esta auditoría no cubre

No se abrió la aplicación en una ventana. G5 (antivirus) y la prueba con PDFs reales siguen pendientes (ver `docs/spike-motor-pdf.md` y `docs/verificacion-manual-m1.md`).

## Actualización posterior (cierre de pendientes)

Resueltos, cada uno con prueba (la mayoría vista en rojo antes):

- «Excede» configurable (`exceedsIgnoresSlack`) y holgura editable; `--faint` con contraste ≥ 4,5:1.
- Plazo de qpdf (30 min, configurable) y cancelación a mitad de lote: mata el proceso, sin `.part` ni carpeta vacía.
- Un pánico del motor conserva los lotes ya sellados y retira el `.part` en curso.
- Revalidación de tamaño y fecha de los originales antes de unir (spec §13).
- Rutas de más de 260 caracteres: qpdf no abre ni `\?\`; se preparan enlaces/copias cortas en una carpeta temporal.
- Nombres cortados a 120 caracteres llevan un hash para no colisionar.
- Contraseñas: tipo `Secret` con `zeroize`, y búfer del archivo de argumentos borrado.
- Frontend: pruebas de `useBatch`, `BatchView`, `RunPanel`, `ResultBanner`, `LotList`; salida del error de análisis (Reintentar / Quitar todo); cancelar fallido se recupera; errores de IPC en español; solo se analizan rutas nuevas; «Quitar» de 40 px con Supr; «Dañado» en tinta neutra.

Siguen pendientes: `DocStatus::Unreadable` (#8), emitir `merge-finished` tras liberar `running` (#6), `recv_timeout` en pdfium, «Cancelando…» si `merge-finished` nunca llega, línea de límite en PlanChart, y lo de Plan 3/M2 (`unlock_pdf`, `pause_merge`, duplicado/solo lectura, orden por creación, `{carpeta}`).
No verificable aquí: antivirus (G5), PDFs reales (`VALI_CORPUS`), instalación real del NSIS, comportamiento visual (arrastrar, diálogos, tema).

### Segunda tanda de cierres

- «No se pudo abrir» (`unreadable`) distinto de «Dañado»: un archivo en uso, sin permiso o inexistente ya no se acusa de dañado.
- PDFium: la respuesta del hilo tiene plazo de 60 s.
- «Cancelando…» se rinde a los 20 s y vuelve a ofrecer Cancelar con aviso.
- La gráfica del plan dibuja la línea del límite.
- Orden por fecha de creación (`created`).
- El aviso de vite («script tag while rendering») venía de `next-themes`; se sustituyó por un hook propio (`useSystemTheme`) y se quitó la dependencia.
- Orden de `merge-finished` (#6): hoy se libera `running` y luego se emite, que es el orden seguro para volver a unir; no se cambia.
- Comprobado por mutación: romper la caché de análisis, el aviso de fallo o el valor de retorno de cancelar hace fallar `BatchView.spec`; quitar el motivo del lote fallido o los lotes previos hace fallar `ResultBanner.spec`.

Sin hacer (son hitos posteriores del spec, no del M1): duplicados por contenido (§5.11, v1.1/M3), estado «solo lectura», `{carpeta}`, `pause_merge`, evento `analyze-progress`. `unlock_pdf` ya lo cubre `analyze_pdfs` con contraseñas.

### Tercera tanda (antes «sin hacer»)

Implementadas con pruebas: `{carpeta}`, `pause_merge` (entre lotes; cancelar la interrumpe), evento `analyze-progress`, duplicados por contenido (`find_duplicates`, SHA-256 solo entre archivos del mismo tamaño; ajuste «Verificar duplicados», por defecto apagado; aviso y «Quitar duplicados», nunca se descarta solo), y «solo lectura» (`readOnly`, `qpdf --show-encryption`, prueba con PDF real; se une igualmente).
Límites: la detección de solo lectura solo mira PDFs con `/Encrypt` en el último MiB; sin vista previa en vivo del nombre, `{carpeta}` está en la ayuda de la plantilla; la UI de pausa/duplicados/progreso no se ha visto en la ventana real, solo con pruebas de componente.

### Cuarta tanda (verificación y límites)

- Solo lectura: ahora se mira también el primer MiB (PDFs linealizados), no solo el último.
- «Quitar duplicados» ya no vuelve a leer archivos: si la lista es un subconjunto de otra ya verificada, los grupos se derivan de la caché.
- Corpus real: `engine_real` con 11 facturas PDF reales del equipo (`VALI_CORPUS`): lee, une y PDFium relee las páginas esperadas.
- Instalador: se reconstruyó con el código actual, se instaló en silencio (por usuario, carpeta temporal), se comprobó el contenido (`Vali-PDF-Batcher.exe`, `qpdf.exe`, `resources\pdfium.dll`, DLL de VC++, licencias), la app instalada arrancó 8 s con ventana y sin errores en stderr, y se desinstaló sin dejar carpeta, registro ni accesos directos.
- Sigue sin verificar: G5 (antivirus), el aspecto de la ventana (la sesión estaba bloqueada al capturar) y PDFs reales con cifrado o dañados.
