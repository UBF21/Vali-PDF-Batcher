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

## 7. Cierre del MVP (lote E): pasos solo humanos

Estos puntos no se pueden comprobar desde la automatización (sin Bitdefender, sin diálogos nativos reales, sin Explorador real, sin instalador firmado). Cada uno indica qué esperar.

### 7.1 Bitdefender sobre el instalador (spec §14 y §17, riesgo del antivirus)
- [ ] Compilar con `pnpm tauri build` y copiar `src-tauri/target/release/bundle/nsis/Vali-PDF-Batcher_0.1.0_x64-setup.exe` a una máquina con Bitdefender activo.
- [ ] Analizar el instalador con Bitdefender (botón derecho, «Analizar con Bitdefender»): esperado, sin detecciones.
- [ ] Instalar, abrir la app y unir un lote de 3 PDFs: esperado, sin bloqueos de `qpdf.exe` ni `pdfium.dll` y sin avisos de comportamiento sospechoso. Anotar versión de Bitdefender y firma de definiciones.
- [ ] Si hay una detección, anotar el nombre y probar enviar el archivo como falso positivo.

### 7.2 Explorador real con el archivo seleccionado (spec §5.20 «Abrir ubicación»)
- [ ] En una fila, pulsar el icono de carpeta «Abrir ubicación»: se abre el Explorador de Windows con ese PDF resaltado.
- [ ] Hacerlo con una ruta con tildes, espacios y `&`: el resaltado sigue funcionando.
- [ ] Con el documento ya borrado: la app avisa y no abre nada raro.
- [ ] En el resumen final, «Abrir carpeta» abre la carpeta de salida y «Reporte» guarda la copia donde se elija.

### 7.3 Diálogos nativos de Windows
- [ ] «Añadir PDFs» abre el selector nativo con filtro de PDF y permite elegir varios; al cancelar no pasa nada.
- [ ] «Añadir una carpeta» y «Guardar en» abren el selector de carpetas; la ruta elegida aparece en el campo.
- [ ] «Reporte» (guardar como) propone un nombre `.csv`; sobrescribir pide confirmación de Windows.
- [ ] Con la ventana en un monitor con escala 125 % o 150 %: los diálogos aparecen sobre la ventana y no detrás.
- [ ] Soltar desde el Explorador (arrastrar PDFs y una carpeta) sobre la ventana: se agregan; con Ctrl+V tras copiar archivos en el Explorador (Ctrl+C) la aplicación solo toma rutas en texto, no archivos copiados: anotar si esto es aceptable.

### 7.4 Instalador NSIS y firma (spec §16.2)
- [ ] Instalar para el usuario actual (sin pedir administrador) y ejecutar desde el menú Inicio.
- [ ] Abrir la app desde la carpeta instalada: los motores cargan desde ahí y se une un lote.
- [ ] Verificar la firma: botón derecho en el instalador, Propiedades, Firmas digitales. Mientras no haya certificado, SmartScreen mostrará «Editor desconocido»: es lo esperado hoy y queda como riesgo del spec.
- [ ] Desinstalar desde «Aplicaciones»: se quita la carpeta de la aplicación; los datos en `%APPDATA%\vali.pdf.batcher` (ajustes, perfiles, historial, caché de miniaturas) se conservan o se borran según se decida; anotar lo observado.
- [ ] Actualizar instalando una versión nueva encima: los ajustes y el historial se conservan.

### 7.5 Cierre de la aplicación y notificaciones (lote F: implementados; el e2e no ve el sistema operativo)
- [ ] Cerrar con la X de la barra de título durante una unión: aparece «¿Cerrar durante la unión?». «Seguir uniendo» deja todo como está; «Cancelar y cerrar» cancela, espera al lote en curso y cierra. Comprobar en la carpeta de destino que no queda ningún `.part` y que los lotes ya sellados están.
- [ ] Cerrar con Alt+F4 y desde el menú del icono de la barra de tareas durante una unión: la misma pregunta.
- [ ] Con Windows en modo «No molestar» o con las notificaciones de la app desactivadas en Configuración de Windows: la unión termina igual y no hay error en la app.
- [ ] Iniciar una unión de varios lotes y cambiar a otra aplicación (la ventana pierde el foco): al terminar, Windows muestra una notificación «Unión terminada» con el número de lotes. Con la ventana en primer plano al terminar, no aparece. En «Ajustes» (Ctrl+5), desactivar «Notificar al terminar una unión»: ya no aparece aunque la ventana esté en segundo plano. (El e2e `ajustes` prueba la decisión con el módulo sustituido; `notificacion-real` envía el aviso real y comprueba que el servicio de notificaciones de Windows lo recibe, atribuido a PowerShell con el binario de depuración. Esto lo ve una persona solo con la app instalada: el instalador NSIS asigna a los accesos directos el AppUserModelID `vali.pdf.batcher`, así que el banner debe llevar el nombre y el icono de Vali-PDF-Batcher y no los de PowerShell. Para repetirlo automáticamente tras instalar: `$env:E2E_EXE="%LOCALAPPDATA%Vali-PDF-BatcherVali-PDF-Batcher.exe"; node --test e2e/notificacion-real.e2e.mjs`.)
- [ ] Minimizada la ventana, la notificación también aparece (la ventana minimizada no tiene el foco).

