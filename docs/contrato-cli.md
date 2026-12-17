# Contrato de línea de órdenes de Vali-PDF-Batcher

Estado: **vigente** desde el lote 5a (spec E, `spec interno`).
Implementación: `src-tauri/src/launch.rs` (separación y validación, puro), `src-tauri/src/lib.rs` (`take_launch_request`, `on_second_instance`, instancia única), `src/useLaunchRequest.ts` y `src/launch.ts` (qué hace la interfaz con lo recibido), `src/LaunchNotice.tsx` (aviso de PDFs en espera).
Este documento describe **solo el contrato de esta aplicación**. El cambio del lado del descompresor (botón «Unir los PDFs») es del otro proyecto y no se define aquí.

## 1. Garantías

1. **Cargar no es ejecutar.** Los argumentos solo **añaden documentos** a la lista de la ventana (y pueden proponer destino y perfil). Nunca inician una unión, nunca tocan los originales y nunca crean carpetas. La persona revisa y pulsa «Unir».
2. **Entrada no confiable.** Todo argumento se valida en el motor (Rust) antes de llegar a la interfaz. No pasa por ningún intérprete de órdenes (shell), no se expanden comodines y no hay opciones de contraseña.
3. **Una sola ventana.** Si la aplicación ya está abierta en la misma sesión de Windows, una nueva ejecución le entrega sus argumentos, la trae al frente y termina.
4. **Se añade, nunca se reemplaza.** Con documentos ya cargados, lo recibido se suma (sin duplicados), igual que al arrastrar.

## 2. Sintaxis

```
Vali-PDF-Batcher.exe [opciones] [--] [ruta ...]
```

| Elemento | Efecto |
|---|---|
| `ruta` | Archivo PDF o carpeta, con ruta **absoluta y local** (`C:\…`). Las carpetas se recorren según el ajuste «Incluir subcarpetas» (sin seguir enlaces simbólicos dentro de ellas). Un archivo entra solo si es PDF **por su contenido** (firma `%PDF-`), no por su extensión. |
| `--dest <carpeta>` o `--dest=<carpeta>` | Propone «Guardar en». Se aplica si aún no hay destino elegido **o** si la lista estaba vacía; si no, se ignora con aviso. Debe ser una carpeta local existente o que se pueda crear dentro de una carpeta existente. Validarla no crea nada (la crea la unión). |
| `--profile <nombre>` o `--profile=<nombre>` | Aplica el perfil con ese nombre (sin distinguir mayúsculas, acentos ni espacios de los extremos; también «Predeterminado»). Solo si la lista estaba vacía **y** las reglas del panel no tienen cambios sin guardar; si no, se ignora con aviso. Si no existe, aviso «No existe el perfil…». |
| `--` | Fin de opciones: todo lo que sigue es ruta, aunque empiece por `-`. **Recomendado siempre** al lanzar desde otra herramienta. |

Detalles normativos:

- Los nombres de opción no distinguen mayúsculas (`--DEST` = `--dest`). Si una opción se repite, cuenta **la última**.
- Una opción sin valor (`--dest` al final, `--dest=` o `--dest --profile x`) se ignora con el aviso «A la opción --dest le falta su valor»; el argumento siguiente que empieza por `--` **no** se toma como valor.
- Cualquier otra opción (`--run`, `--password=…`, `-x`, `-`) se ignora con «Opción no reconocida: --run». Del texto `--password=valor` solo se conserva y se muestra el **nombre** (`--password`); el valor no aparece en avisos, ajustes, historial, reportes ni registros.
- Windows convierte `"C:\Mi carpeta\"` en `C:\Mi carpeta"` (la barra final escapa la comilla); la aplicación quita esa comilla final para que la carpeta funcione igual.
- Sin argumentos, la aplicación arranca como siempre.

## 3. Qué se ignora y por qué

Cada ruta pasa, en este orden, por (spec E §4):

