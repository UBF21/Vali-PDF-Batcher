import { ArrowDownUp, CopyCheck, FilePlus2, FileSignature, Gauge, LifeBuoy, Lightbulb, Lock, PauseCircle } from "lucide-react";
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
    lead: "Vali-PDF-Batcher une muchos PDFs en lotes, con un límite de páginas o de peso por lote. Tus PDFs originales no se tocan: los lotes se guardan como archivos nuevos.",
    steps: [
      { title: "Elige tus PDFs o una carpeta", text: "Arrástralos a la ventana o usa «Buscar PDFs» y «Elegir carpeta». Puedes sumar más antes de unir." },
      { title: "Revisa los lotes y los pendientes", text: "La lista muestra qué documentos van en cada lote y cuáles quedan pendientes (protegidos, dañados o sin páginas) y no se unirán. En «Reglas» ajustas límites, orden y nombre." },
      { title: "Une", text: "Elige la carpeta en «Guardar en» y pulsa «Unir». Verás el avance y, al final, un resumen con acceso a la carpeta y a un reporte." },
    ],
    shortcuts: [
      ["Ctrl + 1", "Ir a Lotes"],
      ["Ctrl + 2", "Ir a Ayuda"],
      ["Ctrl + B", "Plegar o expandir el menú lateral"],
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
      { title: "Elegir una carpeta", text: "Se buscan los PDFs que contiene, incluidas sus subcarpetas. Se reconocen por su contenido, no por la extensión." },
      { title: "Quitar un documento", text: "Cada fila tiene su papelera «Quitar». Con la fila enfocada también sirve la tecla Supr." },
      { title: "Quitar varios a la vez", text: "Marca la casilla de cada fila (o «Seleccionar todo») y pulsa «Quitar seleccionados»; la barra de arriba indica cuántas llevas. «Quitar todo» vacía la lista y olvida las contraseñas escritas." },
      { title: "Abrir ubicación", text: "El icono de carpeta de cada fila abre el Explorador de Windows con ese PDF seleccionado. Es útil para comprobar de dónde viene un documento o revisar uno dañado." },
      { title: "Pendientes arriba", text: "Los documentos que no se pueden unir (protegidos, dañados, sin páginas) aparecen en el grupo «Pendientes», encima de los lotes, para que los veas antes de unir." },
      { title: "Si no aparece nada", text: "Aparece el aviso «No se encontraron archivos PDF en lo que seleccionaste.» cuando lo elegido no contiene ninguno." },
    ],
  },
  {
    id: "limites",
    title: "Límites y lotes",
    icon: Gauge,
    lead: "Los lotes se arman en el orden de la lista y se cierran cuando el siguiente documento ya no cabe. Un documento nunca se parte entre dos lotes.",
    points: [
      { title: "Máx. páginas por lote", text: "Por defecto 50. Déjalo vacío para no limitar por páginas." },
      { title: "Máx. peso por lote (MB)", text: "Límite de tamaño del lote. El peso mostrado (≈) es una estimación: el real puede variar al unir." },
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
    id: "contrasenas",
    title: "PDFs con contraseña",
    icon: Lock,
    lead: "Un PDF con contraseña queda en los pendientes hasta que escribas su clave; puedes desbloquearlo o unir sin él.",
    points: [
      { title: "Un campo por documento", text: "Cada PDF protegido muestra en su fila un campo de contraseña y el botón «Probar» (también funciona Enter). Al acertar, el documento entra en el plan y los lotes se recalculan." },
      { title: "Contraseña incorrecta", text: "Si no coincide aparece «Contraseña incorrecta» en esa fila. Puedes intentarlo las veces que quieras: no hay límite." },
      { title: "Contraseña común", text: "Si varios PDFs comparten clave, escríbela una vez en «Contraseña común» y pulsa «Aplicar a todos»: se prueba en todos los pendientes protegidos y desbloquea los que la aceptan; los demás quedan como estaban." },
      { title: "Puedes unir sin resolverlos", text: "Los pendientes que no desbloquees se quedan fuera de los lotes; el resto se une con normalidad. Al terminar, el resultado dice «Unión terminada con avisos» y lista cuáles quedaron fuera y por qué (Protegido, Dañado, No se pudo abrir o Sin páginas); también salen en el reporte." },
      { title: "Reintentar pendientes", text: "En ese resultado, «Reintentar pendientes» vuelve a la revisión con solo esos documentos: escribe su contraseña, quita los que no tengan arreglo y únelos en un lote nuevo. Los lotes ya sellados no se tocan." },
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
      { title: "Quitar duplicados", text: "El botón «Quitar duplicados» saca de la lista las copias marcadas. Sigues teniendo los archivos originales." },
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
      { title: "Tus originales", text: "Pausar, cancelar o un fallo no modifican ni borran tus PDFs originales." },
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
      { title: "Un lote falló", text: "El resumen final indica cuántos se sellaron y cuántos fallaron, con el motivo del primero. Si un original cambió de tamaño o de fecha después de analizarse, ese lote no se une: vuelve a agregar los archivos." },
      { title: "Resumen final", text: "«Abrir carpeta» muestra la carpeta de salida y «Reporte» guarda un archivo CSV con el resultado de cada lote y los pendientes que quedaron fuera. «Nuevo lote» empieza de cero. Si hubo pendientes fuera, el título es «Unión terminada con avisos» en vez de «Todo unido correctamente»." },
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
