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

## Resultado del spike S-P: `qpdf --progress` (cierre total, 0-S1)

Fecha: 2026-12-13 · qpdf `12.4.3` (el de `src-tauri/binaries/qpdf-x86_64-pc-windows-msvc.exe`) · Windows 11. PDFs sintéticos generados con un script Node (sin dependencias) y guardados solo en el directorio temporal de la sesión; ningún PDF del corpus se tocó. Cada prueba lanza `qpdf --progress --empty --pages <entradas> -- salida.pdf` con `stdout` y `stderr` en archivos distintos, y una segunda tanda con `child_process.spawn` (tuberías, como hará `QpdfMerger`) para ver **cuándo** llegan los bytes.

### Hallazgos

| Pregunta | Resultado |
|---|---|
| ¿Por qué canal sale? | **`stdout`**, no `stderr`. En todas las pruebas `stderr` quedó vacío (0 bytes) y `stdout` llevó todas las líneas. (Un error real, p. ej. archivo inexistente, sí va a `stderr`: `qpdf-...: open nonexist.pdf: No such file or directory`, código 2.) |
| ¿Usa `\r`? | **No usa `\r` solo.** Cada línea termina en **`\r\n`** (salida de texto de Windows). No hay reescritura en línea con `\r`. |
| ¿Formato exacto? | `<nombre-del-ejecutable>: <salida.pdf>: write progress: <N>%\r\n`. El prefijo es `argv[0]` sin `.exe` (`qpdf-x86_64-pc-windows-msvc` en desarrollo; otro si el sidecar se instala como `qpdf.exe`): **no se puede fijar en la expresión regular**. |
| ¿Cuántas líneas? | 13 con 5 páginas; 102 con 200 págs., con 2000 págs. y con 3 documentos unidos; 103 con 50 págs. y 60 MB. Depende del tamaño de la salida, no del número de entradas. |
| ¿Monótono? | No decreciente: `0, 1, 2, … 98, 99, 99, 100` (el `99%` puede repetirse). Con pocas páginas salta (`0, 17, 26, 34, …, 99, 100`). Siempre empieza en `0%` y termina en `100%`. |
| ¿Con `--pages` múltiples? | **Una sola serie 0→100 % para el archivo de salida**, no una por documento de entrada (4 entradas = 102 líneas; con rangos `a.pdf 1-3 b.pdf 10-20` = 31 líneas, mismo formato). Mide solo la **fase de escritura**; la lectura/análisis de las entradas no emite nada. |
| ¿Tiempo real? | **No.** Con `stdout` en una tubería el CRT lo deja con búfer completo de 4 096 bytes: las ~100 líneas (≈ 5,9 KB) llegan en **2 trozos** (4 168 y 1 739 bytes). Medido con 6 archivos de 60 MB (≈ 12,3 s): el primer trozo (0 %…71 %) llegó a los **8,9 s** y el segundo (72 %…100 %) a los 12,3 s, justo al terminar. Con una unión de 1 s, los dos trozos llegan a 0,99 s y 1,03 s. qpdf no ofrece vaciar el búfer. |

### Muestras literales

Salida completa de `qpdf --progress --empty --pages a_5p.pdf -- o1.pdf` (5 páginas; 754 bytes; `\r\n` al final de cada línea, comprobado con `od -c`):

```
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 0%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 17%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 26%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 34%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 42%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 51%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 59%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 67%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 76%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 84%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 92%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 99%
qpdf-x86_64-pc-windows-msvc: o1.pdf: write progress: 100%
```

Bytes (`od -c`): `q p d f - x 8 6 _ 6 4 - p c - w i n d o w s - m s v c : _ o 1 . p d f : _ w r i t e _ p r o g r e s s : _ 0 % \r \n q p d f …` … `1 0 0 % \r \n`.

Unión de 200 páginas (`b_200p.pdf`): secuencia completa de porcentajes `0% 1% 2% … 98% 99% 99% 100%` (102 líneas, mismo formato).

Entrega por la tubería (`spawn`, 6 × 60 MB, ≈ 12,3 s; se recorta el contenido de cada trozo):

```
8913 ms  stdout chunk 4168 bytes  "o7.pdf: write progress: 0%\r\no7.pdf: write progress: 1%\r\n…"
12306 ms stdout chunk 1739 bytes  "df-x86_64-pc-windows-msvc: o7.pdf: write progress: 72%\r\n…99%\r\n…100%\r\n"
exit 0  chunks 2
```

(El segundo trozo empieza **en mitad de una línea**: los límites de lectura no coinciden con los de línea; hay que acumular y partir por `\n`.)

### Decisión

**¿Porcentaje parseable? SÍ en formato, NO como indicador en vivo.**

1. Formato: es parseable de forma fiable con `write progress: (\d{1,3})%` aplicada **por línea** sobre **`stdout`** (no `stderr`), tolerando `\r\n`, prefijo variable y líneas partidas entre lecturas (acumular en un búfer y consumir hasta el último `\n`). Descartar valores > 100 y retrocesos; `100` significa «escritura terminada», no éxito (mandan el código de salida y la verificación de páginas).
2. Utilidad: por el búfer de 4 KB en tubería, el progreso real de una unión llega en **dos saltos** (≈ 0→71 % y 72→100 %, este al final). No sirve para una barra por documento ni «en vivo», y mide la escritura de **una** salida: no distingue documentos de entrada.
3. Consecuencia para P6/I2: **el progreso por documento y por lote debe seguir basándose en tramos y lotes terminados** (el plan de reserva de I2). El parseo de `--progress` puede añadirse como mejora opcional de bajo coste para mover la barra del lote en curso en dos pasos, pero **no debe condicionar** ninguna función ni prueba. Si se añade, la prueba unitaria de `qpdf.rs` debe usar estas muestras literales (con `\r\n`, otro prefijo y un corte a mitad de línea).
4. Si se pasa `--progress`, `drain` debe leer **también `stdout`** (hoy solo se consume `stderr` para el mensaje de error): con ≈ 6 KB no se llena la tubería, pero conviene vaciarla siempre.

