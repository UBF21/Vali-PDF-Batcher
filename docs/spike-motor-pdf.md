# Spike del motor PDF (Task 8)

## Estado

- **Código implementado**: `engine::qpdf` (`build_args`, `redact`, `QpdfMerger::merge`), `engine::pdfium` (`PdfiumReader` en un hilo dedicado, enlaza `pdfium.dll` dentro de ese hilo) y la prueba `src-tauri/tests/engine_real.rs` (`#[ignore]`, lee `VALI_CORPUS`). Compila sin `pdfium.dll` presente; la DLL solo hace falta en ejecución.
- **Binarios descargados y colocados (2026-12-08, con autorización del usuario)**: pdfium 160.0.8193.0 y qpdf 12.4.3 (ver tabla «Binarios»). `tauri.conf.json` ya tiene `resources` y `externalBin`; `cargo check` pasa y la prueba `src-tauri/tests/engine_binaries.rs` confirma que PDFium carga y cuenta páginas y que `QpdfMerger` une dos PDFs mínimos (1 + 2 = 3 páginas) con las rutas que usa la app.
- **Spike (G1–G4) ejecutado el 2026-12-09 con un corpus SINTÉTICO** (PDFs generados por `src-tauri/tests/common/mod.rs`, cifrados con la propia qpdf), con PDFium y qpdf reales: `pnpm e2e:real`. G1–G4 pasan; **G5 no se pudo verificar** (ver tabla). Lo que sigue sin probarse es el comportamiento con PDFs de la vida real (formularios complejos, firmas, escaneos de 100+ MB, PDFs de generadores raros): `engine_real` (`VALI_CORPUS`) sigue disponible para eso y la lista de `docs/verificacion-manual-m1.md` lo cubre.
- **Decisión sobre contraseñas**: se adoptó `@archivo` de argumentos (ver «Contraseñas»).

| Criterio | Resultado | Evidencia |
|---|---|---|
| G1 enlaces internos y formularios sobreviven a la unión | **PASA** (corpus sintético) | `engine_spike`: los enlaces internos apuntan a la página correcta del resultado (remapeados); los campos AcroForm conservan nombre, valor y página (`/P`); dos campos con el mismo nombre en documentos distintos conservan ambos valores; fuentes y texto de página en orden; rotación y tamaño de página intactos. **No probado**: firmas digitales (cualquier unión las invalida), XFA, formularios con JavaScript. |
| G2 viabilidad de un marcador por documento | **VIABLE** | `engine_spike::g2_…`: qpdf **descarta** los marcadores de origen al unir (el resultado no tiene `/Outlines`); un segundo paso `qpdf --update-from-json` escribe un marcador por documento apuntando a su primera página, y PDFium relee el resultado con las mismas páginas. Implementación: Plan 3 (M2). **No probado**: conservar los marcadores de origen anidados bajo el del documento (spec §8.3). |
| G3 `NeedsPassword` / `WrongPassword` distinguibles con PDFium | **PASA** | `engine_spike::g3_…`: con RC4-40, RC4-128, AES-128 y AES-256, PDFium da `PasswordError` en los dos casos y `analyze` los distingue por haber dado clave (sin clave → `NeedsPassword`; clave mala → `WrongPassword`; clave de usuario y de propietario → `Ok` con las páginas). Cifrado solo con clave de propietario: abre sin clave. qpdf con clave mala sale con código 2 («invalid password») y el error no contiene la contraseña. |
| G4 tiempo y memoria pico con 100 archivos | **PASA** (archivos pequeños) | 100 archivos / 300 págs. / 7 lotes: análisis 113 ms, unión 0,64 s. 500 archivos / 1500 págs. / 8 lotes: análisis 477 ms, unión 1,51 s (`e2e_real::g4_…`, en el mismo proceso). Una sola invocación de qpdf con 500 archivos: 2,36 s, pico de memoria (conjunto de trabajo, muestreado cada 5 ms) 25,7 MB. **Limitación**: PDFs sintéticos de unos pocos KB; no representa escaneos pesados, donde el coste lo dominan la E/S y el tamaño. |
| G5 el antivirus no marca `pdfium.dll` ni `qpdf.exe` | **NO VERIFICADO** | En esta máquina Microsoft Defender está desactivado (`AMServiceEnabled=False`) y el antivirus activo es Bitdefender Endpoint Security, que no se pudo invocar desde aquí. Los dos binarios se han ejecutado y cargado muchas veces sin que Bitdefender los bloqueara o pusiera en cuarentena, pero eso es evidencia débil. Pendiente: escanear manualmente con el antivirus de la máquina de destino y/o consultar los SHA-256 de la tabla «Binarios» en un servicio de reputación. |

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
- **Instalador NSIS (2026-12-09)**: `pnpm tauri build --bundles nsis` genera `Vali-PDF-Batcher_0.1.0_x64-setup.exe` (7,73 MiB). En el `installer.nsi` generado, todo se instala bajo `$INSTDIR`: `qpdf.exe` (desde `qpdf-x86_64-pc-windows-msvc.exe`), `qpdf30.dll` y las DLL de VC++ en la raíz, `resources\pdfium.dll` y `licenses\...`; es decir, `qpdf.exe` y `qpdf30.dll` quedan en el mismo directorio y `resources\pdfium.dll` donde lo busca `build_engines`. **Verificado leyendo el script, no instalando**: no se ejecutó el instalador. Falta instalarlo y abrir la app instalada (casilla en `docs/verificacion-manual-m1.md`).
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
- (c) **resuelta**: la línea de comandos única tenía el límite de Windows (~32 767 caracteres) y exponía las contraseñas. Ahora `QpdfMerger` pasa `@archivo` (ver «Contraseñas»); `engine_spike::a_command_line_longer_than_the_windows_limit_still_merges` une 400 archivos con rutas de más de 200 caracteres (la prueba exige más de 40 000 caracteres de argumentos).
- Hallazgo: qpdf sale con código 3 («operation succeeded with warnings») al reparar un PDF con el xref dañado; `QpdfMerger` lo trata como éxito y PDFium relee el resultado (`a_repairable_damaged_pdf_still_merges_…`). Un PDF cortado o sin cabecera falla con código 2 y no deja `.part`.
- **Brecha cerrada (auditoría 2026-12-09)**: `QpdfMerger::merge` devolvía la suma de páginas *declaradas*, así que un recuento erróneo sellaba un PDF de 2 páginas como `Lote_001_p7.pdf`. Ahora, tras unir, ejecuta `qpdf --show-npages` sobre la salida y devuelve las páginas reales; `merge.rs` marca el lote como fallido si no coinciden con las esperadas (`engine_spike::a_lot_with_wrong_declared_pages_fails_…`). Sigue pendiente revalidar tamaño y fecha de los originales entre el análisis y la unión (spec §13).