### 7.6 OneDrive «solo en la nube» (spec §13)
- [ ] En una carpeta sincronizada con OneDrive, con «Archivos a petición» activo, liberar espacio de un PDF (clic derecho, «Liberar espacio»; icono de nube). Añadir la carpeta a la app: el PDF aparece como pendiente «Solo en la nube · no se unirá», sale el aviso «solo en la nube (OneDrive)» sobre la lista y OneDrive NO lo descarga (el icono sigue siendo una nube). El resto de los PDFs se une normalmente.
- [ ] Clic derecho en ese PDF, «Mantener siempre en este dispositivo»; esperar a que se descargue; quitar la fila y volver a añadir el archivo: ahora se analiza y se une.
- [ ] Con la lista ya cargada (todos locales), liberar el espacio de uno justo antes de pulsar «Unir»: ese archivo queda fuera del lote con el aviso «está ahora solo en la nube» y no se descarga.
- [ ] Anotar si el atributo que OneDrive pone en tu versión de Windows (RECALL_ON_DATA_ACCESS) llega a la app. Ya automatizado con OneDrive real (demostrado en la máquina de desarrollo con la cuenta sincronizando): con OneDrive ya sincronizando, `$env:E2E_ONEDRIVE="1"; node --test e2e/nube-onedrive.e2e.mjs` (sube PDFs sintéticos a `OneDrive\vali-pdf-batcher-prueba-nube`, los libera, comprueba atributos RECALL, la app y la hidratación real, y la borra). Sin OneDrive, el e2e `nube-real` y el test Rust `cloud_placeholders` usan marcadores de posición reales de la API de archivos en la nube de Windows (la misma que OneDrive) creados por un proveedor de pruebas, y `nube`, el atributo `attrib +O`. Paso manual exacto para OneDrive: iniciar sesión en OneDrive, crear `OneDriveprueba-vali`, copiar 3 PDFs, clic derecho en uno, «Liberar espacio» (o `attrib +U -P` en el PDF), esperar al icono de nube, y ejecutar `Get-Item <pdf> | % { [int]$_.Attributes }` (debe incluir 0x400000), después arrastrar la carpeta a la app.

### 7.7 Subcarpetas, Ajustes y fluidez (lote F)
- [ ] «Ajustes» (Ctrl+5): el tema, «Incluir subcarpetas», «Notificar al terminar», el límite del historial y «Ver la bienvenida» responden y se recuerdan al reabrir la aplicación.
- [ ] Con «Incluir subcarpetas» apagado, soltar una carpeta con subcarpetas desde el Explorador carga solo los PDF de su primer nivel.
- [ ] Con 500 PDFs cargados (carpeta grande), desplazar la lista con la rueda del ratón y con la barra: debe verse fluido (objetivo del spec: 60 fps). El e2e `rendimiento-lista` ya mide el build de producción (`target/release`, 60,0 fps, p95 ≤ 17,2 ms con 500 filas); aquí solo falta la impresión humana con la app instalada.

### 7.8 Idioma, Deshacer y re-corte por peso
- [ ] «Ajustes» (Ctrl+5): «Idioma de la aplicación» ofrece Automático, Español y English; el cambio se aplica al instante y se recuerda al reabrir. Con Automático y Windows en inglés, la app arranca en inglés.
- [ ] Quitar varios documentos (o «Quitar duplicados»): aparece el aviso con «Deshacer» durante 10 s; Ctrl+Z (fuera de un campo de texto) devuelve los documentos a su lugar. Al empezar una unión el aviso se cierra.
- [ ] Con un límite de peso ajustado para que un lote real lo supere (por ejemplo 8 MB con facturas de ~1 MB), unir: el lote se re-corta (Lote 3 → 3 y 3b), el resultado sigue siendo «Todo unido correctamente», la tarjeta dice «Re-cortado por peso» y el CSV lleva `3b`. Apagar «Re-cortar por peso real» en Límites › Más opciones: queda un solo lote que pesa de más, con aviso. (Automatizado: e2e `recorte-peso` y `cargo test --test e2e_real recut_real`; aquí solo falta la impresión humana.)

- [ ] **Idioma completo (humano)**: con «English» recorrer Lotes (lista y miniaturas, menú contextual, duplicados), Reglas (4 secciones), Uniendo, Resultado, Visor, Perfiles, Historial, Ajustes, Ayuda (todos los temas) y la bienvenida, en claro y oscuro: ninguna frase en español, nada cortado ni desbordado, inglés natural. Unir y abrir `Reporte_*.csv` en Excel en inglés (coma como separador) y `Resumen_*.csv`; con una ventana sin foco, el aviso de Windows sale en inglés («Merge finished»). Con Windows en francés y «Automático», la app abre en español. Anotar la impresión de un hablante nativo de inglés sobre el tono. (Automatizado: e2e `idioma-completo` —incluida la hoja índice «Contents» leída del PDF—, e2e `notificacion-real` en español e inglés, `i18nAppEn.spec`, `toyLocale.spec`; revisión visual en Chrome de los modos demo y del visor en ambos idiomas hecha; falta la lectura humana del tono y el aviso de la app instalada.) Comprobar también que la primera apertura de la Ayuda y el primer cambio a English no muestran una pantalla vacía perceptible (la ayuda y el catálogo inglés se descargan bajo demanda).

### 7.9b Confirmación de «Sobrescribir» y objetivo táctil (lote 0)
- [ ] Elegir «Sobrescribir» en Reglas > Salida, con una carpeta de destino que ya tenga un `Lote_001_pN.pdf` de verdad: al pulsar Unir aparece «¿Sobrescribir archivos existentes?» con el nombre del archivo y el aviso «no se puede deshacer»; el foco está en «Cancelar» (con Narrador/NVDA se lee el título, el aviso y la lista «Archivos que se sobrescribirán»). Cancelar y Esc dejan el archivo intacto (comprobar fecha y tamaño en el Explorador); «Sobrescribir» lo reemplaza. (Automatizado: e2e `sobrescribir`; falta la impresión humana del lector de pantalla.)
- [ ] Objetivo táctil: en una pantalla táctil o con zoom del 150 %, todos los botones, casillas, interruptores y cabeceras de sección se pulsan sin fallar. (Automatizado: e2e `touch-targets` mide 40 px en 27 pantallas y estados —incluidos reglas con «Más opciones», asas del orden manual, menú lateral expandido y en panel, detalles del documento, perfil guardado y carpeta vigilada con su indicador—, en claro y oscuro, a 1200×780 y 720×560: 7 124 controles, 0 por debajo de 40 px. Mide todos los roles de control y todo lo que se alcanza con el tabulador; falta la prueba con el dedo.)