No verificado: salida con archivos cifrados (`@archivo` con contraseña), `--linearize` (solo se vio, con 5 páginas, que emite `write progress` cada 10 %: `10%, 20%, 30% …`) y qpdf instalado como `qpdf.exe`.

## Resultado del spike N0: normalizar el tamaño de página (cierre total, 0-S2)

Fecha: 2026-12-13 · qpdf 12.4.3 · `pdfium-render` 0.9.7 con la `pdfium.dll` de `src-tauri/resources` · Windows 11. Spec de normalizar el tamaño de página, §3.1 (criterios 1–5).

**Decisión: ruta A (qpdf `--json=2` + `--update-from-json`).** La ruta B (PDFium `FPDF_ImportNPagesToOne`) queda **descartada**: en esta `pdfium.dll` la rejilla 1×1 no hace nada (devuelve las páginas con su tamaño original) y cualquier rejilla mayor fusiona páginas y **pierde todos los enlaces y anotaciones**. Con las correcciones al spec y las salvedades de «No verificado» (más abajo).

### Corpus

Diez PDFs sintéticos (script Node) más uno extra de tiempo, y las 11 facturas reales del corpus **copiadas** al directorio temporal (solo lectura; el corpus no se modifica):

| # | Archivo | Contenido |
|---|---|---|
| 01 | `01_a4_vertical` | 3 pág. A4 595×842, `/Contents` como **arreglo**, enlace por página |
| 02 | `02_carta` | 3 pág. Carta 612×792, enlace |
| 03 | `03_a3` | 2 pág. A3 842×1191, enlace |
| 04 | `04_a4_apaisado` | 2 pág. A4 apaisado 842×595, enlace |
| 05 | `05_rotate90` | 2 pág. `MediaBox` 595×842 con `/Rotate 90` (se ve apaisada), enlace |
| 06 | `06_cropbox` | 2 pág. `MediaBox` 595×842 y `CropBox [30 40 500 700]` (visible 470×660), enlace |
| 07 | `07_mediabox_heredado_a5` | 2 pág. A5 420×595 con el `MediaBox` **solo en el nodo `/Pages`** (heredado) |
| 08 | `08_rotate270_crop_array` | 2 pág. Carta con `/Rotate 270` + `CropBox [20 30 560 700]` + `/Contents` arreglo |
| 09 | `09_mixto_unido` | 7 pág. unidas con qpdf: A4, Carta ×2, apaisada, Rotate 90, CropBox y A3 |
| 10 | `10_escaneo_100MB` | 1 pág. Carta con una imagen gris de 10 000×10 000 aleatoria (incompresible): **100 000 786 bytes** |
| 11 | `11_cien_paginas` | (extra, tiempo y peso) 100 pág. Carta con enlace |
| r01–r11 | facturas reales | 11 PDFs de 1 pág. A4 (42–57 KB) del corpus, sin enlaces |

Cada página sintética lleva un cuadrado azul en la esquina, un marco grueso dentro de la caja visible, un texto y (salvo el 10) un enlace con `/Rect`.

### Ruta A: lo que se escribe

Para cada página (resolviendo `MediaBox`, `CropBox` y `Rotate` heredados subiendo por `/Parent`): se calcula la matriz `[s·a s·b s·c s·d s·e+dx s·f+dy]` que lleva el espacio de usuario original al nuevo **ya sin `/Rotate`** (rotación 0/90/180/270 incorporada y origen de la caja visible restado); se crean **un flujo nuevo** `q <matriz> cm [x0 y0 w h re W n]` (el recorte solo si hay `CropBox` distinto del `MediaBox`) y **un flujo `Q` compartido** por todas las páginas; y se reescribe el objeto página con `/Contents [pre, …originales, post]`, `/MediaBox [0 0 tw th]`, `/Rotate 0` y sin `CropBox/TrimBox/BleedBox/ArtBox/UserUnit`. `/Rect` (y `/QuadPoints` si hay) de cada anotación se transforman con la misma matriz. Ejemplo literal del `--update-from-json` de la página de `08_rotate270_crop_array` (A4 apaisado, ajustar; los `data` son base64 de `Q\n` y de `q 0 1.10237 -1.10237 0 823.310185 -22.047407 cm 20 30 540 670 re W n\n`):

```json
{"version":2,"qpdf":[{"jsonversion":2},{
 "obj:11 0 R":{"stream":{"dict":{},"data":"UQo="}},
 "obj:12 0 R":{"stream":{"dict":{},"data":"cSAwIDEuMTAyMzcgLTEuMTAyMzcgMCA4MjMuMzEwMTg1IC0yMi4wNDc0MDcgY20gMjAgMzAgNTQwIDY3MCByZSBXIG4K"}},
 "obj:3 0 R":{"value":{"/Annots":["6 0 R"],"/Contents":["12 0 R","4 0 R","5 0 R","11 0 R"],"/MediaBox":[0,0,841.89,595.28],"/Parent":"2 0 R","/Resources":{...},"/Rotate":0,"/Type":"/Page"}},
 "obj:6 0 R":{"value":{"/A":{"/S":"/URI","/URI":"u:http://example.com"},"/Border":[0,0,0],"/Rect":[117.793148,22.047407,150.864259,132.284444],"/Subtype":"/Link","/Type":"/Annot"}}}]}
```

Comprobado con qpdf 12.4.3: `--update-from-json` **acepta objetos `stream` nuevos con `"dict":{}` y `"data"` en base64** (no hace falta `datafile`), conserva el resto de objetos y sale con 0; `maxobjectid` de `--json-key=qpdf` da el primer identificador libre. Las 9 salidas pequeñas pasan `qpdf --check`.

### Criterio 1: tamaño exacto (`--json`, A4 «ajustar», respetando la orientación)

| Archivo | Tamaños de salida (pt) | Páginas tratadas / total |
|---|---|---|
| 01 | 595,00×842,00 (ya cumplía) | 0 / 3 |
| 02 Carta | 595,28×841,89 | 3 / 3 |
| 03 A3 | 595,28×841,89 | 2 / 2 |
| 04 apaisado | 842,00×595,00 (ya cumplía) | 0 / 2 |
| 05 Rotate 90 | 841,89×595,28 (`/Rotate` en 0) | 2 / 2 |
| 06 CropBox | 595,28×841,89 | 2 / 2 |
| 07 heredado | 595,28×841,89 (`MediaBox` explícito) | 2 / 2 |
| 08 Rotate 270 + CropBox | 841,89×595,28 | 2 / 2 |
| 09 mixto | 595,00×842,00 · 595,28×841,89 · 842,00×595,00 · 841,89×595,28 | 5 / 7 |

