# Spike del motor PDF (Task 8)

## Estado

- **Código implementado**: `engine::qpdf` (`build_args`, `redact`, `QpdfMerger::merge`), `engine::pdfium` (`PdfiumReader` en un hilo dedicado, enlaza `pdfium.dll` dentro de ese hilo) y la prueba `src-tauri/tests/engine_real.rs` (`#[ignore]`, lee `VALI_CORPUS`). Compila sin `pdfium.dll` presente; la DLL solo hace falta en ejecución.
- **Binarios descargados y colocados (2026-12-08, con autorización del usuario)**: pdfium 160.0.8193.0 y qpdf 12.4.3 (ver tabla «Binarios»). `tauri.conf.json` ya tiene `resources` y `externalBin`; `cargo check` pasa y la prueba `src-tauri/tests/engine_binaries.rs` confirma que PDFium carga y cuenta páginas y que `QpdfMerger` une dos PDFs mínimos (1 + 2 = 3 páginas) con las rutas que usa la app.
- **Spike real (G1–G5): PENDIENTE.** Falta un corpus de PDFs reales (`VALI_CORPUS`) para ejecutar `engine_real` y evaluar G1–G5. Los binarios ya están disponibles, pero la prueba real todavía no se ha ejecutado.
- **Pregunta abierta**: pasar contraseñas por línea de comandos de qpdf frente a `--password-file` (ver más abajo).

| Criterio | Resultado | Evidencia |
|---|---|---|
| G1 enlaces internos y formularios sobreviven a la unión | PENDIENTE | |
| G2 viabilidad de un marcador por documento | PENDIENTE | |
| G3 `NeedsPassword` / `WrongPassword` distinguibles con PDFium | PENDIENTE | |
| G4 tiempo y memoria pico con 100 archivos | PENDIENTE | |
| G5 el antivirus no marca `pdfium.dll` ni `qpdf.exe` | PENDIENTE | |

Si G1 o G2 fallan: detenerse y revisar el spec §12.3 (plan alternativo: unir con `lopdf`).

## Binarios

Descargados el 2026-12-08 solo desde las páginas oficiales de releases de GitHub (`gh release download`), cada uno en un directorio nuevo fuera del repo; se comprobaron las rutas del archivo (sin `..`, rutas absolutas ni `:`) antes de extraer con `tar`/`unzip`. No se ejecutó ningún instalador; el único ejecutable lanzado fue `qpdf.exe --version`.

| Componente | Versión | Origen | Archivo (tamaño) | SHA-256 del archivo | Verificación |
|---|---|---|---|---|---|
| PDFium (sin V8, sin XFA) | 160.0.8193.0 (`chromium/8193`, release del 2026-11-30) | https://github.com/bblanchon/pdfium-binaries/releases/tag/chromium%2F8193 | `pdfium-win-x64.tgz` (4 052 362 B) | `7af887b8d1644395b5b2f536c67e58c8901e6cd5d3ae78b6d1aa94e6cb92017f` | **No verificado contra un valor del editor**: el release no publica archivo de sumas. Coincide con el digest que calcula GitHub para el asset (`gh release view --json assets`), que es un control de transporte, no del editor. `args.gn` dentro del tgz confirma `pdf_enable_v8 = false`, `pdf_enable_xfa = false`, `is_debug = false`, `target_cpu = "x64"` (spec §14: sin motores de contenido activo). |
| `pdfium.dll` extraído | 160.0.8193.0 | `bin/pdfium.dll` del tgz | 7 867 392 B | `c77f05e64e9f096bf2f1259cb0223510463c895232e4aa4eca210a4f5c972341` | calculado localmente |
| qpdf (msvc64) | 12.4.3 (tag `v12.4.3`, release del 2026-12-05) | https://github.com/qpdf/qpdf/releases/tag/v12.4.3 | `qpdf-12.4.3-msvc64.zip` (28 114 690 B) | `ca71e0cf021ba87613d791ac4c5ce735c10b6e21aee3ed1dae40a87f48cb7e30` | **Verificado**: coincide con la línea de `qpdf-12.4.3.sha256` publicada en el release y con el digest de GitHub. No se comprobó la firma sigstore (`qpdf-12.4.3.sha256.sigstore`). |
| `qpdf.exe` extraído | 12.4.3 | `bin/qpdf.exe` del zip | 19 456 B | `7426cec9dcbbe47d828205c0ef8d2c67596e8dd52cf6295125cf627f94c98766` | calculado localmente |

`qpdf.exe --version` (el exe ya renombrado como sidecar da la misma versión):

```
qpdf version 12.4.3
Run qpdf --copyright to see copyright and license information.
```

Colocación (todo excluido de git por `.gitignore`: `src-tauri/resources/*.dll` y `src-tauri/binaries/`):

- `src-tauri/resources/pdfium.dll`
- `src-tauri/binaries/qpdf-x86_64-pc-windows-msvc.exe` (sidecar; `qpdf.exe` renombrado)
- `src-tauri/binaries/*.dll`: `qpdf30.dll` (la biblioteca de qpdf, 7,4 MB) y el runtime de VC++ que el zip trae junto a `qpdf.exe` (`concrt140`, `msvcp140`, `msvcp140_1`, `msvcp140_2`, `msvcp140_atomic_wait`, `msvcp140_codecvt_ids`, `vcruntime140`, `vcruntime140_1`). El zip msvc64 de qpdf **no** ofrece un build enlazado estáticamente (`qpdf.exe` pesa 19 KB y depende de `qpdf30.dll`), así que las DLL son imprescindibles.
- Licencias (esto sí va a git): `src-tauri/resources/licenses/` con `pdfium-binaries-LICENSE.txt` (MIT, del tgz), `pdfium/` (las licencias de terceros que incluye el tgz: PDFium Apache-2.0, FreeType, ICU, etc.), `qpdf-LICENSE.txt` (Apache-2.0) y `qpdf-NOTICE.md`, estas dos descargadas del tag `v12.4.3` del repositorio oficial porque el zip no las trae. Se empaquetan en la app como `$RESOURCE/licenses`. Las DLL del runtime de VC++ son redistribuibles según los términos de Microsoft para Visual C++ Redistributable.