### 7.9 Rejilla virtual, menú contextual y duplicados en bloque
- [ ] Vista Miniaturas con cientos de PDFs (carpeta grande): desplazar con la rueda y con la barra debe verse fluido, sin parpadeos de tarjetas. Inicio/Fin y las flechas (arriba, abajo, izquierda, derecha) mueven el foco por la rejilla; Tab entra y sale de ella con una sola parada. Cambiar a Lista y volver conserva por dónde ibas. (Automatizado: e2e `rejilla-virtual` y `rendimiento-rejilla` en el exe de producción; aquí solo falta la impresión humana.)
- [ ] Clic derecho sobre una fila, una tarjeta, el chip de un lote, el encabezado de pendientes y un lote generado en el resultado: aparece el menú de la aplicación (no el de WebView2: Recargar, Inspeccionar…). Fuera de esas zonas, en el exe instalado, el clic derecho no abre nada; sobre un campo de texto sí abre Cortar, Copiar y Pegar. Con el teclado: tecla Menú y Mayús+F10 sobre la fila enfocada; Esc devuelve el foco a la fila.
- [ ] **Lector de pantalla** (Narrador o NVDA): al enfocar una fila se anuncia que tiene menú; al abrirlo se leen sus entradas, las deshabilitadas como no disponibles con su motivo («requiere orden manual») y la entrada destructiva «Quitar de la lista». Al elegir «Copiar ruta» se anuncia el aviso «Ruta copiada». Anotar lo observado: no es posible verlo en el e2e.
- [ ] «Abrir PDF» abre el archivo con el lector predeterminado de Windows y «Mostrar en el Explorador» abre el Explorador con el archivo seleccionado (el e2e solo intercepta las llamadas al plugin). Con un archivo en una carpeta de red (`\servidor\recurso`) o en OneDrive solo en la nube, la app avisa en lugar de abrir.
- [ ] Apertura segura: con la app instalada, «Abrir PDF» abre un PDF real con el lector predeterminado, «Mostrar en el Explorador» selecciona el archivo y «Abrir carpeta» abre la carpeta. La interfaz no tiene permisos del plugin `opener` (solo los comandos propios `open_document`, `open_folder` y `reveal_in_folder`, que validan antes); un archivo que ya no existe muestra el error sin abrir nada.
- [ ] «Revisar duplicados» (Ctrl+Mayús+D o el botón del aviso): el panel muestra un grupo por conjunto de copias; cambiar el criterio (más antiguo, más reciente, de la carpeta, conservar todos) mueve la marca de «se conserva» en cada grupo; elegir a mano otro miembro manda sobre el criterio; confirmar quita de la lista (nunca del disco) y «Deshacer» durante 10 s, o Ctrl+Z, devuelve todo en su sitio. Comprobar a ojo en tema claro y oscuro y con la ventana pequeña que el panel no desborda.

### 7.10 Archivos en uso, enlaces, rutas largas, espacio en disco y pausa por tramos (lote 1)
- [ ] **Espacio en disco real (VHD pequeño)**: crear un disco virtual de ~100 MB (Administración de discos > Acción > Crear VHD > tamaño 100 MB, dinámico, inicializar, formatear NTFS, letra libre p. ej. `V:`). Poner de destino `V:\salida` y unir PDFs que sumen unos 80 MB: antes de empezar sale «No hay espacio suficiente en el disco» con lo que se necesita y lo que queda, y «Unir de todos modos»; con menos del 5 % libre solo hay «Cancelar». Forzar «Unir de todos modos»: el primer lote que no cabe falla con ese motivo, los lotes ya sellados se conservan, no queda ningún `.part` ni carpeta vacía, y los originales no se tocan. Anotar si la estimación fue razonable (no lo automatiza el e2e: allí se usa un volumen imaginario con `VALI_E2E_FREE_BYTES`, solo en la compilación de depuración). Desmontar el VHD al terminar.
- [ ] **Archivo en uso**: abrir un PDF en un lector que lo bloquee (o retenerlo con PowerShell: `$f=[IO.File]::Open('C:\ruta\a.pdf','Open','Read','None')`) y soltarlo en la app: queda «En uso · no se unirá» con el aviso y el botón «Reintentar lectura»; al cerrarlo y pulsar el botón se une. Si se bloquea DESPUÉS de analizar y se pulsa Unir, el lote falla con «el archivo está en uso por otro programa», sin `.part`, y «Reintentar lotes fallidos» lo une al soltarlo. Con el antivirus activo, anotar si alguna lectura da «En uso» sin motivo (los reintentos duran ~1,5 s).
- [ ] **Enlaces**: crear una junction (`mklink /J C:\prueba\atajo D:\otra`) y un enlace simbólico dentro de una carpeta con PDFs; soltar la carpeta: los enlaces no se recorren y sale «Se omitió 1 enlace simbólico…». Elegir como destino una junction a una carpeta local: se escribe en la carpeta real. Un destino que sea un enlace hacia `\\servidor\recurso` se rechaza.
- [ ] **Rutas largas**: con un destino de ~150 caracteres y una plantilla de nombre de ~120, el archivo sale con `~xxxxxxxx` y el resultado y el reporte lo indican (columna `nombres_acortados` en el resumen); con un destino de más de ~230 caracteres la unión falla en el acto, sin escribir nada, con «La carpeta de destino es demasiado larga…».
- [ ] **Pausa por tramos**: unir un lote de más de 150 páginas (o 64 MB de originales) y pulsar «Pausar»: la interfaz dice «Pausando…» y, al terminar el tramo en curso, «En pausa»; «Reanudar» continúa y el PDF final tiene todas las páginas; en la carpeta de destino no queda ningún `.part` ni `.part.tN`. Cancelar en pausa también los borra. Con originales cifrados, comprobar que los intermedios desaparecen siempre (contienen el texto ya descifrado).