**Cumple**: ninguna página con `/Rotate` ≠ 0 ni `CropBox`; origen `0 0`. Salvedad: una página A4 «de verdad» de 595×842 (la forma habitual de escribir A4) **no se toca** por la regla «ya cumple» (|Δ| < 1 pt) y mide 0,28×0,11 pt menos que 595,28×841,89: el criterio de aceptación 2 del spec (± 0,1 pt) no es compatible con esa regla (ver «Correcciones»).

### Criterio 2: render a 96 dpi, texto y anotaciones

Prueba `#[ignore]` `n0_render_text_and_links_match_after_normalizing` en `src-tauri/tests/spike_normalize.rs`: renderiza cada página original con PDFium a `s·(w,h)·96/72`, la pega centrada en un lienzo blanco del tamaño de la salida y la compara con el render de la salida; cuenta los píxeles de tinta sin equivalente a menos de 1 px (3×3) y de 2 px, compara el texto extraído y, para cada enlace, las esquinas de su `/Rect` convertidas a píxeles con `FPDF_PageToDevice`. La escala sale de PDFium (`page.width()/height()` ya con rotación y `CropBox`), no de la fórmula del spike.

Ajustar a A4 (todas las páginas de 01–09 y 11; filas representativas):

| Archivo / pág. | Original (pt) → salida (pt) | Escala | Píxeles distintos (r=1 / r=2) de tinta | Enlaces | Desvío del enlace |
|---|---|---|---|---|---|
| 02 Carta | 612×792 → 595,28×841,89 | 0,9727 | 0 / 0 de 18 979 | 1→1 | 1 px |
| 03 A3 | 842×1191 → 595,28×841,89 | 0,7069 | 0 / 0 de 12 886 | 1→1 | 0 px |
| 05 Rotate 90 | 842×595 (visible) → 841,89×595,28 | 0,9999 | 0 / 0 de 21 267 | 1→1 | 0 px |
| 06 CropBox | 470×660 → 595,28×841,89 | 1,2666 | 17 / 17 de 24 342 | 1→1 | 0 px |
| 07 A5 heredado | 420×595 → 595,28×841,89 | 1,4149 | 75 / 74 de 30 865 | 1→1 | 1 px |
| 08 Rotate 270 + CropBox | 670×540 → 841,89×595,28 | 1,1024 | 0 / 0 de 19 754 | 1→1 | 0 px |
| 09 mixto (7 pág.) | véase arriba | 0,71–1,27 | 0 salvo la pág. 6 (17) | 7→7 | ≤ 1 px |

Los 17 y 75 píxeles distintos de 06 y 07 están todos en **una sola fila o columna del borde** del lienzo (cuadros `(0,1119)-(16,1119)` y `x=0, y=1049..1122`): redondeo del lienzo de comparación (el cuadrado azul de la esquina toca el borde), no una diferencia de contenido. «Rellenar» (las mismas páginas pequeñas más las 100 de `11`): **0 píxeles distintos en todas**, con escalas 1,0630 (Carta→A4), 1,2756 (`CropBox`) y 1,4173 (A5); el exceso queda fuera de la página sin dejar franjas.

Facturas reales (11, A4 → **Carta**, ajustar, escala 0,9406): 8 sin ningún píxel distinto y 3 con 22–27 píxeles (≤ 0,03 % de la tinta, ≤ 3 a 2 px). Texto extraído idéntico en las 11. No tienen enlaces: no ejercitan anotaciones.

Texto: igual en 01–04, 06, 07 y 09 (no rotadas). **Para 05, 08 y el escaneo la comparación no es válida**: PDFium devuelve texto vacío para el original de las páginas con `/Rotate` y para el texto que, en el escaneo, quedaba fuera de la página original (error del generador), mientras que la salida sí lo extrae (`["Rotate90","1"]`, `["R270+crop","1"]`, `["Scan","Carta"]`). Comprobación sustitutiva: los flujos de contenido originales **no se tocan** (mismos objetos y mismo número de `Tj ET` en entrada y salida: 2 y 2 en 05 y 08, con `qpdf --qdf`).

Enlaces: el desvío máximo medido contra una referencia independiente es **1 px a 96 dpi (≈ 0,75 pt)**, que es la resolución del método (los píxeles son enteros). La tolerancia del spec (± 0,5 pt «comparado con `--json`») solo está comprobada por construcción: la `Rect` escrita es la imagen exacta de la original por la misma matriz, y el render la confirma a ≤ 1 px; no hay una segunda implementación de la transformación que la contraste a ± 0,5 pt.

### Criterio 3: peso (≤ +1 %)

Referencia justa = la misma entrada pasada por `qpdf in out` sin cambios (qpdf recomprime):

| Caso | Sin normalizar | Normalizado | Diferencia |
|---|---|---|---|
| Escaneo Carta de 100 MB | 100 031 425 | 100 031 682 | **+257 bytes (+0,0003 %)** |
| Facturas reales r01–r11 | 40 344–56 152 | +257 bytes en las 11 | **+0,46 % … +0,64 %** |
| 100 págs. sintéticas de ≈ 540 bytes cada una | 56 095 | 74 997 | **+33,7 %** (≈ +189 bytes por página) |

El coste es **constante: ≈ 190 bytes por página** (flujo previo + entrada en `/Contents`; el `Q` es único y compartido). Cumple el +1 % para páginas de ≥ ≈ 19 KB (cualquier factura o escaneo real) y es irrelevante en páginas casi vacías de prueba. `--object-streams=generate` no lo mejora en proporción (18 591 → 29 763 bytes en las 100 páginas).

### Criterio 4: tiempo (≤ 3 s por 100 páginas)