| Paso | Rechazo | Motivo que ve la persona |
|---|---|---|
| Texto | No es Unicode válido, contiene caracteres de control o saltos de línea, o supera 32 767 caracteres | «tienen un nombre no válido» |
| Estructura (sin tocar el disco) | `\\servidor\…`, `//…`, `\\.\…`, `\\?\UNC\…`, `\\?\Volume{…}`, `\\?\GLOBALROOT\…`, URL (`algo://`), nombres de dispositivo (`CON`, `NUL`, `COM1`…) | «son de red o dispositivos» |
| Estructura | Relativa (`a.pdf`, `.\a.pdf`, `C:a.pdf`, `\sin\unidad.pdf`): el directorio de trabajo de quien lanza no es de fiar | «no son absolutas» |
| Estructura | Flujo alternativo de NTFS (`a.pdf:flujo`) | «tienen un nombre no válido» |
| Disco | No existe (también comodines como `*.pdf`, que no se expanden, y enlaces rotos) | «no existen» |
| Disco | Unidad de red asignada (`Z:` que apunta a un recurso compartido) | «son de red o dispositivos» |
| Enlaces | Enlace simbólico o *junction* (propio o de una carpeta padre) que lleva a la red | «son enlaces fuera de lo elegido» |
| Tipo | Archivo que no es PDF por su contenido | «no son PDF» |
| Cantidad | Más de 5 000 rutas por entrega, o más de 32 000 caracteres de línea | «hay demasiadas» |

Las rutas aceptadas se pasan a su **forma canónica** (un enlace o *junction* a una carpeta local entra como la carpeta real). Las rutas repetidas (misma ruta sin distinguir mayúsculas ni el tipo de barra) entran una vez. Tras recorrer las carpetas, una entrega admite como mucho **20 000 PDF**; el resto se ignora con aviso.

Todo lo ignorado se resume en **un único aviso** con el total y los motivos («Se ignoraron 5 rutas: no existen, son de red o dispositivos, no son absolutas y no son PDF.»). Lo válido del mismo comando entra igual.

## 4. Instancia ya abierta

- La segunda ejecución detecta la primera (mutex con nombre de la sesión de Windows, identificador `vali.pdf.batcher`), le envía sus argumentos (`WM_COPYDATA`), le cede el permiso de pasar al frente y **termina**. No abre ventana.
- La primera ventana sale al frente aunque estuviera **minimizada u oculta en la bandeja**.
- Varias ejecuciones seguidas (p. ej. «Abrir con» sobre 300 archivos, que Windows lanza como 300 procesos) se **juntan**: la entrega se hace cuando pasan 300 ms sin ejecuciones nuevas, o como mucho 3 s después de la primera. Probado (e2e `lanzamiento-argumentos`): 100 ejecuciones lanzadas en 1,23 s producen una sola entrega (la interfaz recoge a los 1,69 s). Si las ejecuciones siguen llegando sin pausa (un «Abrir con» masivo lento), entra lo recibido cada 3 s y el aviso «Se añadieron N PDFs…» se actualiza con el total en vez de repetirse.
- Lo que la interfaz hace con lo recibido depende de su estado:

| Estado | Comportamiento |
|---|---|
| Lista vacía | Se cargan; `--dest` y `--profile` se aplican (perfil primero, destino después). |
| Lista con documentos | Se **añaden** (sin duplicados); `--dest` solo si no hay destino; `--profile` se ignora con aviso. |
| Unión en curso | Los documentos **esperan**: aviso «Hay N PDFs nuevos recibidos de otra aplicación. Se podrán añadir cuando termine la unión en curso.» Nunca entran a mitad de una corrida. |
| Resultado a la vista | Aviso con el botón «Añadirlos», que los carga en un **lote nuevo**; también se pueden descartar. |
| Otra pantalla (Historial, Ajustes…) | Se vuelve a la pantalla de lotes y se añaden. |
| Arranque en frío con documentos | La bienvenida de primera vez no aparece (sin marcarla como vista). |