### 7.11 Optimizar relleno y dividir documentos (lote 2)
- [ ] **Optimizar relleno**: con 4 PDFs de 30, 30, 15 y 20 páginas y límite de 50, encender «Optimizar relleno» (Reglas > Orden): el de 15 sube al lote 1 (45 págs), lleva la flecha «Adelantado desde la posición 3», la cabecera del lote dice «· 1 adelantado» y la franja inferior «Relleno optimizado: a % → b %». Unir y abrir `Reporte_*.csv`: `orden_original` conserva la posición original y la nota dice «adelantado desde #3». Elegir orden «Manual»: el interruptor queda deshabilitado con su explicación. Con el interruptor apagado el plan es el de siempre. (Automatizado: e2e `optimizar-relleno`, `cargo test --test e2e_real fill_real`; falta la impresión humana.)
- [ ] **Dividir**: con un PDF de 120 páginas y límite de 50, encender «Dividir los documentos que exceden»: la primera vez aparece la confirmación (una sola vez); la lista muestra 3 piezas («Pieza 2/3 · págs 41–80 de 120») y quitar una pieza quita el documento completo. Con «Moverlos»: tras unir, el original se mueve a «Procesados» solo si los tres lotes se sellaron; con un lote fallido (p. ej. bloquear la carpeta de destino a mitad) el original NO se mueve y el reporte dice «no se movió: faltan piezas». Abrir cada PDF unido y comprobar a ojo que las páginas de cada pieza son las de su rango y los marcadores de la pieza apuntan bien. (Automatizado: e2e `dividir`, `cargo test --test e2e_real split_real`; falta el ojo humano y probar con facturas escaneadas muy pesadas.)

### 7.12 Bandeja del sistema (opcional): pasos solo humanos
Automatizado (e2e `bandeja`, `cargo test tray`): el ajuste existe y viene apagado, se guarda, Rust crea y quita el icono, la X oculta la ventana (la app sigue viva) o cierra según el ajuste, «Abrir» y «Salir» (mismas funciones que el menú) restauran la ventana o preguntan con una unión en curso, y los textos del menú y el tooltip siguen al idioma. NO automatizable: el clic real sobre el icono de la bandeja de Windows.
- [ ] **Icono y tooltip**: en Ajustes > «Bandeja del sistema» encender «Mantener en la bandeja al cerrar»: aparece el icono de la app junto al reloj (puede estar en los iconos ocultos, la flecha ^); al pasar el ratón, el tooltip dice «Vali-PDF-Batcher». Apagar el ajuste: el icono desaparece.
- [ ] **Clic izquierdo**: con el ajuste encendido, pulsar la X de la barra de título: la ventana desaparece y la app NO sale del Administrador de tareas. Un clic izquierdo sobre el icono la muestra y la deja con el foco; también si estaba minimizada.
- [ ] **Menú (clic derecho)**: muestra «Abrir» y «Salir» en el idioma de la app; cambiar el idioma en Ajustes (con la ventana abierta) y comprobar que el menú pasa a «Open» / «Quit». «Abrir» muestra la ventana.
- [ ] **«Salir» sin unión**: cierra la app y el icono desaparece de la bandeja (sin icono fantasma al pasar el ratón por encima).
- [ ] **«Salir» con una unión en curso**: iniciar una unión grande, pulsar la X (la ventana se oculta y la unión sigue; si termina oculta llega la notificación de Windows), elegir «Salir» en el menú del icono: la ventana reaparece con la pregunta «¿Cerrar durante la unión?». «Seguir uniendo» la deja trabajando; «Cancelar y cerrar» conserva los lotes sellados, no deja `.part` y cierra la app con su icono.
- [ ] **Con el ajuste apagado (por defecto)**: la X cierra la app como siempre y no hay icono en ningún momento. Reiniciar la app con el ajuste encendido: el icono vuelve a aparecer al cargar.
- [ ] Anotar si Windows 11 agrupa el icono en los iconos ocultos por defecto y si el antivirus protesta por el icono de bandeja (no se esperan avisos).

### 7.5 Páginas en blanco (spec C): pasos solo humanos
- [ ] Con un PDF escaneado real de una sola cara con hojas vacías: en «Reglas > Extras > Páginas en blanco» elegir «Omitirlas en la unión»; esperado: aparece «Revisar páginas en blanco (N)» y, al abrir la hoja, cada hoja vacía sale marcada con su miniatura y «En blanco».
- [ ] Comprobar que una hoja con solo un sello, una firma o una nota a mano sale como «Casi en blanco» y NO viene marcada; con «Estricta» y «Permisiva» el conjunto detectado cambia en el sentido esperado.
- [ ] Confirmar en la hoja y unir: abrir el PDF resultante en el visor de siempre y comprobar que faltan exactamente las hojas marcadas; el CSV lleva la columna `paginas_omitidas` (por ejemplo `2;5`).
- [ ] Con un PDF protegido con contraseña ya desbloqueado en la sesión: la hoja muestra sus miniaturas y la unión respeta lo marcado.
- [ ] Con «Solo marcarlas»: el resultado conserva todas las páginas y la nota del reporte dice cuántas se detectaron.