| Caso | Leer JSON | Construir | Escribir con qpdf | Total |
|---|---|---|---|---|
| 100 págs. | 154 ms | 13 ms | 148 ms | **≈ 0,32 s** (reescritura simple de referencia: 156 ms) |
| Escaneo de 100 MB (1 pág.) | 115 ms | 5 ms | 2 215 ms | **≈ 2,3 s** (reescritura simple: 2 143 ms) |

Medido con Node orquestando dos procesos qpdf; en Rust (`serde_json`) será parecido o menor. Sin medir con 1 000 páginas.

### Criterio 5: `Contents` como arreglo y `MediaBox` heredado

- `/Contents` como arreglo: **08** (tratada; orden `[pre, c1, c2, post]`) y 01 (arreglo, ya conforme): bien. Un `/Contents` único pasa a arreglo `[pre, c, post]` (02, 03, 05, 06, 07, 09, 11).
- `MediaBox` heredado del nodo `/Pages` (**07**): resuelto subiendo por `/Parent` y escrito explícito en cada página; el `MediaBox` del nodo padre queda (sin efecto: manda el de la página).
- `/Rotate` y `CropBox`: se resuelven con la misma rutina de herencia (cubierto por 05, 06 y 08 en la página, y por la ruta de herencia ejercitada en 07).

### Ruta B (PDFium) evaluada y descartada

`pdfium-render` 0.9.7 **no** envuelve la función con un método de alto nivel; solo existe `PdfiumLibraryBindings::FPDF_ImportNPagesToOne` (enlaces crudos). Se llamó con `unsafe` (`FPDF_LoadDocument`, `FPDF_SaveAsCopy` con una `FPDF_FILEWRITE` propia; prueba `n0_route_b_nup_import_keeps_links_or_not`, también `#[ignore]`) con tamaño de salida A4 (595,28×841,89):

| Rejilla | Resultado |
|---|---|
| 1×1 | **Identidad**: salen las **mismas cajas y contenido** (01→595×842, 02→612×792, 03→842×1191, 05→842×595…), sin escalar ni centrar; los enlaces (3→3) siguen solo porque no se tocó nada. No sirve para normalizar. |
| 2×1 | Sí aplica el tamaño (`595,28×841,89` en todas), pero **fusiona dos páginas en una** (3→2, 2→1, 7→4) y **pierde todos los enlaces y anotaciones** (01: 3→0; 02: 3→0; 03–08: →0; 09: 7→0); en 05, 08 y 09 cambia también el texto extraído. |

Aun con 1×1 funcionando, un único tamaño por llamada no respetaría la orientación de cada página. No cumple la garantía 4 del spec (conservar enlaces y anotaciones): **se descarta**.

### Correcciones al spec F que se desprenden del spike

1. **Recorte a la caja visible**: con `CropBox` hay que añadir `x0 y0 w h re W n` tras la matriz (ya en el prototipo); sin él, al «ajustar» los márgenes mostrarían contenido de fuera de la `CropBox` pero dentro del `MediaBox`. (Razonado y presente en las pruebas 06/08; no se midió la salida sin recorte.)
2. **Criterio de aceptación 2**: «595,28×841,89 ± 0,1 pt» contradice la regla «ya cumple» (|Δ| < 1 pt, página sin tocar); debe decir «± 1 pt en las páginas que ya cumplían y ± 0,1 pt en las tratadas».
3. **Criterio 3 (≤ +1 %)** solo se alcanza con páginas de ≥ ≈ 19 KB; enunciarlo como «≤ +1 % o ≤ 200 bytes por página tratada» (coste constante medido ≈ 190 bytes).
4. **Anotaciones**: además de `/Rect` se transforma `/QuadPoints`; el `AP` no se toca (no se probó con campos de formulario).
5. **«Primera página del lote»** con orientación: el prototipo normaliza el objetivo a vertical (`min,max`) y gira por página, igual que A4/Carta; el spec no lo dice explícitamente.

### No verificado

- **Campos de formulario y anotaciones con `/AP`** (R-F1): el corpus sintético solo tiene enlaces URI y las facturas reales no tienen anotaciones.
- **Destinos `/XYZ` y marcadores**: no hay ninguno en este corpus; la transformación de `left`/`top` queda sin probar.
- **`UserUnit` ≠ 1**, **páginas sin `/Contents`**, **`/Annots` como referencia indirecta a un arreglo**, **«Forzar vertical»** y **entrada cifrada**: no implementados ni probados.
- **Texto en páginas con `/Rotate`**: PDFium no lo extrajo del original sintético; solo se probó indirectamente (flujos intactos, texto extraíble en la salida).
- **Tolerancia ± 0,5 pt del `Rect`**: solo por construcción y a ± 1 px (≈ 0,75 pt) por render.
- **Documentos de miles de páginas** y **la ruta en Rust** (`normalize.rs`, `qpdf.rs::normalize_pages`): el prototipo es Node; el cálculo de la matriz, el recorte y el JSON están descritos arriba, pero no hay aún código de producción.
- **Otros visores**: solo PDFium; no se abrió en Acrobat, Chrome ni Edge.

Reproducción (variables de entorno obligatorias; las carpetas están en el directorio temporal de la sesión): `VALI_N0_IN=<originales> VALI_N0_OUT=<normalizados> VALI_N0_MODE=fit|fill cargo test --test spike_normalize n0_render -- --ignored --nocapture`, y `VALI_N0_IN=<originales> VALI_N0_OUT_B=<salida> [VALI_N0_NUP=2x1] cargo test --test spike_normalize n0_route_b -- --ignored --nocapture --test-threads=1`. `cargo clippy --all-targets -- -D warnings` queda limpio con el archivo añadido.

### Verificado en producción (lote 3b)

Implementado con la ruta A (`qpdf --json=2` + `--update-from-json`) dentro de la unión: tras añadir la hoja índice, los marcadores y los metadatos y antes de cifrar. Pruebas: `src-tauri/tests/normalizar_real.rs` (9 pruebas con qpdf y PDFium reales, PDFs generados por `tests/common/sizes.rs`; no se usó ningún PDF del corpus) y las unitarias de `engine/normalize*.rs` con volcados reales de `qpdf --json=2`. Medido en esta máquina (Windows, compilación de depuración):