Nota: PDFium da `PasswordError` tanto para "necesita contraseña" como para "incorrecta". `analyze` (Task 9) debe abrir primero sin contraseña: `PasswordError` => `NeedsPassword`; con contraseña dada y `PasswordError` => `WrongPassword` (se valida en G3).

## Contraseñas: línea de comandos frente a `--password-file`

Estado actual: la contraseña viaja como `--password=...` dentro de `--pages`, visible para otros procesos del mismo usuario mientras qpdf corre. El mensaje de error nunca la contiene: `qpdf::redact` sustituye cada contraseña (el argumento completo y la contraseña suelta) por `***`, con prueba unitaria.

Hallazgo (documentación de qpdf, https://qpdf.readthedocs.io/en/stable/cli.html, leída parcialmente): existe `--password-file=archivo`, opción **global** ("lee la primera línea del archivo y la usa como contraseña para acceder a los archivos cifrados"). Dentro de `--pages` la documentación solo lista `--password` como opción por archivo; **no verificado** si `--password-file` se acepta ahí. Además, al ser global, solo permite una contraseña para todos los archivos, lo que no encaja con contraseñas distintas por documento. Alternativas a probar en el spike: (a) un archivo temporal con ACL restringida por documento cifrado, desbloqueándolo antes con una invocación `qpdf --decrypt --password-file=...` a un temporal; (b) `@archivo` de argumentos de qpdf (opciones leídas de un archivo con ACL restringida, borrado al terminar), que evita exponer la contraseña en la línea de comandos. Ninguna se ha probado. Decisión: pendiente del spike.

### Decisión (2026-12-09): `@archivo` de argumentos

Se adoptó la alternativa (b). `engine::qpdf::ArgsFile` escribe un argumento por línea en la carpeta temporal del usuario (`vali-qpdf-<pid>-<nanos>-<n>.args`, creado con `create_new`, nunca se reutiliza un archivo existente) y qpdf recibe solo `@ruta`. El archivo se borra al soltar el `ArgsFile` (incluida la ruta de error). La contraseña ya no aparece en la línea de comandos del proceso (`passwords_are_not_visible_in_the_process_command_line`).

Comprobado con qpdf 12.4.3: el archivo conserva espacios iniciales y finales, comillas, `=`, `#`, unicode y CRLF; la contraseña con espacios no se recorta (una recortada falla con «invalid password»). **Límite**: un salto de línea (`\n` o `\r`) en una ruta o contraseña partiría el argumento, así que se rechaza con un error que no cita el contenido. **Sin verificar**: no se fijó una ACL explícita; se confía en que la carpeta temporal del perfil del usuario sea privada (Windows por defecto) y la contraseña queda en disco en claro mientras dura cada unión. `--password-file` queda descartado: es global y no sirve con contraseñas distintas por documento.