### 7.13 Cifrado de salida y verificación completa (lote 3a)
Automatizado (e2e `cifrado-salida` y `verificacion`, `cargo test --test cifrado_verificacion_real`): AES-256 con qpdf real, el PDF no abre sin clave, la clave no aparece en ningún archivo de datos, niveles de verificación, insignias y columna del reporte. NO automatizable: abrir el resultado en lectores reales.
- [ ] **PDF cifrado abierto en Adobe Acrobat/Reader**: activar «Cifrar los lotes» (Reglas > Extras), unir con la contraseña de pruebas del equipo y abrir el PDF en Adobe: pide la contraseña, abre con ella, los marcadores están y, en «Propiedades > Seguridad», dice «AES de 256 bits». Probar con una contraseña con acentos y con un espacio.
- [ ] **PDF cifrado abierto en Edge (y Chrome)**: lo mismo: pide contraseña, abre con la correcta y rechaza una errónea.
- [ ] **Permisos**: unir con «Imprimir» apagado y comprobar en Adobe que imprimir está deshabilitado; con «Copiar texto» apagado, que no deja copiar. Unir solo con la contraseña de permisos: abre sin contraseña pero con esas restricciones.
- [ ] **Sin rastro de la contraseña**: tras unir, abrir con un editor de texto `%APPDATA%ali.pdf.batchersettings.json`, `history.json` y `profiles.json` y los CSV del destino: ninguna contiene la contraseña. Guardar un perfil con «Cifrar los lotes» encendido, aplicarlo y comprobar que al unir se vuelve a pedir la contraseña.
- [ ] **Verificación**: elegir «Completa» (Reglas > Salida) y unir un lote con facturas reales (idealmente un escaneado pesado): sale la insignia «Verificado (completo)» y el CSV lleva la columna `verificacion`. Anotar cuánto tarda de más por lote (la estimación de la ayuda es ~2 s en estándar y ~8 s en completa).
- [ ] **Daño real**: copiar un lote sellado, truncarlo a mano y comprobar con `qpdf --check` que falla (lo que la verificación detectaría); anotar si algún lector abre un PDF que la verificación daría por dañado.

### 7.14 Tamaño de página (lote 3b, spec F): pasos solo humanos
Automatizado (e2e `normalizar-tamano`, `cargo test --test normalizar_real --test normalizar_destinos_real --test normalizar_capas_ap_real --test normalizar_medidas_real`): tamaños exactos con qpdf real, enlaces, marcadores y destinos con nombre de todos los tipos (`/FitH`, `/FitV`, `/FitR`…), capas opcionales, apariencias de anotaciones en páginas giradas, XFA sintético, «Rellenar», «Forzar vertical», hoja índice con el tamaño elegido, cifrado y normalizado a la vez, apagado sin cambios, peso y tiempo con facturas reales y cancelación con un qpdf real. NO automatizable: cómo lo muestran otros lectores, y las firmas y XFA REALES.
- [ ] **Abrir la salida en Adobe Acrobat/Reader**: unir un lote mixto (A4, Carta, apaisada, una con rotación) con «Tamaño de página» en A4 y abrirlo: todas las páginas encajan, el texto se puede seleccionar, los enlaces se pulsan y llevan a su sitio, los marcadores saltan a la página correcta. En «Propiedades > Descripción» comprobar el tamaño de cada página.
- [ ] **Abrir en Edge (y Chrome)**: lo mismo; comprobar además que una página apaisada no sale girada ni cortada.
- [ ] **«Rellenar»**: con una Carta sobre A4, ver que cubre la hoja y que solo se recorta el borde de la otra dimensión (nada de franjas en blanco).
- [ ] **Formularios, firmas y XFA reales**: unir un PDF con campos de formulario rellenables y comprobar que siguen editables y en su sitio tras normalizar. Una firma digital ya se pierde al unir (R2 del spec madre); confirmar que el aviso sigue igual. Con un formulario XFA REAL (p. ej. de un organismo público) anotar qué queda: la unión descarta el XFA y deja los campos AcroForm de respaldo (comprobado solo con un XFA sintético).
- [ ] **Capas opcionales**: con un PDF que tenga una capa oculta por defecto, comprobar si tras unir aparece (hallazgo conocido: la unión descarta `/OCProperties`) y anotarlo.
- [ ] **PDF real pesado**: normalizar un lote con un escaneo grande (>100 MB) y anotar el tiempo de más y el peso final (esperado: unos 190 a 220 bytes por página tratada).
- [ ] **Con el cifrado de salida**: unir con «Cifrar los lotes» encendido y normalizar; abrir en Adobe con la contraseña de pruebas y comprobar que sigue cifrado (AES de 256 bits) y con el tamaño pedido.

### 7.15 Arrastre de filas del orden manual (lote 4, spec I P1): pasos solo humanos
Automatizado (vitest `useRowDrag`, `LotListDrag`, `LotGridDrag`, `memoryStore`; e2e `orden-arrastre` con el ratón real, 500 documentos, piezas del modo dividir y orden recordado tras recargar). NO automatizable: lo que dice un lector de pantalla y el dedo sobre una pantalla táctil.
- [ ] **Lector de pantalla (Narrador de Windows o NVDA)**: con el orden «Manual» y varios documentos, ir con Tab hasta el asa de una fila (se anuncia «Arrastrar para reordenar «nombre», elemento arrastrable, botón»). Pulsar Espacio: debe decir ««nombre» levantado. Usa las flechas para moverlo y Espacio para soltarlo». Con cada flecha ↑/↓ debe decir «movido a la posición N de M» (sin repetirse ni cortarse); Espacio o Intro suelta y vuelve a leer la posición; Esc dice «Movimiento cancelado.». Comprobar que tras soltar el foco queda en la fila movida y que el resto de la lista sigue leyéndose bien.
- [ ] **Lector de pantalla con selección múltiple**: marcar dos documentos, levantar uno con Espacio y comprobar que se mueven juntos (el anuncio nombra el primero del bloque).
- [ ] **Táctil (pantalla táctil real)**: con el dedo, arrastrar el asa de una fila hacia otra: la lista no debe desplazarse por debajo del dedo mientras se arrastra (el asa lleva `touch-action: none`), la línea carmesí marca dónde caerá y, al levantar el dedo, la fila queda ahí. Acercar el dedo al borde superior o inferior de la lista larga: debe desplazarla sola. Desplazar la lista con el dedo FUERA del asa debe seguir funcionando con normalidad. Probar también con un lápiz.
- [ ] **Arrastrar no suelta archivos**: arrastrar filas con el ratón no debe mostrar el aviso de «Suelta tus PDFs» ni añadir nada a la lista (con la ventana normal de Windows, no solo en las pruebas).
- [ ] **«Reducir movimiento» de Windows** (Configuración > Accesibilidad > Efectos visuales > Efectos de animación apagado): el arrastre solo muestra la línea de inserción y la fila fantasma, sin animaciones de reorden.
- [ ] **Memoria entre sesiones**: ordenar a mano, cerrar la app del todo (bandeja incluida), abrirla y volver a añadir los mismos archivos con el orden «Manual»: deben entrar en el orden dado. Después, Ajustes > Memoria > «Olvidar el orden manual» y repetir: entran en el orden de siempre.

