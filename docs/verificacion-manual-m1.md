# Verificación manual de M1

Estado: **pendiente del usuario**. La parte automatizada (`pnpm e2e:engine`, con `FakeMerger`) ya pasa. Esta lista exige los motores reales (pdfium.dll y qpdf), que aún no se han descargado.

## Hallazgos de configuración (ya comprobados)

- **Permiso del diálogo**: PRESENTE. `src-tauri/capabilities/default.json` incluye `dialog:default` para la ventana `main`.
- **Arrastrar y soltar**: `src-tauri/tauri.conf.json` tiene `"dragDropEnabled": true` en la ventana. Falta confirmarlo en ejecución (ver punto 5).

## 1. Preparar los motores

- [ ] Descargar y colocar `pdfium.dll` y qpdf según `docs/spike-motor-pdf.md` (sección "Pendiente tras descargar los binarios").
- [ ] Añadir en `bundle` de `tauri.conf.json`: `"resources": ["resources/pdfium.dll"]` y `"externalBin": ["binaries/qpdf"]`, y comprobar que `cargo check` pasa.

## 2. Spike del motor (puertas G1 a G5)

- [ ] Ejecutar con un corpus real: `VALI_CORPUS="C:/ruta/corpus" cargo test --manifest-path src-tauri/Cargo.toml --test engine_real -- --ignored --nocapture`
- [ ] G1: pasa (anotar resultado en `docs/spike-motor-pdf.md`).
- [ ] G2: pasa (marcadores).
- [ ] G3: pasa.
- [ ] G4: pasa.
- [ ] G5: pasa.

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