Una entrega **sin documentos** (solo `--dest`/`--profile`) se decide al momento, también durante una unión.

## 5. Códigos de salida

| Ejecución | Código |
|---|---|
| Primera instancia (abre la ventana) | `0` al cerrar la aplicación con normalidad. |
| Segunda instancia (entrega a la ventana abierta) | `0` **siempre**, también si la primera no contestó en 10 s (el plugin solo lo anota en su registro). |

No hay códigos de error por argumentos inválidos: un argumento inválido **nunca impide arrancar**; se ignora con aviso en la ventana. Quien lanza la aplicación no puede saber por el código si las rutas entraron: lo ve la persona en la ventana. No hay salida por consola (aplicación de ventana, sin `--help` ni `--version`).

## 6. Cómo encadenar desde otra herramienta

1. **Localizar el ejecutable** sin buscar en `PATH` ni en Descargas: instalación por usuario (NSIS) en `%LOCALAPPDATA%\Vali-PDF-Batcher\Vali-PDF-Batcher.exe`, o el valor `InstallLocation` de la clave de desinstalación de `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\` que corresponda al producto (verificar el nombre exacto de la clave con el instalador real: tarea E-V1 de la spec).
2. **Lanzarlo sin shell** y sin esperar, con `--` antes de las rutas, cada ruta como **un argumento aparte** y **absoluta**:

   ```rust
   std::process::Command::new(exe).arg("--").arg(carpeta_resultado).current_dir(exe.parent().unwrap()).spawn()?;
   ```

   En PowerShell: `Start-Process -FilePath $exe -ArgumentList @('--', '"C:\Extraídos\Lote 12"')` (las comillas son necesarias si la ruta tiene espacios).
   En `cmd`: `start "" "%LOCALAPPDATA%\Vali-PDF-Batcher\Vali-PDF-Batcher.exe" -- "C:\Extraídos\Lote 12"`.
3. Pasar una **carpeta** es preferible a cientos de archivos: se recorre con sus subcarpetas (según el ajuste) y evita el tope de línea de Windows.
4. No pasar contraseñas ni esperar que la unión empiece sola: no existe tal opción.
5. Compatibilidad: una versión anterior a este contrato abre la ventana sin cargar las rutas; no daña nada.

Ejemplos:

```
Vali-PDF-Batcher.exe "C:\Facturas\enero.pdf" "C:\Facturas\febrero.pdf"
Vali-PDF-Batcher.exe --dest "D:\Unidos" --profile Facturas -- "C:\Extraídos\Lote 12"
Vali-PDF-Batcher.exe -- "C:\Datos\-raro.pdf"
```

## 7. «Abrir con» del Explorador

Windows ejecuta `Vali-PDF-Batcher.exe "C:\ruta\archivo.pdf"` (una ejecución por archivo seleccionado): entra por el mismo camino y se agrupa como en §4. La aplicación **no** se registra como visor predeterminado ni declara asociaciones de archivo (decisión E3); se elige con «Abrir con» → «Elegir otra aplicación».

## 8. Seguridad

- El permiso de la ventana (`src-tauri/capabilities/default.json`) no cambia: el plugin de instancia única no expone comandos a la interfaz, y no se añaden `cli:*` ni `shell:*`.
- La interfaz no recibe los argumentos en bruto: recoge con `take_launch_request` (un solo consumo) lo ya validado; el evento `launch-request` no lleva datos.
- La validación del motor sigue aplicándose después en `expand_paths`, `analyze_pdfs` y `start_merge`: una interfaz comprometida no salta la defensa.
- Solo en el binario de **depuración**, la variable `VALI_E2E_NO_SINGLE` desactiva la instancia única para las pruebas automáticas; en la versión publicada se ignora.