| Qué | Resultado |
|---|---|
| Lote mixto de 8 páginas (A4, Carta, A3, A4 horizontal con `/Rotate`, A5 con `CropBox`, `UserUnit` 2, sin `/Contents`) a A4 «ajustar» | 6 tratadas; todas dentro de ±0,1 pt del objetivo (en horizontal, el objetivo girado); las 2 que ya cumplían quedan con su `MediaBox` intacto |
| Idempotencia: normalizar otra vez la salida | 0 páginas tratadas |
| Carta → A4 «rellenar» | la tinta del marco cubre 840 de 842 px de alto y el ancho completo (el sobrante se recorta); con «ajustar» la tinta mide 594 x 768 px |
| 7 enlaces (URI y `/Dest` con `/XYZ`) frente a una segunda implementación de la matriz (trigonometría y esquinas) | desviación máxima 0,0000 pt (tolerancia pedida: 0,5 pt); la apariencia `/AP` de un campo de formulario no se toca |
| Peso, 8 páginas con 6 tratadas | 14 707 B -> 16 044 B (+1 337 B), unos 223 B por página tratada |
| Peso, un documento de 1000 páginas (500 tratadas) | 572 396 B -> 679 999 B (+18,8 %, unos 215 B por página tratada) |
| Tiempo, 1000 páginas (una de cada dos tratada) | unir sin normalizar 0,60 a 0,67 s; con normalizar 2,0 a 2,5 s; coste añadido 1,4 a 1,8 s (2 corridas observadas) |
| Texto extraíble (PDFium) | igual, con el orden, en páginas con poco texto; con relleno pesado de líneas superpuestas PDFium coloca distinto los espacios, y ahí se compara el conjunto de caracteres no blancos (igual) |
| Hoja índice, marcadores, metadatos | la hoja índice sale con el tamaño objetivo (Carta: 612 x 792 ±0,1 pt), los marcadores y `ValiLote` siguen presentes |
| Salida cifrada (AES-256) + normalizada | cifrada y con todas las páginas en el tamaño objetivo |
| Entrada protegida con contraseña, unida y normalizada | sí; la salida no hereda la clave |
| Lote homogéneo | cuenta 0 y el archivo no se reescribe (mismo tamaño en bytes que apagado, igual salvo `/ID`) |

Desviaciones frente a lo que pedía el spec o este documento:

- **Peso**: el criterio «+1 % o 200 B por página» se cumple en archivos de peso normal, pero en el sintético pequeño medimos unos 223 B por página tratada (un flujo nuevo, su entrada en la tabla de referencias y el arreglo `/Contents`). La prueba usa como techo 250 B por página; en el documento de 1000 páginas, al ser mayor la diferencia absoluta, es +18,8 % porque cada página pesa unos 570 B. No se midió el porcentaje en documentos reales (el corpus no se usa).
- **«Apagado es idéntico»**: dos uniones apagadas de los mismos archivos no son idénticas byte a byte (qpdf escribe un `/ID` distinto), así que se comprueba mismo tamaño y mismo contenido salvo `/ID`.
- **Tiempo**: el spike midió ≤ 3 s por 100 páginas; aquí 1000 páginas añaden 1,4 a 1,8 s en depuración, muy por debajo.
- **«Cumple» más estricto**: una página solo se omite si no tiene giro, `UserUnit` 1, sin `CropBox` y su caja difiere ≤ 1 pt del objetivo y escala ≈ 1 (±0,5 %); el spec decía solo «±1 pt».
- **Marcadores**: los destinos se mueven con la matriz de su página (todos los tipos desde el lote 3c, ver «Cierre de límites»).
- Normalizar se hace tras índice, marcadores y metadatos (no «entre unir e índice») para que los destinos de los marcadores ya escritos se muevan con su página; la hoja índice se genera ya con el tamaño objetivo.

### Cierre de límites (lote 3c)

Todo con qpdf y PDFium reales; los PDFs se fabrican a mano (`tests/common/rawpdf.rs`) y las facturas se COPIAN a una carpeta temporal (nada de los originales ni de OneDrive). Pruebas: `tests/normalizar_destinos_real.rs`, `tests/normalizar_capas_ap_real.rs`, `tests/normalizar_medidas_real.rs`.