### 7.16 Reintento de lotes fallidos y destino por defecto (lote 4 parte A, spec I P4 y P2): pasos solo humanos
Automatizado (vitest `retry`, `ResultRetry`, `useRetryFailed`, `destinationResolve`, `useDefaultDestination`, `DestinationBar`; cargo `merge_retry_tests`, `lib_retry_tests`, `dirstatus`, `reintento_lotes_real`; e2e `reintento-lotes` y `destino-defecto`, escritos y SIN ejecutar). NO automatizado:
- [ ] **Fallo real con otro programa**: unir tres PDFs con tope de 3 páginas, abrir el segundo en un lector que lo bloquee (o en una unidad USB que se retire a mitad), ver que falla solo ese lote, cerrar el lector y pulsar «Reintentar 1 lote fallido»: sale el mismo nombre de archivo, los otros dos lotes no cambian de fecha y hay un `Reporte_..._reintento1.csv` nuevo junto al original.
- [ ] **Unidad extraíble o de red desconectada**: lo mismo con el destino en un USB: desconectarlo a mitad, reconectarlo y reintentar; anotar el mensaje y que no queda ningún `.part`.
- [ ] **Reintento con cifrado**: con «Cifrar los lotes» activo, el reintento pide la contraseña otra vez (el diálogo llega vacío); abrir el lote reintentado en Adobe con la contraseña nueva y comprobar que no se guardó en ningún archivo de datos.
- [ ] **Tope de 5 intentos**: con una causa que no se arregla, comprobar que tras el quinto el botón queda deshabilitado y el aviso se lee bien con lector de pantalla.
- [ ] **Destino con varios orígenes**: arrastrar PDFs de dos carpetas distintas, con y sin una unidad extraíble como última carpeta usada (retirarla antes de arrastrar): se propone la carpeta común o se pide elegir, con la pista de dónde sale, y nunca la raíz de la unidad ni una carpeta del sistema.
- [ ] **Rutas de red y OneDrive como última carpeta**: usar una carpeta compartida de red y una de OneDrive como destino, unir, y comprobar que la próxima vez no se propone la de red y que la de OneDrive sí (si es escribible).


### 7.17 Firma digital, XFA y capas (lote 3d, spec §17 R2): pasos solo humanos
Automatizado (cargo `features_tests` (11), `analyze`, `report_tests`, `tests/avisos_firma_xfa_capas_real` (6, qpdf y PDFium reales: detección tal cual, con flujos de objetos y cifrada, firma anidada; lo que hace la unión con cada caso; coste con 500 documentos); vitest `mergeLoss.spec`, `MergeLossBadges.spec`, `lots.spec`, `planCsv.spec`, `report.spec`, `docsContent.spec`; e2e `avisos-firma-xfa-capas` (capturas 281 y 282)). Todo con PDFs SINTÉTICOS: la firma no lleva criptografía real y el XFA son dos paquetes mínimos. NO automatizable sin archivos reales:
- [ ] **PDF firmado REAL** (p. ej. una factura electrónica o un contrato firmado con certificado): añadirlo y comprobar que la fila dice «Firmado» con su explicación; unirlo y abrir el lote en Adobe Acrobat/Reader: el panel de firmas debe mostrarla como no válida o «el documento se modificó» (no como válida). Abrir el ORIGINAL: su firma sigue válida. Anotar el mensaje exacto de Adobe.
- [ ] **Formulario XFA REAL** (p. ej. un formulario de un organismo público hecho con LiveCycle/Designer): añadirlo y comprobar la insignia «XFA»; unirlo y abrir el lote en Adobe: anotar qué queda (campos AcroForm de respaldo con sus valores, o la página «Espere…» si el XFA era dinámico sin respaldo). Comprobar que el original sigue funcionando.
- [ ] **PDF con capas REAL** (p. ej. un plano exportado de AutoCAD o un PDF de Illustrator con capas ocultas): comprobar la insignia «Capas»; unirlo y abrirlo en Adobe: el panel de capas ya no está y lo oculto se ve. Anotar si algún contenido sale encima de otro.
- [ ] **Un PDF con campo de firma VACÍO** (formulario que espera una firma): no debe mostrar «Firmado».
- [ ] **Lector de pantalla**: con Tab hasta una insignia, debe leerse «Firmado: Tiene una firma digital…» (o «XFA: …», «Capas: …»), y el aviso sobre la lista se anuncia como estado.

