# Verificación manual de M1

Estado: **pendiente del usuario** (lo que exige ver y manejar la ventana).

Ya automatizado y en verde:

- `pnpm e2e:engine`: motor completo con `FakeMerger`.
- `pnpm e2e:real`: los mismos escenarios con **PDFium y qpdf reales** (carpeta mixta con cifrado y dañados, contraseña, exceso, 3000 páginas, cancelar, archivo que desaparece, conflictos, subcarpetas, 100 y 500 archivos) más el spike G1–G4 con PDFs sintéticos. Cada lote se relee con PDFium y los originales se comprueban intactos.
- `pnpm corpus`: escribe `src-tauri/target/corpus-sintetico/` (24 PDFs: 18 informes, uno con enlaces y formulario, un anexo de 64 páginas que excede el límite, un cifrado con clave `vali123`, uno dañado, uno sin páginas, subcarpeta con tildes) para arrastrarlo a la app en los puntos de abajo.

Lo que **no** cubre la automatización y queda para esta lista: la ventana (arrastrar y soltar, diálogos, gráfica, progreso, tema), el instalador y la prueba con PDFs reales de la vida real.

## Hallazgos de configuración (ya comprobados)

- **Permiso del diálogo**: PRESENTE. `src-tauri/capabilities/default.json` incluye `dialog:default` para la ventana `main`.
- **Arrastrar y soltar**: `src-tauri/tauri.conf.json` tiene `"dragDropEnabled": true` en la ventana. Falta confirmarlo en ejecución (ver punto 5).

## 1. Preparar los motores

- [x] Binarios descargados y colocados (`docs/spike-motor-pdf.md`, tabla «Binarios»).
- [x] `bundle.resources` y `bundle.externalBin` en `tauri.conf.json`; `cargo check` pasa.
- [x] `pnpm tauri build --bundles nsis` genera el instalador; en el script NSIS `qpdf.exe` y `qpdf30.dll` van a la misma carpeta y `resources\pdfium.dll` a su sitio.
- [ ] Instalar `src-tauri/target/release/bundle/nsis/Vali-PDF-Batcher_0.1.0_x64-setup.exe`, abrir la app instalada y unir un lote: confirma en la práctica que los motores cargan desde la carpeta instalada.

## 2. Spike del motor (puertas G1 a G5)

- [x] G1, G2, G3 y G4: resultados en `docs/spike-motor-pdf.md` (corpus sintético).
- [ ] Repetir G1 y G4 con un corpus real: `VALI_CORPUS="C:/ruta/corpus" cargo test --manifest-path src-tauri/Cargo.toml --test engine_real -- --ignored --nocapture` (incluye formularios y escaneos reales; anotar tiempos y memoria).
- [ ] G5: escanear `pdfium.dll` y `qpdf.exe` con el antivirus de la máquina (aquí Defender está desactivado y Bitdefender no se pudo invocar) y anotarlo.

## 3. Humo con `pnpm tauri dev`

- [ ] Arrastrar una carpeta con unos 20 PDFs reales: aparece la lista agrupada con chips de corte, la gráfica y el panel de reglas.
- [ ] Cambiar el límite de 50 a 30: el plan se recalcula en menos de 1 s y ningún documento aparece partido.
- [ ] Un PDF mayor que el límite (excede) va solo en su lote, marcado como "excede", y se une igualmente; sus vecinos no se mezclan con él.
- [ ] Un PDF cifrado aparece en pendientes con candado y no entra a los lotes.
- [ ] Elegir "Guardar en..." y pulsar "Unir N lotes": hay progreso con contador y los PDFs resultantes abren en un visor con el número de páginas esperado.
- [ ] Aparece el banner de resultado al terminar.
- [ ] Cancelar a mitad: los lotes ya sellados permanecen y no quedan archivos `.part`.
- [ ] Tras una ejecución (completa y cancelada), los PDFs originales siguen intactos: mismos archivos, tamaño y fecha.
- [ ] El CSV del reporte exportado lista por lote archivo, páginas y estado.
- [ ] Alternar tema claro/oscuro del sistema y activar "Reducir movimiento" de Windows: el contador cambia sin animar.

## 4. Diálogo

- [ ] El selector de carpeta/archivos (`@tauri-apps/plugin-dialog`) abre sin error de permisos en la app en ejecución.

## 5. Arrastrar y soltar

- [ ] Soltar archivos y carpetas desde el Explorador funciona (ajuste `dragDropEnabled` ya en `true`; si no responde, revisar el ajuste).

## 6. Decisión D2

- [ ] Confirmar que los errores se muestran en tinta neutra, no en rojo.