| Límite | Qué se hizo y evidencia |
|---|---|
| Destinos `/FitH`, `/FitV`, `/FitBH`, `/FitBV`, `/FitR`, `/XYZ` con `null`, `/Fit`, `/FitB` | `engine/normalize_dest.rs`. Antes `/FitR` no se transformaba (con ese cambio desactivado la prueba falla con 34,7 pt de desvío) y `/FitH`/`/FitV` de una página girada quedaban mal. Ahora cada coordenada va con la matriz de SU página; con giro de 90/270° los ejes se cruzan y el tipo se intercambia (`/FitH y` pasa a `/FitV x'`, posición conservada); `/Fit` y `/FitB` no llevan coordenadas. Prueba: 67 destinos (55 enlaces `/Dest` y `/A` GoTo, 3 en `/Dests`, 3 en `/Names /Dests`, 6 marcadores) hacia páginas sin giro, con `/Rotate` 90, 180 y 270, con `CropBox` y una que ya cumplía, frente a una segunda implementación (trigonometría y esquinas): desvío máximo 0,0000 pt (tolerancia 0,5 pt). |
| Capas opcionales (OCG) | PDF con `/OCProperties`, `BDC /OC … EMC` repartidos en dos flujos de `/Contents` y una capa en `/D /OFF`. Al normalizar solo: la marca de la capa visible cae a 0,63 px de lo esperado, la oculta no pinta ni antes ni después (PDFium), el catálogo conserva `/OCProperties` con su `/OFF`, `/Resources /Properties` y el `/OC` de una anotación siguen, y cada `BDC` conserva su `EMC` (matriz fuera, capas dentro). **Hallazgo (de la unión, no del normalizador):** `qpdf --pages` descarta `/OCProperties` del catálogo, así que tras UNIR una capa oculta por defecto pasa a verse (medido: la marca azul oculta se ve tras unir). La prueba `layers_after_a_real_union_are_reported_as_observed` fija ese comportamiento; arreglarlo exige copiar `/OCProperties` al catálogo de salida en `qpdf.rs`/`merge.rs`. |
| Anotaciones con `/AP` y `/Matrix` | **Fallo real destapado y corregido** (`engine/normalize_ap.rs`): en una página con `/Rotate` 90/180/270 el `/AP` salía derecho y deformado (con el arreglo desactivado, un sello de 100 x 50 pt salía a 49 px de donde debía y de 25 x 98 px). Cada apariencia se envuelve ahora en un formulario nuevo (`/Fm0 Do`) cuyo `/Matrix` es el giro y cuyo `/BBox` es la caja original ya pasada por su `/Matrix`; el formulario original no se toca (sirve un `/AP` compartido o comprimido) y cuesta ≈ 200 B por apariencia. Prueba con sello, sello con `/Matrix` de 90°, texto libre y campo de formulario (con `/Matrix` de -90°), en páginas de 0, 90, 180 y 270° y con el documento plano y comprimido (`--object-streams=generate`): 20 marcas de color comparadas con el render del original (PDFium, 1 px/pt), desvío máximo 1,14 px. |
| XFA | PDF con `/AcroForm /XFA` (4 flujos XML mínimos) y un campo AcroForm de respaldo. Normalizar el documento tal cual NO toca el XFA (vive en el catálogo) y transforma el `Rect` del campo (± 0,5 pt) conservando `/V`. **Al unir, `qpdf --pages` descarta `/XFA`** y deja los campos AcroForm con su valor: la salida pasa `qpdf --check`, PDFium la abre (2 páginas) y el texto de la página sigue. Fijado por `an_xfa_form_is_normalized_and_the_fallback_acroform_fields_survive`. Solo se probó un XFA sintético: un XFA real de Adobe no se probó. |
| Peso y tiempo con facturas reales (11 PDFs A4 de 595 x 842 pt, 559 327 B, ≈ 50,8 kB por página; depuración) | Unir sin normalizar 0,29 a 0,39 s. A4 «ajustar» y «rellenar»: 0 páginas tratadas (ya son A4) y el archivo no se reescribe (mismo tamaño; +0,03 a +0,15 s por la lectura previa). Carta «ajustar»: 11 tratadas, 561 443 B (+2 116 B, +0,38 %, 192 B por página tratada), +0,44 a 0,50 s. A5 «ajustar» (para forzar el tratamiento de A4 reales): +2 105 B (+0,38 %, 191 B por página), +0,60 a 0,88 s. Con el conjunto repetido 20 veces (220 páginas, 11,2 MB): Carta +41 024 B (+0,37 %, 186 B por página), unir sin normalizar 4,7 s y normalizar +3,0 s; A5 +40 804 B (+0,36 %, 185 B por página), +2,4 a 3,9 s extra (≈ 11 a 18 ms por página real, es decir 1,1 a 1,8 s por 100 páginas, dentro del criterio de 3 s). Reproducción: `VALI_CORPUS_DIR=<carpeta> [VALI_CORPUS_REPEAT=20] cargo test --test normalizar_medidas_real real_invoices -- --ignored --nocapture`. |
| Compilación de lanzamiento (`cargo test --release -j 2`) | Compila y corre. 1 000 páginas sintéticas (500 tratadas, 572 396 -> 679 999 B): unir sin normalizar 0,59 a 1,04 s; normalizar +1,14 a 2,08 s (la primera pasada, en frío, la más lenta). 5 000 páginas (2 500 tratadas, 2 878 405 -> 3 421 010 B, +18,85 %, 217 B por página tratada): unir 2,1 a 3,1 s; normalizar +7,2 a 8,2 s (≈ 1,5 ms por página). El tiempo lo domina qpdf (proceso externo), así que release no mejora la depuración. Reproducción: `VALI_PAGES=5000 cargo test --release -j 2 --test normalizar_medidas_real many_pages -- --ignored --nocapture`. |
| Cancelación a mitad con un qpdf real | PDF de Carta con una imagen incompresible de 100 MB. Sin cancelar el paso tarda 4,0 s; con el token disparado en cuanto aparece `<pdf>.tamano` (qpdf escribiendo) devuelve `Cancelled` a los 0,95 s, mata el proceso (ningún `qpdf.exe` con la carpeta de la prueba según `Get-CimInstance`), no deja `.part`, `.tamano`, `.json` ni `.args`, el original queda con el mismo tamaño y el mismo hash y el documento se puede normalizar después sin problema. |

Desviaciones frente a lo pedido: ninguna prueba abre las salidas en Acrobat ni Edge; el A4 «ajustar» sobre las facturas A4 reales no trata ninguna página (por eso se añadió A5 como destino forzado).

### No verificado (lote 3c)

- Abrir las salidas en Acrobat, Edge y otros visores (solo qpdf y PDFium).
- Firmas digitales REALES (se invalidan al reescribir) y XFA REALES de Adobe (solo se probó un XFA sintético; la unión los descarta).
- Anotaciones con la bandera `NoRotate` en páginas con giro: se dejan como estaban y no se compararon contra un visor.
- Un mismo `/AP` compartido por anotaciones de páginas con giros distintos: cada anotación recibe su propio envoltorio (probado en unitaria), no se renderizó.
- Discos lentos o de red.
- La unión descarta las capas opcionales (hallazgo arriba) y el XFA; no se corrigió porque es del paso de unir, no de normalizar. Desde el lote 3d se detecta y se avisa (ver la sección siguiente).

## Lote 3d: firma digital, XFA y capas (spec §17 R2)

Prueba: `cargo test --test avisos_firma_xfa_capas_real -- --nocapture` (PDFium 160.0.8193.0 y qpdf 12.4.3 reales; PDFs fabricados en `tests/common/exotic.rs`). Sin criptografía real: la firma es un campo `/FT /Sig` con `/V` → `/Sig` con `/ByteRange [0 100 400 200]` y `/Contents`.

### Qué hace de verdad la unión (`qpdf --pages`, sin normalizar)