## Configuración de empaquetado (decisión)

`tauri.conf.json`, dentro de `bundle`:

```json
"resources": {
  "resources/pdfium.dll": "resources/pdfium.dll",
  "resources/licenses": "licenses",
  "binaries/*.dll": ""
},
"externalBin": ["binaries/qpdf"],
```

Razonamiento, comprobado leyendo `tauri-build 2.8.0` / `tauri-utils 2.11.0` y el resultado real de `cargo check`:

- **(b) resuelta**: en Tauri 2 la forma de lista conserva la ruta relativa (`resource_relpath`), es decir `resources/pdfium.dll` aterrizaría en `$RESOURCE/resources/pdfium.dll`. Eso ya coincide con `build_engines` (`resource_dir().join("resources")`), así que **no se cambia código**. Se usa la forma de mapa (origen -> destino explícito) porque también se necesita colocar archivos en la raíz; la lista y el mapa no se pueden mezclar.
- **(a) resuelta sin tocar código**: `externalBin` deja solo `qpdf.exe` junto al ejecutable de la app. En Windows `resource_dir()` es la carpeta del ejecutable, y la entrada de mapa `"binaries/*.dll": ""` copia las DLL de qpdf a la raíz de `$RESOURCE`, es decir, junto a `qpdf.exe`, donde Windows las busca primero. No hizo falta fijar `PATH` ni `current_dir` en `QpdfMerger` (alternativa descartada por más invasiva). Comprobado: tras `cargo check`, `src-tauri/target/debug/` contiene `qpdf.exe`, las 9 DLL, `resources/pdfium.dll` y `licenses/`, y la prueba `engine_binaries` une dos PDFs con ese `qpdf.exe`.
- **Sin verificar**: la disposición dentro del instalador NSIS (no se ejecutó `tauri build`; la regla de destino `""` es la misma que usa el copiado de desarrollo, pero el empaquetador NSIS es otro código). Tras el primer `tauri build`, comprobar que en la carpeta instalada `qpdf.exe` y `qpdf30.dll` están en el mismo directorio.
- Nota: las DLL de VC++ quedan también junto al ejecutable de la app (que usa el mismo runtime); es inocuo pero conviene saberlo.
- Hallazgo de las pruebas: `pdfium-render` solo permite enlazar PDFium **una vez por proceso** (un segundo `PdfiumReader::new` falla con `PdfiumLibraryBindingsAlreadyInitialized`). La app crea un único lector, así que no afecta, pero las pruebas deben compartirlo.

## Estado de la «Pendiente tras descargar los binarios»

HECHO: `tauri.conf.json` con `resources` y `externalBin`, `cargo check` y `cargo test` en verde (la prueba `engine_real` sigue `#[ignore]`), `pnpm tsc --noEmit` y `pnpm build` en verde. Falta, con un corpus real:

```
VALI_CORPUS="C:/ruta/corpus" cargo test --manifest-path src-tauri/Cargo.toml --test engine_real -- --ignored --nocapture
```

Notas de revisión:

- (a) **verificada** en la disposición de desarrollo (`target/debug`); pendiente en el instalador NSIS. Ver «Configuración de empaquetado».
- (b) **verificada** (leyendo el código de Tauri y comprobando la disposición generada): la lista conserva `resources/`; con el mapa actual `pdfium.dll` queda en `$RESOURCE/resources/pdfium.dll`, que es lo que busca la app.
- (c) **por verificar**: `build_args` pone todas las rutas en una sola línea de comandos (límite de Windows ~32 767 caracteres). Un lote tiene como máximo P documentos, así que el riesgo es bajo con P=50, pero el spike debe probar `@argsfile` para listas largas y para mantener las contraseñas fuera de la línea de comandos.

Nota: PDFium da `PasswordError` tanto para "necesita contraseña" como para "incorrecta". `analyze` (Task 9) debe abrir primero sin contraseña: `PasswordError` => `NeedsPassword`; con contraseña dada y `PasswordError` => `WrongPassword` (se valida en G3).

## Contraseñas: línea de comandos frente a `--password-file`

Estado actual: la contraseña viaja como `--password=...` dentro de `--pages`, visible para otros procesos del mismo usuario mientras qpdf corre. El mensaje de error nunca la contiene: `qpdf::redact` sustituye cada contraseña (el argumento completo y la contraseña suelta) por `***`, con prueba unitaria.

Hallazgo (documentación de qpdf, https://qpdf.readthedocs.io/en/stable/cli.html, leída parcialmente): existe `--password-file=archivo`, opción **global** ("lee la primera línea del archivo y la usa como contraseña para acceder a los archivos cifrados"). Dentro de `--pages` la documentación solo lista `--password` como opción por archivo; **no verificado** si `--password-file` se acepta ahí. Además, al ser global, solo permite una contraseña para todos los archivos, lo que no encaja con contraseñas distintas por documento. Alternativas a probar en el spike: (a) un archivo temporal con ACL restringida por documento cifrado, desbloqueándolo antes con una invocación `qpdf --decrypt --password-file=...` a un temporal; (b) `@archivo` de argumentos de qpdf (opciones leídas de un archivo con ACL restringida, borrado al terminar), que evita exponer la contraseña en la línea de comandos. Ninguna se ha probado. Decisión: pendiente del spike.
