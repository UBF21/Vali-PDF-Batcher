# Spike del motor PDF (Task 8)

## Estado

- **Código implementado**: `engine::qpdf` (`build_args`, `redact`, `QpdfMerger::merge`), `engine::pdfium` (`PdfiumReader` en un hilo dedicado, enlaza `pdfium.dll` dentro de ese hilo) y la prueba `src-tauri/tests/engine_real.rs` (`#[ignore]`, lee `VALI_CORPUS`). Compila sin `pdfium.dll` presente; la DLL solo hace falta en ejecución.
- **Spike real (G1–G5): PENDIENTE del usuario.** Requiere descargar `pdfium.dll` y `qpdf` (con confirmación del usuario) y un corpus de PDFs reales. No se ha descargado ni ejecutado nada.
- **Pregunta abierta**: pasar contraseñas por línea de comandos de qpdf frente a `--password-file` (ver más abajo).

| Criterio | Resultado | Evidencia |
|---|---|---|
| G1 enlaces internos y formularios sobreviven a la unión | PENDIENTE | |
| G2 viabilidad de un marcador por documento | PENDIENTE | |
| G3 `NeedsPassword` / `WrongPassword` distinguibles con PDFium | PENDIENTE | |
| G4 tiempo y memoria pico con 100 archivos | PENDIENTE | |
| G5 el antivirus no marca `pdfium.dll` ni `qpdf.exe` | PENDIENTE | |

Si G1 o G2 fallan: detenerse y revisar el spec §12.3 (plan alternativo: unir con `lopdf`).

## Procedencia de los binarios (a completar al descargar)

- `pdfium-win-x64.tgz`, último release de `bblanchon/pdfium-binaries` (~4 MB) -> `src-tauri/resources/pdfium.dll`.
- `.zip` msvc64 del último release de `qpdf/qpdf` (~28 MB) -> `src-tauri/binaries/` con `qpdf.exe` renombrado a `qpdf-x86_64-pc-windows-msvc.exe` (requisito de sidecar de Tauri) y sus DLL.
- Versión y hash de cada descarga: _pendiente_.
- `.gitignore` ya excluye `src-tauri/resources/*.dll` y `src-tauri/binaries/`.

## Pendiente tras descargar los binarios

`tauri.conf.json` NO incluye todavía los recursos. Se comprobó que con las entradas añadidas y sin los archivos, `cargo check` falla en el build script de Tauri (`resource path binaries\qpdf-x86_64-pc-windows-msvc.exe doesn't exist`). Una vez existan los archivos, añadir en `bundle`:

```json
"resources": ["resources/pdfium.dll"],
"externalBin": ["binaries/qpdf"],
```

Después ejecutar `cargo check` y la prueba real:

```
VALI_CORPUS="C:/ruta/corpus" cargo test --manifest-path src-tauri/Cargo.toml --test engine_real -- --ignored --nocapture
```

Notas de revisión (todas **por verificar**; son afirmaciones del revisor que no se pudieron probar sin los binarios):

- (a) **por verificar**: las DLL de runtime de qpdf que van junto a `qpdf.exe` también deben empaquetarse (no basta `externalBin`); si no, el sidecar instalado puede no arrancar.
- (b) **por verificar**: en Tauri 2, `"resources": ["resources/pdfium.dll"]` puede conservar la ruta relativa bajo `$RESOURCE`. Usar la forma de mapa `{"resources/pdfium.dll": "pdfium.dll"}` o pasar `resource_dir.join("resources")` a `PdfiumReader::new`; comprobarlo tras el primer `tauri build`.
- (c) **por verificar**: `build_args` pone todas las rutas en una sola línea de comandos (límite de Windows ~32 767 caracteres). Un lote tiene como máximo P documentos, así que el riesgo es bajo con P=50, pero el spike debe probar `@argsfile` para listas largas y para mantener las contraseñas fuera de la línea de comandos.

Nota: PDFium da `PasswordError` tanto para "necesita contraseña" como para "incorrecta". `analyze` (Task 9) debe abrir primero sin contraseña: `PasswordError` => `NeedsPassword`; con contraseña dada y `PasswordError` => `WrongPassword` (se valida en G3).

## Contraseñas: línea de comandos frente a `--password-file`

Estado actual: la contraseña viaja como `--password=...` dentro de `--pages`, visible para otros procesos del mismo usuario mientras qpdf corre. El mensaje de error nunca la contiene: `qpdf::redact` sustituye cada contraseña (el argumento completo y la contraseña suelta) por `***`, con prueba unitaria.

Hallazgo (documentación de qpdf, https://qpdf.readthedocs.io/en/stable/cli.html, leída parcialmente): existe `--password-file=archivo`, opción **global** ("lee la primera línea del archivo y la usa como contraseña para acceder a los archivos cifrados"). Dentro de `--pages` la documentación solo lista `--password` como opción por archivo; **no verificado** si `--password-file` se acepta ahí. Además, al ser global, solo permite una contraseña para todos los archivos, lo que no encaja con contraseñas distintas por documento. Alternativas a probar en el spike: (a) un archivo temporal con ACL restringida por documento cifrado, desbloqueándolo antes con una invocación `qpdf --decrypt --password-file=...` a un temporal; (b) `@archivo` de argumentos de qpdf (opciones leídas de un archivo con ACL restringida, borrado al terminar), que evita exponer la contraseña en la línea de comandos. Ninguna se ha probado. Decisión: pendiente del spike.