| Caso | Medido en el PDF unido | Texto del aviso |
|---|---|---|
| Firma digital | El campo `/Sig` se copia CON su `/V` y su `/ByteRange` antiguo (el unido pesa 1 828 B; el rango describe 700 B del original); `/AcroForm /SigFlags` desaparece. PDFium sigue viéndolo «firmado». La firma no puede validar: los bytes que cubría ya no existen así. | «firma digital invalidada al unir»; en la fila, «la firma se copia pero deja de ser válida». No se dice que se borre, porque no se borra. |
| XFA | `/AcroForm /XFA` desaparece; queda el campo AcroForm de respaldo (1) con su valor. PDFium ya no ve XFA. | «formulario XFA descartado al unir»; en la fila, «el formulario dinámico deja de funcionar y queda lo que muestran sus páginas y sus campos normales de respaldo, si los tiene». |
| Capas | `/OCProperties` desaparece del catálogo; la marca de la capa oculta por defecto (`/D /OFF`) se dibuja tras unir (PDFium). El contenido no se borra. | «capas perdidas al unir (las ocultas pasan a verse)». |

### Cómo se detecta y cuánto cuesta

- **Firma y XFA: PDFium, en la misma apertura que cuenta las páginas** (`inspect_full`). `FPDF_GetFormType` da XFA aunque esta PDFium no ejecute XFA. **Hallazgo:** `FPDF_GetSignatureCount` cuenta TODOS los campos `/FT /Sig`, también uno vacío (un formulario que espera firma); por eso «firmado» exige además que `/Contents` o `/ByteRange` (que PDFium lee del `/V`) no estén vacíos. Caso negativo probado.
- **Capas: PDFium no las expone. Firmas anidadas: PDFium no las cuenta** (un campo `/FT /Sig` colgado de `/Kids` de otro campo: medido, `signed` salía `false`). Filtro en Rust (`engine/features.rs`): si `/OCProperties` (capas) o `/ByteRange` (todo valor de firma) no aparecen en los bytes del archivo ni en sus flujos de objetos (`/ObjStm`, inflados con `miniz_oxide`), se descartan y no se lanza nada. Si aparecen, o un flujo de objetos no se puede inflar (cifrado), o el archivo pasa de 64 MiB, confirma UNA llamada a qpdf (`--json=2 --json-key=qpdf --json-key=acroform`, contraseña en archivo de argumentos): el catálogo vigente debe tener `/OCProperties` con algún `/OCGs`, y algún campo con `fieldtype` `/Sig` (qpdf lo resuelve aunque se herede del padre) debe tener valor.
- **Variantes probadas** para los seis casos (firmado, firma anidada, XFA, capas, campo de firma vacío, normal): tal cual, reescritos con `--object-streams=generate` (el catálogo deja de estar a la vista) y además cifrados AES-256 con contraseña de apertura y desbloqueados. Sin contraseña, un cifrado queda «necesita contraseña» y no avisa de nada.
- **500 documentos** (`inspect_all`, build de depuración, en caliente, dos corridas): solo PDFium 277 ms; con toda la detección y ningún documento con capas 0,9 a 1,0 s (+0,6 a 0,75 s: lectura del archivo y filtros); con 50 documentos con capas en flujos de objetos 4,4 a 4,7 s (cada uno con capas paga una confirmación con qpdf, ~65 ms). La memoria por documento es la del archivo (tope 64 MiB; por encima confirma qpdf sin leerlo).

### No verificado (lote 3d)