### 7.18 Argumentos de línea de órdenes, instancia única y encadenado (lote 5a, spec E): pasos solo humanos
Contrato: `docs/contrato-cli.md`. Automatizado (cargo `launch::tests` (20) y `pathsafe::tests`; vitest `launch.spec`, `useLaunchRequest.spec`, `LaunchNotice.spec`, `api.spec`, `profileOps.spec`, `App.spec`, `docsContent.spec`; e2e `lanzamiento-argumentos` (6, capturas 283-285): arranque con rutas válidas e inválidas, segunda ejecución con la ventana minimizada, `--dest`/`--profile` aplicados e ignorados, unión en curso con «Añadirlos», ráfaga de 100 ejecuciones). El e2e lanza el binario de depuración con `spawn`, desde una consola que no es la ventana activa del escritorio; lo siguiente necesita a una persona:
- [ ] **«Abrir con» real del Explorador**: con la app instalada (NSIS), seleccionar 1 PDF, clic derecho, «Abrir con» → «Elegir otra aplicación» → Vali-PDF-Batcher. Con la app cerrada: se abre con el PDF cargado y sin la bienvenida (la primera vez). Con la app abierta y con documentos: el PDF se SUMA, la ventana sale al frente y no aparece una segunda ventana en la barra de tareas. Repetir seleccionando 15 PDF a la vez: un único aviso «Se añadieron 15 PDFs…» (no quince).
- [ ] **Ventana minimizada y en la bandeja**: con «Mantener en la bandeja al cerrar» activo, cerrar la ventana con la X (queda en la bandeja) y hacer «Abrir con» sobre un PDF: la ventana reaparece al frente con el PDF añadido. Repetir con la ventana minimizada mientras se trabaja en otra aplicación (p. ej. el Explorador a pantalla completa): debe ponerse delante, no solo parpadear en la barra de tareas; anotar si Windows solo la hace parpadear.
- [ ] **Encadenado real con el descompresor (ziper)**, cuando ese proyecto tenga el botón «Unir los PDFs» (su apéndice no es de este repositorio): extraer varios zips con PDFs, pulsar el botón y comprobar que se abre esta app con la carpeta resultado cargada (o que la ventana abierta la suma), que no se une nada sola y que, con una unión en curso, aparece «Hay N PDFs nuevos recibidos de otra aplicación» y no entran hasta «Añadirlos».
- [ ] **Rutas reales raras**: una carpeta con tildes y espacios (`"C:\Facturación 2026\"`, con la barra final), una unidad de red asignada (`Z:\…`) y una carpeta de OneDrive: la primera entra, la de red se ignora con «son de red o dispositivos» y la de OneDrive entra (los archivos solo en la nube quedan pendientes, como al arrastrarlos).
- [ ] **Lector de pantalla**: el aviso de PDFs en espera se anuncia como estado y sus dos botones («Añadirlos», «Descartar los PDFs recibidos») se leen con su nombre.

### 7.19 Carpeta vigilada (lote 5b, spec G): pasos solo humanos
Comportamiento: `docs/carpeta-vigilada.md`. Automatizado: cargo `watch::*` (25) y `tests/carpeta_vigilada_real.rs` (8, con marcadores «solo en línea» reales de la API de OneDrive y un archivo abierto por otro proceso); vitest `src/watch/*.spec`; e2e `carpeta-vigilada` (5, capturas 299-306: unión según el perfil con un PDF copiado por trozos, no repetición, detener y reanudar, perfil con cifrado rechazado, carpeta que desaparece, pendientes cifrados, cola con una unión manual). Lo siguiente necesita a una persona y hardware real:
- [ ] **Ventana minimizada y en la bandeja**: vigilar una carpeta (espera 5 s, mínimo 1), minimizar la ventana y copiar 3 PDFs desde el Explorador; repetir con «Mantener en la bandeja al cerrar» y la ventana oculta en la bandeja. En ambos casos la unión sale sin tocar la ventana (≤ 10 s), llega la notificación de Windows y, al abrir la ventana, el registro y el Historial («Automática (carpeta vigilada)») la muestran. Dejar la ventana minimizada 15 minutos y repetir: WebView2 puede atenuar la página en segundo plano; anotar si la unión se retrasa.
- [ ] **Escáner o copia lenta real**: copiar un PDF de 200 MB desde un disco lento o una carpeta de red a la carpeta vigilada: no se une hasta terminar la copia y pasar la espera; el estado dice «estabilizándose» mientras tanto.
- [ ] **OneDrive real**: vigilar una carpeta dentro de OneDrive con «Archivos a petición». Un PDF «solo en línea» no se une ni se descarga (icono de nube sin cambiar) y aparece el aviso único; al marcarlo «Mantener siempre en este dispositivo», cuando termina de bajar se une. Comprobar también que un PDF que OneDrive está sincronizando no se toma a medias.
- [ ] **Disco USB retirado**: vigilar una carpeta de una memoria USB y retirarla en caliente (sin «Expulsar»): la vigilancia se pausa con «En pausa: La carpeta ya no existe», llega la notificación y el indicador de la barra lateral desaparece; nada se pierde en el destino. Al volver a insertarla, «Vigilar ahora» la reanuda sin repetir lo ya unido.
- [ ] **Unidad de red asignada**: con una unidad `Z:` asignada a un recurso compartido, elegir una carpeta de `Z:` y pulsar «Vigilar ahora»: se rechaza con «Solo se pueden vigilar carpetas del equipo, no de red.».
- [ ] **Cerrar con la vigilancia activa**: la X pregunta «Hay una vigilancia activa» («Seguir vigilando» / «Detener y cerrar»); «Salir» de la bandeja, igual. Tras cerrar, el Administrador de tareas no muestra el proceso.
- [ ] **Lector de pantalla**: el estado en vivo se anuncia («3 documentos detectados · estabilizándose…», «Unión automática en curso…») y el motivo de una pausa se lee como alerta.

### 7.20 Comparación visual de capturas (lote 6, spec I P11): aprobar líneas base y pasos solo humanos
Automatizado: `pnpm visual` (pruebas puras `e2e/visual.check.mjs` y `e2e/visual.e2e.mjs` sobre la ventana real) compara 40 capturas (principal vacía, plan en lista, plan en miniaturas, pendientes, uniendo, resultado, historial, perfiles, ajustes y ayuda; claro y oscuro; 1200×780 y 720×560) contra `docs/design/baselines/`. Requiere lo mismo que el resto del e2e (Vite en `localhost:1420` y el binario de depuración) y usa solo PDFs de práctica sintéticos. Las fechas, duraciones y rutas van tapadas en gris (`data-vr-mask`). Si algo difiere, la prueba falla y deja en `src-tauri/target/visual-diff/` el archivo `<nombre>.diff.png` (actual · línea base · diferencias en rojo), `<nombre>.actual.png` y `report.json` con los píxeles distintos de cada captura.

**Cuándo actualizar las líneas base**: solo cuando un cambio de diseño es INTENCIONAL (colores, espaciado, textos, componentes) o al cambiar de equipo de referencia (otro DPI, ClearType o fuentes del sistema). Nunca para «hacer pasar» una diferencia que no se entiende: primero se mira el `.diff.png`.

