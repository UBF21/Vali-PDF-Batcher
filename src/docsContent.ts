import { ArrowDownUp, CopyCheck, MousePointerClick, FilePlus2, FileSignature, FileSpreadsheet, FolderInput, Gauge, History, LayoutGrid, LifeBuoy, Lightbulb, Lock, PauseCircle, Tags } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export interface DocItem {
  title: string;
  text: string;
}

export interface DocTopic {
  id: string;
  title: string;
  icon: LucideIcon;
  /** Una frase que explica para qué sirve. */
  lead: string;
  /** Pasos en orden. */
  steps?: DocItem[];
  /** Puntos sueltos, sin orden. */
  points?: DocItem[];
  example?: { from: string; to: string; note: string };
  tip?: string;
  shortcuts?: [keys: string, action: string][];
}

/**
 * Contenido de la ayuda. Describe solo lo que la aplicación hace hoy: si cambia el motor
 * (src-tauri/src/naming.rs, plan.rs, merge.rs), hay que revisar aquí; docsContent.spec.ts vigila las variables de nombre.
 */
export const DOCS: DocTopic[] = [
  {
    id: "empezar",
    title: "Primeros pasos",
    icon: Lightbulb,
    lead: "Vali-PDF-Batcher une muchos PDFs en lotes, con un límite de páginas o de peso por lote. Los lotes se guardan como archivos nuevos y, por defecto, tus PDFs originales no se tocan (puedes elegir copiarlos o moverlos al terminar).",
    steps: [
      { title: "Elige tus PDFs o una carpeta", text: "Arrástralos a la ventana o usa «Buscar PDFs» y «Elegir carpeta». Puedes sumar más antes de unir." },
      { title: "Revisa los lotes y los pendientes", text: "La lista muestra qué documentos van en cada lote y cuáles quedan pendientes (protegidos, dañados o sin páginas) y no se unirán. El panel «Reglas» se organiza en cuatro secciones plegables: «Límites» (abierta al empezar), «Orden y duplicados», «Salida» y «Extras». Al abrir una se cierra la anterior; plegada, muestra un resumen de sus valores. En ventanas pequeñas el panel no ocupa sitio en la lista: se abre como panel lateral con el botón «Reglas»." },
      { title: "Une", text: "Elige la carpeta en «Guardar en» (si no eliges ninguna y tus PDFs vienen de una misma carpeta, se propone una carpeta «Unidos» junto a ellos) y pulsa «Unir». Verás el avance y, al final, un resumen con acceso a la carpeta y a un reporte." },
    ],
    shortcuts: [
      ["Ctrl + 1", "Ir a Lotes"],
      ["Ctrl + 2", "Ir a Ayuda"],
      ["Ctrl + 3", "Ir a Perfiles"],
      ["Ctrl + 4", "Ir a Historial"],
      ["Ctrl + 5", "Ir a Ajustes"],
      ["Ctrl + B", "Plegar o expandir el menú lateral"],
      ["Ctrl + K", "Abrir la paleta de comandos"],
      ["Ctrl + V", "Pegar rutas de archivos o carpetas copiadas"],
      ["Ctrl + Z", "Deshacer lo último que quitaste de la lista (10 segundos)"],
      ["Ctrl + Mayús + D", "Revisar duplicados (si hay grupos)"],
    ],
    tip: "Si es tu primera vez, usa «Probar con un ejemplo»: crea unos PDFs de práctica (uno cifrado y uno dañado) y los carga por ti. No toca tus archivos.",
  },
  {
    id: "agregar",
    title: "Agregar PDFs",
    icon: FilePlus2,
    lead: "Puedes sumar documentos todas las veces que quieras antes de unir; los repetidos se ignoran.",
    points: [
      { title: "Arrastrar y soltar", text: "Suelta PDFs o carpetas desde el Explorador sobre la ventana." },
      { title: "Buscar PDFs", text: "Abre el explorador para elegir varios archivos a la vez. Con la lista ya cargada, el botón «Añadir PDFs» de la barra inferior hace lo mismo." },
      { title: "Elegir una carpeta", text: "Se buscan los PDFs que contiene, incluidas sus subcarpetas (en «Ajustes» puedes apagar «Incluir subcarpetas» para tomar solo los de la propia carpeta). Se reconocen por su contenido, no por la extensión." },
      { title: "Pegar rutas", text: "Con Ctrl + V (fuera de un campo de texto) se agregan las rutas completas que hayas copiado, una por línea, con o sin comillas; lo que no sea una ruta se ignora." },
      { title: "Con el teclado", text: "Con una fila o tarjeta enfocada: las flechas (y Inicio y Fin) pasan de un documento a otro, Espacio la marca, Intro abre «Detalles» y Supr la quita. La tecla Menú o Mayús + F10 abre su menú contextual. Dentro del campo de contraseña esas teclas son del campo." },
      { title: "Quitar un documento", text: "Cada fila tiene su papelera «Quitar». Con la fila enfocada también sirve la tecla Supr." },
      { title: "Quitar varios a la vez", text: "Marca la casilla de cada fila (o «Seleccionar todo») y pulsa «Quitar seleccionados»; la barra de arriba indica cuántas llevas. «Quitar todo» vacía la lista y olvida las contraseñas escritas." },
      { title: "Abrir ubicación", text: "El icono de carpeta de cada fila abre el Explorador de Windows con ese PDF seleccionado. Es útil para comprobar de dónde viene un documento o revisar uno dañado. Lo hace con el componente oficial de Tauri para abrir archivos; solo puede abrir PDF y carpetas locales, nunca programas ni scripts." },
      { title: "Pendientes arriba", text: "Los documentos que no se pueden unir (protegidos, dañados, sin páginas) aparecen en el grupo «Pendientes», encima de los lotes, para que los veas antes de unir." },
      { title: "Si no aparece nada", text: "Aparece el aviso «No se encontraron archivos PDF en lo que seleccionaste.» cuando lo elegido no contiene ninguno." },
    ],
  },
  {
    id: "vistas",
    title: "Vistas y miniaturas",
    icon: LayoutGrid,
    lead: "La lista de documentos se puede ver como filas o como una rejilla con la primera página de cada PDF. Es solo otra forma de verlos: los lotes, el orden y la unión son los mismos.",
    points: [
      { title: "Tema claro, oscuro o del sistema", text: "El botón «Tema» de la barra lateral alterna entre seguir al sistema, claro y oscuro, y se recuerda. También se cambia desde la paleta de comandos (Ctrl + K)." },
      { title: "Cambiar de vista", text: "Encima de la lista, junto a «Seleccionar todo», están «Lista» y «Miniaturas». La aplicación recuerda tu elección la próxima vez que la abras." },
      { title: "Vista Lista", text: "Cada fila lleva una miniatura pequeña de la primera página, a la izquierda del nombre." },
      { title: "Vista Miniaturas", text: "Una tarjeta por documento, agrupadas por lote bajo la misma línea de corte que en la lista, con los pendientes arriba. Cada tarjeta muestra su orden dentro del lote, sus páginas, su peso y las páginas que ocupa en el lote; las hojas apiladas detrás indican un documento más largo." },
      { title: "Las mismas acciones", text: "La casilla de selección, «Quitar», «Abrir ubicación», «Detalles» y la contraseña de los protegidos funcionan igual en las dos vistas. En las tarjetas los botones aparecen al pasar el ratón o al enfocarlas con el teclado." },
      { title: "Rejilla de cientos de documentos", text: "Con más de 120 documentos la vista Miniaturas solo dibuja las tarjetas que estás viendo (y unas filas de margen), así que 500 PDFs se desplazan con fluidez. Con el teclado, las flechas ← → ↑ ↓ se mueven por la rejilla (↑ y ↓ saltan una fila de tarjetas y cruzan de un lote al siguiente), Inicio y Fin van a la primera y a la última tarjeta y RePág y AvPág avanzan una página. Al cambiar de vista, o al cambiar el ancho de la ventana, vuelves al mismo documento que estabas viendo." },
      { title: "Carga diferida", text: "Solo se dibujan las miniaturas que estás viendo (y las que están a punto de verse), unas pocas a la vez, así una lista de cientos de PDFs se abre sin esperar. Mientras llega una, se ve un esqueleto; si alguna no se puede dibujar, la fila o la tarjeta muestra un icono de documento y sigue funcionando." },
      { title: "Ampliar miniatura", text: "Pulsa una miniatura («Ampliar miniatura de…») para ver la primera página en grande. Con las flechas ← y → pasas al documento anterior o al siguiente; con Esc, o con «Cerrar», vuelves a la lista y el foco regresa a la miniatura." },
      { title: "Detalles", text: "El botón «Detalles» de cada documento, o el de la ampliada, abre un panel con las páginas, el tamaño de página (por ejemplo 595 × 842 pt, A4), la versión de PDF, si está cifrado y con qué algoritmo, el peso, la fecha de modificación y la ubicación. Un documento dañado muestra el motivo en vez de datos." },
      { title: "Protegidos con contraseña", text: "Un PDF protegido muestra un candado y no tiene miniatura hasta que lo desbloqueas: escribe su contraseña en la lista y la miniatura aparece. La contraseña solo vive en la memoria de esta sesión. Sin contraseña, «Detalles» enseña solo lo que se sabe sin abrir el PDF: peso, fecha y tipo de cifrado." },
      { title: "Los cifrados no se guardan", text: "La miniatura de un PDF que desbloqueaste no se guarda en el disco: se dibuja de nuevo cada vez, para que nadie pueda verla sin la contraseña." },
      { title: "Caché de miniaturas", text: "Las miniaturas de los PDFs sin contraseña se guardan en la carpeta de datos de la aplicación (thumbs), hasta 500 MB; al llenarse se descartan las menos usadas. Si un archivo cambia, se vuelve a dibujar." },
    ],
  },
  {
    id: "menu",
    title: "Menú contextual",
    icon: MousePointerClick,
    lead: "El clic derecho (o la tecla Menú, o Mayús + F10) sobre un documento, un lote o el grupo de pendientes ofrece sus acciones, sin buscar botones.",
    points: [
      { title: "Sobre un documento", text: "Ver miniatura, Detalles, Abrir PDF, Mostrar en el Explorador, Copiar ruta, Copiar nombre, Seleccionar, Subir y Bajar (con el orden «Manual»), Mover a otro lote y Quitar de la lista. Sin orden manual, «Mover» sale deshabilitada y explica cómo activarla." },
      { title: "Con varios marcados", text: "Si haces clic derecho sobre un documento que forma parte de una selección, el menú es el del conjunto: copiar las rutas, mover, quitar la selección y quitarlos de la lista (con «Deshacer»). Sobre un documento sin marcar, el menú es solo suyo." },
      { title: "Mover a otro lote", text: "Con el orden «Manual»: al lote anterior, al siguiente o «Elegir lote…». Los lotes se arman en secuencia, así que mover es colocar el documento en el orden; si por el límite actual queda en otro lote, un aviso dice en cuál." },
      { title: "Sobre un lote", text: "Sobre la línea de corte de un lote: seleccionar sus documentos, copiar su lista y quitarlos de la lista. Quitar más de 10 pide confirmación." },
      { title: "Pendientes", text: "Un documento protegido ofrece «Introducir contraseña…», que lleva el foco a su campo. El encabezado de pendientes ofrece probar una contraseña en todos y quitarlos." },
      { title: "Duplicados", text: "Un documento con copias ofrece «Ver duplicados…», que abre la revisión en su grupo." },
      { title: "Archivos generados", text: "En el resumen final, el clic derecho sobre un lote generado ofrece abrirlo, mostrarlo en el Explorador y copiar su ruta o su nombre." },
      { title: "Con el teclado", text: "La tecla Menú, o Mayús + F10, abre el menú de la fila o tarjeta enfocada; las flechas lo recorren, Intro elige, la flecha → abre un submenú y Esc lo cierra devolviendo el foco a la fila." },
      { title: "Qué no hace", text: "Nunca borra archivos: «Quitar de la lista» solo saca el documento de la lista." },
    ],
    shortcuts: [
      ["Menú · Mayús + F10", "Abrir el menú contextual del elemento enfocado"],
    ],
  },
  {
    id: "limites",
    title: "Límites y lotes",
    icon: Gauge,
    lead: "Los lotes se arman en el orden de la lista y se cierran cuando el siguiente documento ya no cabe. Un documento nunca se parte entre dos lotes.",
    points: [
      { title: "Dónde está cada regla", text: "«Límites»: perfil, límites rápidos, páginas, peso y, en «Más opciones», la holgura y cuándo «excede». «Orden y duplicados»: el orden y «Verificar duplicados». «Salida»: carpeta de destino, subcarpetas, nombre del lote, qué hacer si el archivo existe y los originales. «Extras»: marcadores, hoja índice, metadatos y resumen. Los textos largos están en el botón «?» de cada opción (con teclado, enfócalo). Un punto junto al título de una sección indica que difiere del perfil activo." },
      { title: "Máx. páginas por lote", text: "Por defecto 50. Déjalo vacío para no limitar por páginas." },
      { title: "Máx. peso por lote (MB)", text: "Límite de tamaño del lote. El peso mostrado (≈) es una estimación: el real puede variar al unir." },
      { title: "Re-cortar por peso real", text: "Tras unir un lote, la aplicación mide el PDF real. Si pesa más que el límite de peso, descarta ese intento, parte el lote en dos (el documento siguiente al corte pasa a un lote nuevo) y vuelve a unir; el lote nuevo se nombra con letra: 3, 3b, 3c. Es un éxito y no un aviso, pero queda a la vista: la tarjeta del lote dice «Re-cortado por peso», muestra la división, el peso de cada parte frente al límite y por qué se hizo, y el reporte CSV y el historial lo anotan. Si el lote tiene un solo documento no se puede partir: se sella igual y sale un aviso. Se apaga en «Límites › Más opciones › Re-cortar por peso real» (solo disponible con límite de peso). Tus originales nunca se tocan." },
      { title: "Al menos un límite", text: "Necesitas páginas, peso o ambos. Si vacías los dos, se conservan los últimos valores válidos." },
      { title: "Holgura del límite de peso (%)", text: "Un margen de 0 a 50 que se reserva al armar lotes por peso, para absorber la diferencia entre el peso estimado y el real. Solo se aplica con límite de peso." },
      { title: "Cuándo «excede»", text: "Un documento que por sí solo supera el límite queda en su propio lote, marcado «excede el límite». Por defecto, por peso excede solo si pesa más que el límite completo; si desmarcas esa opción, excede ya con la holgura descontada." },
      { title: "Lotes con poco relleno", text: "El gráfico del plan resalta los lotes con menos del 60 % de las páginas permitidas." },
    ],
    example: { from: "Límite: 50 páginas", to: "Lote 1: 48 págs · Lote 2: 35 págs", note: "Si el documento siguiente tiene 10 páginas y el lote ya lleva 48, empieza un lote nuevo." },
  },
  {
    id: "orden",
    title: "Orden de los documentos",
    icon: ArrowDownUp,
    lead: "El orden decide qué documentos quedan juntos y en qué posición dentro de cada lote.",
    points: [
      { title: "Natural", text: "Por nombre, entendiendo los números: doc2 va antes que doc10. Es el orden por defecto." },
      { title: "Alfabético", text: "Por nombre, letra a letra, sin distinguir mayúsculas." },
      { title: "Fecha de modificación y de creación", text: "De más antiguo a más reciente. Si el sistema no informa la fecha de creación, se trata como desconocida." },
      { title: "Tamaño y páginas", text: "De menor a mayor." },
      { title: "Manual", text: "Tú decides el orden: cada documento de un lote muestra «Subir» y «Bajar» (también con Alt + ↑ y Alt + ↓ con la fila enfocada). Los pendientes no se ordenan. El perfil guarda solo el criterio «Manual», no la lista." },
    ],
    tip: "Cambiar el orden recalcula los lotes al instante; los documentos pendientes no entran en ningún lote.",
  },
  {
    id: "nombre",
    title: "Nombre y carpeta de salida",
    icon: FileSignature,
    lead: "«Nombre del lote» es una plantilla; entre llaves van variables que se reemplazan en cada lote. Por defecto: Lote_{n:3}_p{paginas}.",
    points: [
      { title: "{n} y {total}", text: "Número del lote y cantidad de lotes. Con ancho, {n:3} rellena con ceros: 001, 002… (hasta 20 dígitos)." },
      { title: "{paginas} y {peso}", text: "Páginas del lote y su peso estimado, por ejemplo 4,6MB." },
      { title: "{fecha} y {hora}", text: "Momento de la unión, como 2026-12-08 y 10-30. Valen lo mismo en todos los lotes de una misma unión." },
      { title: "{primero} y {ultimo}", text: "Nombre, sin .pdf, del primer y del último documento del lote." },
      { title: "{carpeta}", text: "Nombre de la carpeta donde está el primer documento del lote." },
      { title: "Salida", text: "«Todos en una carpeta» guarda los lotes en la carpeta elegida; «Subcarpeta por lote» crea una subcarpeta con el nombre de cada lote." },
      { title: "Si el archivo ya existe", text: "«Renombrar con sufijo» no pisa nada; «Omitir» deja el existente y no escribe ese lote; «Sobrescribir» lo reemplaza. Con «Sobrescribir» la plantilla debe incluir {n}, o cada lote pisaría al anterior." },
      { title: "Nombres no válidos", text: "Una plantilla con llaves sin cerrar, variables desconocidas o un nombre vacío se rechaza y «Unir» queda desactivado con el motivo. Los caracteres que Windows no permite se cambian por «_»." },
    ],
    example: { from: "{n:3}_{carpeta}_{fecha}", to: "001_Contratos_2026-12-08", note: "Ejemplo con la plantilla indicada para el primer lote, cuyo primer documento está en la carpeta «Contratos»." },
  },
  {
    id: "originales",
    title: "Qué hacer con los originales",
    icon: FolderInput,
    lead: "Por defecto los originales se dejan donde están. Si quieres, puedes copiarlos o moverlos a una carpeta cuando la unión termina bien.",
    points: [
      { title: "Las tres opciones", text: "En «Reglas», «Qué hacer con los originales»: «Dejarlos donde están» (por defecto), «Copiarlos a una carpeta» y «Moverlos a una carpeta»." },
      { title: "La carpeta", text: "Por defecto es «Procesados», dentro de la carpeta de «Guardar en». Con «Carpeta de originales» eliges otra (siempre local) y «Usar la predeterminada» vuelve a la de siempre." },
      { title: "Solo lotes sellados", text: "Solo se actúa sobre los documentos de lotes que se sellaron bien. Si un lote falla o se omite, sus originales no se tocan; los pendientes que quedaron fuera tampoco." },
      { title: "Cancelar", text: "Los originales se tratan al terminar toda la unión. Si cancelas, o hay un error interno, no se toca ninguno, ni siquiera los de lotes que ya estaban sellados." },
      { title: "Mover con seguridad", text: "Mover copia el original, comprueba que la copia tiene el mismo tamaño y el mismo contenido y solo entonces lo retira de su carpeta. Nunca se borra un original sin copia verificada." },
      { title: "Sin pisar nada", text: "Si en la carpeta ya existe un archivo con ese nombre, la copia recibe un sufijo « (2)», « (3)»…; jamás se reemplaza uno existente." },
      { title: "Si algo cambió", text: "Un documento que cambió de tamaño o de fecha desde que se analizó, o mientras se copiaba, no se toca: se queda donde estaba." },
      { title: "Fallos parciales", text: "Si un original no se puede copiar o retirar (por ejemplo, otro programa lo tiene abierto), se queda donde estaba, el resto sigue y el resumen lo avisa con el motivo: «Unión terminada con avisos». Si se copió pero no se pudo retirar, la copia verificada se conserva." },
      { title: "Qué verás", text: "El resumen dice, por ejemplo, «12 originales movidos a» la carpeta usada, y el reporte anota en «destino_original» dónde quedó cada uno." },
    ],
    tip: "Las rutas muy largas (más de 260 caracteres) también se manejan. Si dudas, elige «Copiarlos»: así nada sale de su sitio.",
  },
  {
    id: "reporte",
    title: "Reporte y marcadores",
    icon: FileSpreadsheet,
    lead: "Al terminar, la app guarda sola un reporte CSV en la carpeta de destino; cada lote incluye marcadores para saltar a cada documento y, si lo pides, una hoja índice.",
    points: [
      { title: "Reporte automático", text: "Cuando se sella al menos un lote, se escribe en la carpeta de destino Reporte_{fecha}_{hora}.csv (también si cancelas después de sellar alguno). Nunca pisa un archivo existente: si el nombre ya está, añade un sufijo. El resumen final dice dónde quedó; si no se pudo escribir, lo avisa («Unión terminada con avisos») y la unión no se pierde." },
      { title: "«Reporte» a mano", text: "El botón «Reporte» del resumen final guarda una copia del mismo reporte donde elijas. Es un CSV con separador «;» y acentos correctos, listo para abrir en Excel." },
      { title: "Una fila por documento", text: "Columnas, en este orden: lote, archivo_salida, orden_en_lote, orden_original, documento, ruta_original, paginas, pagina_inicio_en_lote, pagina_fin_en_lote, peso_bytes, sha256, estado, nota y destino_original. Las páginas de inicio y fin son las del PDF resultante (si el lote lleva hoja índice, ya la cuentan)." },
      { title: "sha256", text: "Solo se rellena si «Verificar duplicados» está activo: es la huella del contenido de cada documento. Sin esa opción la columna queda vacía." },
      { title: "Estado y nota", text: "El estado es Sellado, Omitido, Falló o Pendiente. La nota recoge «excede el límite» (un documento que por sí solo supera el límite del lote), que el lote lleva hoja índice, el motivo de un fallo, los avisos de un lote (sin marcadores, sin metadatos…) y un original que no se pudo copiar o retirar." },
      { title: "Pendientes", text: "En el reporte principal aparecen con su nombre y el motivo, sin ruta. Si hubo pendientes, se escribe además Pendientes_{fecha}_{hora}.csv con las columnas documento · ruta · causa · detalle (aquí sí va la ruta para que los encuentres). Ninguna contraseña se guarda en ningún reporte." },
      { title: "Resumen de la corrida", text: "Con «Guardar también un resumen de la corrida» (desactivada por defecto) se escribe además Resumen_{fecha}_{hora}.csv: lotes sellados, omitidos y fallidos, documentos y páginas unidos, tiempo, las reglas aplicadas (límites, orden, salida, nombre del lote, si el archivo ya existe, originales, marcadores, metadatos, hoja índice, duplicados) y la versión de la app." },
      { title: "Marcadores", text: "Con «Añadir marcadores por documento» (activada por defecto), cada lote lleva un marcador por documento de origen: su título es el nombre del archivo sin extensión y lleva a su primera página en el lote. Se ven en el panel de marcadores de tu lector de PDF." },
      { title: "Marcadores que ya traía cada PDF", text: "Se conservan anidados bajo el marcador de su documento, con sus páginas ajustadas al lote. Si los marcadores de un documento no se pueden leer, ese documento queda sin ellos, los demás no se ven afectados y el resumen lo avisa." },
      { title: "Hoja índice", text: "Con «Añadir hoja índice al inicio de cada lote» (desactivada por defecto), cada PDF unido empieza con una página con el nombre del lote y cada documento con su página de inicio (si hay muchos documentos, ocupa varias páginas). Los marcadores y las páginas del reporte ya cuentan con ella. El nombre del lote ({paginas}) y el límite de páginas hablan de las páginas de los documentos: la hoja índice se suma encima. Si no se puede generar, el lote se une sin ella y el resumen lo avisa." },
      { title: "Metadatos del lote", text: "Con «Añadir nombre del lote y fecha como metadatos del PDF» (desactivada por defecto), cada PDF unido guarda en sus propiedades las claves personalizadas ValiLote (el nombre del lote) y ValiFecha (la fecha de la unión). Si no se pueden escribir, el lote se une igualmente sin metadatos y se avisa." },
      { title: "Si no se pueden escribir los marcadores", text: "El lote se une igualmente, pero sin marcadores, y el resumen lo avisa («Unión terminada con avisos»)." },
    ],
  },
  {
    id: "perfiles",
    title: "Perfiles de reglas",
    icon: Tags,
    lead: "Un perfil guarda un conjunto de reglas con un nombre para volver a usarlo con un clic. Siempre existe el perfil «Predeterminado», con las reglas de fábrica.",
    points: [
      { title: "Dónde están", text: "En «Perfiles» (Ctrl + 3, en la barra lateral). A la izquierda, la lista y el campo para crear uno; a la derecha, las reglas del perfil elegido y sus acciones." },
      { title: "Qué guarda un perfil", text: "Los límites de páginas y de peso, la holgura, cuándo «excede», el orden y su sentido, la salida (todos en una carpeta o subcarpeta por lote), el nombre del lote, qué hacer si el archivo ya existe, los originales y su carpeta, los marcadores, la hoja índice, los metadatos, el resumen de la corrida y «Verificar duplicados»." },
      { title: "Qué no guarda", text: "Un perfil no guarda contraseñas ni la lista de documentos, y tampoco la carpeta de «Guardar en» ni la vista (Lista o Miniaturas): eso es de cada sesión y de cada equipo." },
      { title: "Crear desde las reglas actuales", text: "Ajusta las reglas en «Lotes», ve a «Perfiles», escribe un nombre y pulsa «Crear desde las reglas actuales». El nombre debe tener entre 1 y 60 caracteres y no repetir otro (sin distinguir mayúsculas ni acentos, y tampoco «Predeterminado»); si no sirve, se explica el motivo y lo que escribiste se conserva." },
      { title: "Aplicar al lote", text: "«Aplicar al lote» pone las reglas del perfil en el panel y vuelve a «Lotes»; solo cambian las reglas, no el destino ni la vista. También puedes elegirlo en el selector «Perfil» de arriba del panel de reglas. Si ya hay documentos cargados se pide confirmación, porque los lotes se recalculan; mientras se une no se puede aplicar ninguno." },
      { title: "Perfil activo y «modificado»", text: "La aplicación recuerda el último perfil que aplicaste y lo marca «Activo». Si después cambias alguna regla, aparece «modificado»: el perfil guardado no cambia hasta que lo actualices." },
      { title: "Actualizar, renombrar, duplicar y eliminar", text: "«Actualizar con las reglas actuales» reemplaza las reglas del perfil por las del panel; «Renombrar» cambia solo el nombre; «Duplicar» crea «… (copia)» con las mismas reglas (también sirve con «Predeterminado»); «Eliminar» pide confirmación y no toca tus archivos ni las reglas del panel." },
      { title: "El perfil Predeterminado", text: "Siempre está disponible y no se puede renombrar, eliminar ni sobrescribir; si quieres variarlo, duplícalo." },
      { title: "Dónde se guardan", text: "En la carpeta de datos de la aplicación, en tu equipo. Si el archivo estuviera dañado, se avisa y se empieza solo con «Predeterminado»; si lo guardó una versión más nueva de la aplicación, puedes verlo pero los cambios no se guardan." },
    ],
    shortcuts: [["Ctrl + 3", "Ir a Perfiles"]],
    tip: "Un perfil por tipo de trabajo (por ejemplo «Facturas del mes» con 50 páginas y marcadores) te ahorra repasar el panel cada vez.",
  },
  {
    id: "historial",
    title: "Historial",
    icon: History,
    lead: "Cada unión que termina queda registrada para reabrir su carpeta y su reporte. El registro es local y no guarda contraseñas ni el contenido de tus documentos.",
    points: [
      { title: "Dónde está", text: "En «Historial» (Ctrl + 4, en la barra lateral): a la izquierda las ejecuciones, de la más reciente a la más antigua, y a la derecha el detalle de la elegida." },
      { title: "Qué se registra", text: "La fecha y la hora, el perfil usado (con «modificado» si las reglas ya no coincidían) y las reglas, la carpeta de destino, la duración, cuántos lotes, documentos y páginas, y el resultado: Correcta, Con avisos, Fallida o Cancelada. Cada lote queda con su archivo de salida, su estado y su aviso o motivo; los pendientes, con su causa." },
      { title: "También con avisos, fallo o cancelación", text: "Se registra toda unión que termina, aunque haya terminado con avisos, haya fallado o la hayas cancelado. Si la unión ni siquiera llega a empezar (por ejemplo, un dato no válido), no hay nada que registrar." },
      { title: "Qué no se guarda", text: "Ninguna contraseña, ni el contenido de los PDFs, ni los nombres ni las rutas de tus documentos de origen: solo cuántos fueron. De los pendientes se guarda el nombre y la causa." },
      { title: "Buscar y filtrar", text: "El campo «Buscar en el historial» busca en el perfil, el destino, los archivos de salida y los pendientes; «Resultado» deja solo las correctas, con avisos, fallidas o canceladas." },
      { title: "Abrir carpeta, ubicación y reporte", text: "«Abrir carpeta de destino» abre el Explorador en esa carpeta; «Abrir ubicación», junto a cada lote, lo abre con su archivo seleccionado; «Ver reporte» muestra el CSV del reporte en su carpeta. Si el archivo o la carpeta ya no están, se avisa sin más." },
      { title: "Borrar una ejecución o vaciar todo", text: "«Borrar esta ejecución» y «Vaciar historial» piden confirmación y solo eliminan el registro: los lotes, los reportes y tus originales no se tocan." },
      { title: "Cuántas se conservan", text: "Por defecto las 200 más recientes; en «Ejecuciones que se conservan» puedes elegir 50, 100, 200, 500 o 1000. Al pasar el límite se descartan las más antiguas, y bajar el límite por debajo de lo que ya hay pide confirmación porque borra las más antiguas." },
      { title: "Si no se puede guardar", text: "Si el historial no se puede escribir en el disco, aparece un aviso y la unión no se ve afectada: su resultado se muestra igual. Si el archivo estuviera dañado se avisa y se empieza con un historial vacío; si lo guardó una versión más nueva, puedes verlo pero los cambios no se guardan." },
    ],
    shortcuts: [["Ctrl + 4", "Ir a Historial"]],
  },
  {
    id: "contrasenas",
    title: "PDFs con contraseña",
    icon: Lock,
    lead: "Un PDF con contraseña queda en los pendientes hasta que escribas su clave; puedes desbloquearlo o unir sin él.",
    points: [
      { title: "Un campo por documento", text: "Cada PDF protegido muestra en su fila un campo de contraseña y el botón «Probar» (también funciona Enter). Al acertar, el documento entra en el plan y los lotes se recalculan." },
      { title: "Contraseña incorrecta", text: "Si no coincide aparece «Contraseña incorrecta» en esa fila. Puedes intentarlo las veces que quieras: no hay límite." },
      { title: "Contraseña común", text: "Si varios PDFs comparten clave, escríbela una vez en «Contraseña común» y pulsa «Aplicar a todos»: se prueba en todos los pendientes protegidos y desbloquea los que la aceptan; los demás quedan como estaban." },
      { title: "Puedes unir sin resolverlos", text: "Los pendientes que no desbloquees se quedan fuera de los lotes; el resto se une con normalidad. Al terminar, el resultado dice «Unión terminada con avisos» y lista cuáles quedaron fuera y por qué (Protegido, Dañado, No se pudo abrir o Sin páginas); también salen en el reporte." },
      { title: "Reintentar pendientes", text: "En ese resultado, «Reintentar pendientes» vuelve a la revisión con solo esos documentos: escribe su contraseña, quita los que no tengan arreglo y únelos en un lote nuevo. Si algún lote falló al escribirse, el botón pasa a «Reintentar lotes fallidos» e incluye también los documentos de esos lotes. Los lotes ya sellados no se tocan." },
      { title: "La salida no lleva contraseña", text: "Los PDFs unidos se guardan sin contraseña, y la vista de revisión te lo recuerda con «Los lotes se guardarán sin contraseña.» cuando hay documentos protegidos. Tus originales no se modifican." },
      { title: "Solo en memoria", text: "Las contraseñas viven solo en la memoria de esta sesión: no se guardan en el reporte, en los ajustes ni en ningún archivo, y se olvidan al cerrar la app o pulsar «Quitar todo»." },
      { title: "Solo restricciones de permisos", text: "Un PDF que abre sin contraseña pero tiene restricciones (por ejemplo, no permite imprimir) sí se une, y se marca «Solo lectura»." },
      { title: "El ejemplo de práctica", text: "«Probar con un ejemplo» crea un PDF cifrado y te avisa su contraseña de práctica: escríbela en su fila y pulsa «Probar» para verlo pasar al plan." },
    ],
  },
  {
    id: "duplicados",
    title: "Duplicados y solo lectura",
    icon: CopyCheck,
    lead: "Dos avisos informativos sobre tus documentos: copias con el mismo contenido y PDFs con restricciones de permisos.",
    points: [
      { title: "Verificar duplicados", text: "Es una opción de «Reglas», desactivada por defecto. Al activarla se compara el contenido de los documentos, no el nombre." },
      { title: "Qué se marca", text: "En cada grupo de copias se conserva el primero que agregaste y las demás se marcan «Duplicado». No se quita nada por sí solo: por defecto se conservan todos." },
      { title: "Quitar duplicados", text: "El botón «Quitar duplicados» saca de la lista las copias marcadas (se conserva el primero de cada grupo) y avisa con «Deshacer». Sigues teniendo los archivos originales: quitar es solo de la lista." },
      { title: "Revisar duplicados", text: "El botón «Revisar…» (también la marca «Duplicado» de una fila, «Ver duplicados…» en el menú contextual, la paleta de comandos con Ctrl + K y el atajo Ctrl + Mayús + D) abre un panel con un grupo por cada conjunto de copias. En cada grupo marcas cuál conservar; los demás se quitarán de la lista. El selector «Conservar» aplica un criterio a todos los grupos: el primero de la lista, el más antiguo, el más reciente, el de una carpeta o conservar todos. «Aplicar a todos los grupos» descarta tus ajustes por grupo (pide confirmación si los hay). El resumen dice cuántos grupos, documentos y cuántos se quitarán. Con Alt + A aplicas a todos y con Ctrl + Intro confirmas." },
      { title: "Deshacer al quitar", text: "Tras quitar duplicados aparece un aviso con «Deshacer» durante 10 segundos; también sirve Ctrl + Z. Cada documento vuelve a su sitio, con su contraseña si la había desbloqueado. Si antes de deshacer cambias la lista (añades, quitas o reordenas), el aviso desaparece: ya no se puede restaurar un orden que dejó de ser el tuyo." },
      { title: "Fechas poco fiables", text: "El criterio «más antiguo» usa la fecha de modificación. Si copiaste los archivos, esa fecha puede ser la de la copia: revisa el panel, que muestra la fecha de cada uno, y ajusta el grupo a mano o usa el criterio de carpeta." },
      { title: "Si la verificación falla", text: "Se muestra el motivo, pero no impide unir." },
      { title: "Solo lectura", text: "Los documentos con restricciones de permisos se marcan «Solo lectura» y un aviso indica cuántos se unirán igualmente." },
    ],
  },
  {
    id: "cancelar",
    title: "Cancelar y pausar",
    icon: PauseCircle,
    lead: "Mientras se une puedes pausar o cancelar sin riesgo para tus originales.",
    points: [
      { title: "Pausar y reanudar", text: "«Pausar» detiene la unión entre un lote y el siguiente: el lote en curso termina antes de que se note la pausa. «Reanudar» continúa." },
      { title: "Cancelar", text: "Detiene la unión. Los lotes ya sellados se conservan; el lote a medias no deja archivos incompletos." },
      { title: "Si la cancelación tarda", text: "Si pasados unos 20 segundos no termina, aparece un aviso y el botón «Cancelar» vuelve a estar disponible para reintentar." },
      { title: "Cerrar durante la unión", text: "Si cierras la ventana mientras se une, la aplicación pregunta: «Seguir uniendo» no cambia nada y «Cancelar y cerrar» cancela la unión (se conservan los lotes ya sellados) y cierra." },
      { title: "Tus originales", text: "Pausar, cancelar o un fallo no modifican ni borran tus PDFs originales. Aunque hayas elegido copiarlos o moverlos, al cancelar no se toca ninguno." },
    ],
  },
  {
    id: "problemas",
    title: "Solución de problemas",
    icon: LifeBuoy,
    lead: "Qué significan los avisos más comunes y qué hacer.",
    points: [
      { title: "«Unir» está desactivado", text: "Al lado del botón aparece el motivo: «Analizando…», «Calculando lotes…», «No hay documentos para unir», «Elige una carpeta en “Guardar en”» o «Nombre del lote: …» si la plantilla no es válida." },
      { title: "«No se pudieron analizar los archivos»", text: "Usa «Reintentar»; si persiste, «Quitar todo» y vuelve a agregarlos." },
      { title: "Un documento figura como pendiente", text: "«Protegido» pide contraseña (escríbela en su fila; ver el tema de contraseñas), «Dañado» o «No se pudo abrir» indican un archivo ilegible, y «0 páginas» un PDF vacío. Ninguno se une; están en el grupo «Pendientes», arriba de la lista." },
      { title: "«Solo en la nube»", text: "Un archivo de OneDrive que solo está en la nube no se abre ni se une, para no descargarlo sin que lo pidas. Descárgalo con «Mantener siempre en este dispositivo» y vuelve a añadirlo." },
      { title: "Exportar el plan", text: "«Exportar plan», junto a «Quitar todo», guarda en un CSV qué documento iría en cada lote y cuáles quedan pendientes, sin unir nada." },
      { title: "Notificación al terminar", text: "Al terminar una unión con la ventana en segundo plano, Windows muestra una notificación. Se desactiva en «Ajustes»." },
      { title: "Un lote falló", text: "El resumen final indica cuántos se sellaron y cuántos fallaron, con el motivo del primero. Si un documento desapareció o cambió de tamaño o de fecha después de analizarse, se excluye de su lote y el aviso lo nombra; el resto del lote sí se une. Si no queda ninguno, ese lote falla. Si el destino no deja escribir (sin permisos, sin espacio o una unidad que no existe), el motivo aparece en el resumen." },
      { title: "Resumen final", text: "«Abrir carpeta» muestra la carpeta de salida y el reporte ya se guardó solo en la carpeta de destino (ahí se indica el nombre) y «Reporte» guarda una copia donde elijas (ver «Reporte y marcadores»). Si elegiste copiar o mover los originales, aquí se dice cuántos y a dónde. «Nuevo lote» empieza de cero. Si hubo pendientes fuera, el título es «Unión terminada con avisos» en vez de «Todo unido correctamente»." },
    ],
  },
];

export const topicById = (id: string): DocTopic | undefined => DOCS.find((t) => t.id === id);

/** Temas que contienen el texto buscado (sin distinguir mayúsculas ni acentos); sin texto, todos. */
export function searchTopics(query: string): DocTopic[] {
  const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const q = norm(query.trim());
  if (!q) return DOCS;
  return DOCS.filter((t) => {
    const items = [...(t.steps ?? []), ...(t.points ?? [])].flatMap((i) => [i.title, i.text]);
    return norm([t.title, t.lead, t.tip ?? "", ...items].join(" ")).includes(q);
  });
}