- Firmas digitales REALES (PKCS#7/CAdES) y cómo las muestra Adobe tras unir; XFA REALES (LiveCycle/Designer), en particular un XFA dinámico sin páginas de respaldo; capas REALES (AutoCAD, Illustrator). Guía manual 7.17.
- Una firma cuyo campo no tiene anotación en ninguna página (qpdf solo lista los campos con widget) y que además PDFium no ve por estar anidada: no se detectaría. No se conoce un generador que lo haga.
- Un `/OCProperties` escrito con escapes de nombre (`/OCPropert#69es`) en un PDF sin flujos de objetos lo descartaría el filtro; ningún generador conocido lo hace.

## Resultado del spike E-V1: clave de desinstalación del instalador NSIS (cierre total, 0-S3)

Fecha: 2026-12-13 · **Sin instalar nada y sin `pnpm tauri build`.** Fuentes: `src-tauri/tauri.conf.json`; la plantilla `installer.nsi` de Tauri **embebida** en el binario del CLI (`node_modules/.pnpm/@tauri-apps+cli-win32-x64-msvc@2.13.0/.../cli.win32-x64-msvc.node`; no hay `tauri-bundler` en `~/.cargo/registry` ni un `installer.nsi` suelto, así que se extrajeron con `grep -a` las líneas de la plantilla); y, como contraste real, el registro de la **otra aplicación Tauri ya instalada en esta máquina** (`Vali-File-Decompressor`, mismo instalador), consultado en solo lectura.

### Entradas de `tauri.conf.json`

`productName = "Vali-PDF-Batcher"`, `version = "0.1.0"`, `identifier = "vali.pdf.batcher"`, `bundle.targets = ["nsis"]`, `bundle.windows.nsis = { "languages": ["Spanish"], "installMode": "currentUser" }`. No hay `bundle.publisher`.

### Cómo se compone (plantilla NSIS de Tauri 2.13, líneas literales)

```
!define WINDOWSUNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall"
!define UNINSTKEY "${WINDOWSUNINSTKEY}\${PRODUCTNAME}"
!define MANUKEY "Software\${MANUFACTURER}"
!define MANUPRODUCTKEY "${MANUKEY}\${PRODUCTNAME}"
WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName"      "${PRODUCTNAME}"
WriteRegStr SHCTX "${UNINSTKEY}" "DisplayVersion"   "${VERSION}"
WriteRegStr SHCTX "${UNINSTKEY}" "DisplayIcon"      "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
WriteRegStr SHCTX "${UNINSTKEY}" "InstallLocation"  "$\"$INSTDIR$\""
WriteRegStr SHCTX "${UNINSTKEY}" "MainBinaryName"   "${MAINBINARYNAME}.exe"
WriteRegStr SHCTX "${UNINSTKEY}" "Publisher"        "${MANUFACTURER}"
WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString"  "$\"$INSTDIR\uninstall.exe$\""
WriteRegStr SHCTX "${MANUPRODUCTKEY}" "" $INSTDIR
StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}"      ; (currentUser)
```

- **El nombre de la subclave es `productName`, no el identificador** (`${PRODUCTNAME}`), tal cual, con guiones: `Vali-PDF-Batcher`.
- `SHCTX` es el alias de NSIS para `HKCU` salvo que se llame a `SetShellVarContext all`; con `installMode: "currentUser"` el instalador pide `RequestExecutionLevel user` y esa rama de la plantilla no cambia el contexto, así que se escribe en **HKCU**. (Con `perMachine`, o `both` elegido «para todos los usuarios», sería `HKLM`; el desinstalador borra ambas por si acaso.)
- **`InstallLocation`, `DisplayIcon` y `UninstallString` llevan comillas dobles literales dentro del valor** (`"C:\...\Vali-PDF-Batcher"`): hay que **quitarlas** antes de usar la ruta. `MainBinaryName` va sin comillas.
- `Publisher` = `${MANUFACTURER}`; al no haber `bundle.publisher`, Tauri usa el **segundo segmento del identificador** (`vali.pdf.batcher` → `pdf`). Esto se dedujo del comportamiento observado, no del código de `tauri-bundler` (no disponible): `Vali-File-Decompressor` muestra `Publisher = file`, coherente con un identificador `vali.file.…`.

### Ruta esperada para Vali-PDF-Batcher

| Qué | Valor esperado |
|---|---|
| Clave de desinstalación | `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Vali-PDF-Batcher` |
| Valor `InstallLocation` | `"C:\Users\<usuario>\AppData\Local\Vali-PDF-Batcher"` (**con comillas**) |
| Ejecutable | `<InstallLocation sin comillas>\Vali-PDF-Batcher.exe` (`MainBinaryName`) |
| Valor `UninstallString` | `"C:\Users\<usuario>\AppData\Local\Vali-PDF-Batcher\uninstall.exe"` (con comillas) |
| Valor `DisplayVersion` | `0.1.0` |
| Valor `Publisher` | `pdf` (deducido) |
| Clave del fabricante | `HKCU\Software\pdf\Vali-PDF-Batcher`, valor predeterminado = carpeta de instalación **sin** comillas |
| Carpeta por defecto | `%LOCALAPPDATA%\Vali-PDF-Batcher` |

Esto **confirma** el §5.3 del spec de argumentos de línea de comandos (`...\Uninstall\Vali-PDF-Batcher` → `InstallLocation`), con la salvedad nueva de que el valor viene entrecomillado y hay que sanearlo (y descartarlo si, sin comillas, no es una ruta absoluta que contenga `Vali-PDF-Batcher.exe`). La duda del spec (que el nombre fuera el identificador `vali.pdf.batcher`) queda **descartada** por la plantilla y por el caso real de `Vali-File-Decompressor` (clave `...\Uninstall\Vali-File-Decompressor`, no el identificador).

Contraste literal (solo lectura, usuario anonimizado) con la otra aplicación instalada:

```
HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\Vali-File-Decompressor
    MainBinaryName    REG_SZ    Vali-File-Decompressor.exe
    DisplayName       REG_SZ    Vali-File-Decompressor
    DisplayIcon       REG_SZ    "C:\Users\<usuario>\AppData\Local\Vali-File-Decompressor\Vali-File-Decompressor.exe"
    DisplayVersion    REG_SZ    0.2.0
    Publisher         REG_SZ    file
    InstallLocation   REG_SZ    "C:\Users\<usuario>\AppData\Local\Vali-File-Decompressor"
    UninstallString   REG_SZ    "C:\Users\<usuario>\AppData\Local\Vali-File-Decompressor\uninstall.exe"
HKEY_CURRENT_USER\Software\file\Vali-File-Decompressor
    (Predeterminado)  REG_SZ    C:\Users\<usuario>\AppData\Local\Vali-File-Decompressor
    Installer Language REG_SZ   1034
```

### Qué debe confirmar el usuario tras instalar Vali-PDF-Batcher (comandos literales)

En `cmd` (o PowerShell) con `reg`; no hace falta ser administrador:

1. Que existe la clave y cómo se llama exactamente:
   `reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall" /s /f "Vali-PDF-Batcher" /k`
2. Sus valores (comprobar que `InstallLocation` y `UninstallString` van entrecomillados y que `MainBinaryName` es `Vali-PDF-Batcher.exe`):
   `reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Vali-PDF-Batcher"`
3. Solo la carpeta de instalación:
   `reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Vali-PDF-Batcher" /v InstallLocation`
4. El fabricante deducido y su clave:
   `reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Vali-PDF-Batcher" /v Publisher`
   `reg query "HKCU\Software\pdf\Vali-PDF-Batcher"`
5. Que **no** se escribió también en HKLM (modo «usuario actual»):
   `reg query "HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall\Vali-PDF-Batcher"` (debe fallar con «no se pudo encontrar la clave»).
6. Que existe el ejecutable que indica el registro:
   `dir "%LOCALAPPDATA%\Vali-PDF-Batcher\Vali-PDF-Batcher.exe"`
7. Si alguna consulta no encuentra la clave, listar todas las que contengan «Vali» (PowerShell):
   `Get-ChildItem "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall" | Where-Object { $_.PSChildName -match 'Vali' } | ForEach-Object { $_.PSChildName }`

Qué anotar: el **nombre exacto** de la subclave (esperado `Vali-PDF-Batcher`), el valor literal de `InstallLocation` (con o sin comillas), `Publisher` y si `HKLM` quedó vacío. Si difiere de lo esperado, corregir el apéndice del descompresor y el §5.3 del spec E antes de cerrarlo.

### No verificado

No se ha ejecutado el instalador de Vali-PDF-Batcher (ni `pnpm tauri build`): lo anterior sobre **esta** aplicación sale de la plantilla de Tauri 2.13 y del contraste con la aplicación hermana, no de una instalación real. En concreto: el valor de `Publisher` / la clave `HKCU\Software\pdf\…` (deducidos); que `SHCTX` resuelva a HKCU en este modo (deducido de la plantilla; la hermana lo corrobora solo si su `installMode` también es `currentUser`, cuya configuración **no se leyó**); y que un instalador previo en otro modo (`both`) cambiaría el hive y la carpeta.