**Cómo**:
- [ ] Revisar el `.diff.png` de cada captura que falla y confirmar que la diferencia es la buscada.
- [ ] Regenerar solo esas: `$env:E2E_VISUAL_ONLY="^resultado-"; pnpm visual:update` (expresión regular sobre el nombre; sin la variable se regeneran las 40). En Git Bash: `E2E_VISUAL_ONLY='^resultado-' pnpm visual:update`. También vale `E2E_UPDATE_BASELINE=1` con `pnpm visual`.
- [ ] Volver a pasar `pnpm visual` (debe dar 40 de 40 sin diferencias) y abrir a ojo las PNG nuevas de `docs/design/baselines/`: que no muestren rutas, nombres de usuario ni datos reales (solo `practica-NN.pdf`, `protegido.pdf`, `danado.pdf`).
- [ ] Incluir las PNG cambiadas en el mismo PR que el cambio de diseño, para que quien revise vea antes y después.
- [ ] En un equipo nuevo: con la escala de Windows que sea (la prueba fija escala 1 por emulación), pasar `pnpm visual`; si falla todo por antialiasing o fuentes, regenerar las 40 en ese equipo, revisarlas a ojo y anotarlo en el PR.

**Límites medidos**: un tono de acento casi igual (`#c8283c` → `#c8303c`) no se detecta (queda bajo la tolerancia de color YIQ 0,1); un color de acento distinto o un borde de 1 px más sí. La pantalla «uniendo» se captura con un progreso fijo emitido a la ventana (motor sustituido); la geometría y los tiempos de la animación los comprueba el e2e `escena-referencia` (7.21) y la impresión de conjunto, a ojo, la 7.21.

Los pasos manuales que el plan de cierre pide para el lote 6 ya están en esta guía y no se repiten aquí: disco VHD pequeño (7.10), USB retirado y ventana minimizada con la carpeta vigilada (7.19), lector de pantalla del arrastre (7.15), PDF cifrado en Adobe y Edge (7.13) y encadenado real con el descompresor (7.18).
- [ ] **Pausa y cambio de vista** (automatizado en el e2e `cancelar-pausar`; repetir una vez con la app instalada): pausar una unión larga, ir a Historial y a Ajustes con la barra lateral y volver a Lotes: el botón dice «Reanudar», el tiempo transcurrido no volvió a cero y la unión sigue detenida; «Reanudar» la termina. Lo mismo con «Cancelar» pulsado antes de cambiar de vista: al volver sigue «Cancelando…».

### 7.21 Animación de proceso frente a la referencia 02 (spec §11.2): pasos solo humanos
Automatizado: el e2e `escena-referencia` mide en la ventana real, con un guion de progreso fijo (motor sustituido), las piezas de la referencia (`docs/design/references/02-animacion-proceso-v2-aprobada.html`) con ±8 px y las duraciones al milisegundo: fases, porcentaje, barra, tarjeta del lote, anillo, montón, hojas, cuadernillo, muro, franja, verificaciones de «Guardar» e insignia; la aceleración progresiva (hoja 180 → 106 ms, cuadernillo 260 → 153 ms, pausa tras sellar 700 → 412 ms); el reordenado FLIP de la lista de lotes (200 ms); el cierre (verificaciones hechas 420 ms, celebración 1 300 ms, ola de 550 ms escalonada 24 ms) y movimiento reducido. Lo que no mide es la impresión de conjunto.
- [ ] Abrir la referencia 02 en un navegador (botón «×¼ cámara lenta») junto a la app instalada y unir de verdad unas 30 facturas con un lote de pocas páginas: comparar a ojo el vuelo de cada hoja con su estela, la onda al llegar, el sello, la cinta y el cuadernillo que viaja a su barra, y que los últimos lotes vayan visiblemente más deprisa que los primeros.
- [ ] Al terminar: la lista «Guardando resultados» marca lotes, originales y reporte en ese orden; después la insignia con anillos, el número de lotes que cuenta y la ola de barras, el porcentaje en verde y, en menos de 2 s, el resultado. Con originales «Mover», la verificación de originales se ve en curso antes de marcarse.
- [ ] La lista «Lotes» de la derecha: el lote en curso arriba; al sellarse baja y el siguiente sube deslizándose (sin saltos).
- [ ] Windows con «Efectos de animación» desactivados (Configuración → Accesibilidad → Efectos visuales): no vuela nada, nada gira ni ondea, y se ven los mismos textos (verificaciones con su estado, «3 lotes unidos y guardados…»).
- [ ] Narrador o NVDA durante una unión: la línea de estado se lee una vez por fase («Guardando · moviendo los originales», «… escribiendo los reportes», «3 lotes · 136 págs») y no lee cada segundo del reloj ni cada contador; la lista de verificaciones se recorre como lista con «hecho», «en curso» o «pendiente».

### 7.22 Aviso de tiempo de un trabajo grande (spec §13, «Documento enorme»): pasos solo humanos
Automatizado: `merge_time.rs` (unitarias), `tests/tiempo_union_real.rs` (qpdf real: 3000 páginas, 400 archivos, escaneo de 115 MiB y 200 facturas reales; lo estimado queda entre 0,5 y 1,4 veces lo medido), `mergeTime.spec`, `MergeTimeNotice.spec`, `BatchView.spec` y el e2e `aviso-tiempo` (600 páginas, español e inglés; capturas 310 y 311).
- [ ] Con la app instalada, añadir un escaneo real de más de 500 MB (o un PDF real de más de 500 páginas) junto a unas facturas: antes de pulsar Unir aparece «1 documento enorme (más de 500 páginas o 500 MB): unir puede tardar unos mm:ss (min:s, estimación)». Unir con el cronómetro en la mano y anotar el tiempo real frente al estimado (la calibración es de este equipo; en un disco lento o de red puede tardar más). Con Narrador o NVDA, el aviso se lee al aparecer.
