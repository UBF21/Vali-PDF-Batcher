import type { LanguagePref } from "./i18n/resources";

export type DocStatus = "ok" | "needsPassword" | "wrongPassword" | "corrupt" | "unreadable" | "zeroPages" | "cloudOnly" | "inUse" | "allBlank";
export type OrderKey = "natural" | "name" | "modified" | "created" | "size" | "pages" | "manual";
export type Layout = "flat" | "subfolder";
export type Conflict = "rename" | "skip" | "overwrite";
/** Qué hacer con los originales de los lotes sellados (spec §5.5). */
export type OriginalsMode = "keep" | "copy" | "move";
export const ORIGINALS_MODES: readonly OriginalsMode[] = ["keep", "copy", "move"];

/** Cómo se muestra la lista de documentos: filas o rejilla de miniaturas (spec §5.15). */
export type ViewMode = "list" | "thumbs";
export const VIEW_MODES: readonly ViewMode[] = ["list", "thumbs"];

/** De qué pieza de un documento dividido viene una fila (modo dividir): el rango de páginas del original que cubre. */
export interface PieceInfo {
  /** Posición de la pieza (desde 1) y cuántas piezas tiene el documento. */
  n: number;
  total: number;
  from: number;
  to: number;
  originalPages: number;
  /** Peso del archivo original (el que vio el análisis); el `size` de la pieza es una estimación. */
  originalSize?: number;
}

export interface DocInfo {
  path: string;
  name: string;
  size: number;
  pages: number | null;
  status: DocStatus;
  modified: number;
  /** Fecha de creación (segundos Unix); 0 si el sistema no la da. */
  created?: number;
  /** true = cifrado de permisos: abre con restricciones y se une igualmente. */
  readOnly?: boolean;
  /** Pieza generada por el modo dividir: mismo `path` que el original, `pages` y `size` son los de la pieza (estimados). */
  piece?: PieceInfo | null;
  /** Páginas del archivo que se dejan fuera de la unión por estar en blanco (spec C), desde 1 y ordenadas. Ausente = ninguna. */
  omitPages?: number[];
  /** Firma digital con valor: la unión la copia pero la invalida (spec §17 R2). Ausente (historial antiguo) = no. */
  signed?: boolean;
  /** Formulario XFA: la unión descarta la parte XFA. */
  xfa?: boolean;
  /** Capas (contenido opcional): la unión pierde su configuración y las ocultas pasan a verse. */
  layers?: boolean;
}
/** Lo que la unión no conserva de un documento (firma, XFA, capas): el motor lo recibe y lo devuelve con este nombre. */
export interface DocFeatures {
  signed?: boolean;
  xfa?: boolean;
  layers?: boolean;
}
export interface PlanConfig {
  maxPages: number | null;
  maxBytes: number | null;
  slackPercent: number;
  exceedsIgnoresSlack: boolean;
  /** Modo dividir: los documentos que exceden se parten por páginas en piezas. */
  splitOversized?: boolean;
  /** Optimizar relleno: 0 = apagado; 1–20 = documentos que se miran hacia adelante. */
  fillLookahead?: number;
}
/** Un documento que «optimizar relleno» adelantó: su índice en la lista y su posición original (desde 1, sin contar pendientes). */
export interface Advanced {
  doc: number;
  from: number;
}
export interface Lot {
  n: number;
  docs: number[];
  pages: number;
  estBytes: number;
  exceeds: boolean;
  advanced?: Advanced[];
}
export interface PlanStats {
  lots: number;
  pages: number;
  fill: number;
  estBytes: number;
  low: number;
  exceeds: number;
  /** Aprovechamiento del plan sin optimizar relleno (solo con el modo encendido y límite de páginas). */
  fillBefore?: number | null;
  advanced?: number;
  /** Segundos estimados de la unión (spec §13; `merge_time.rs`). Falta en planes de versiones anteriores. */
  estSeconds?: number;
}
export interface Plan {
  lots: Lot[];
  pending: number[];
  stats: PlanStats;
}
export interface OrderedPlan {
  docs: DocInfo[];
  plan: Plan;
}
export interface MergeInput {
  path: string;
  password: string | null;
  pages: number;
  size: number;
  modified: number;
  /** Páginas que aporta (vacío = todas): una pieza del modo dividir. */
  ranges?: PageRange[];
  piece?: PieceInfo | null;
  /** Posición original si «optimizar relleno» adelantó este documento. */
  fromPos?: number | null;
  /** Páginas detectadas en blanco que NO se omiten (acción «Marcar»): solo para la nota del reporte. */
  blankMarked?: number[];
  /** Firma, XFA o capas detectadas: solo para la nota del reporte. */
  features?: DocFeatures;
}
export interface LotJob {
  n: number;
  inputs: MergeInput[];
  first: string;
  last: string;
  /** Nombre de la carpeta que contiene el primer documento del lote (vacío si no hay). */
  folder: string;
}
export interface MergeRequest {
  lots: LotJob[];
  dest: string;
  template: string;
  layout: Layout;
  conflict: Conflict;
  originals: OriginalsMode;
  /** Carpeta de «procesados»; vacía = `Procesados` dentro del destino. */
  originalsDir: string;
  /** Un marcador por documento de origen dentro de cada lote (spec §5.7). */
  bookmarks: boolean;
  /** Reportes automáticos, metadatos y reglas aplicadas (spec §5.7, §8). */
  extras: RunExtras;
  /** Identidad de la corrida: el motor la repite en `Progress` y `Finished`; la interfaz ignora los eventos de otra corrida. */
  runId?: string;
  /** Pasos sobre cada PDF unido (cifrado, normalizado, verificación). Solo existe en la petición; nunca se guarda. */
  post?: PostProcess;
}
/** Un archivo del destino que la unión sobrescribiría (política «sobrescribir»). */
export interface ConflictFile {
  path: string;
  name: string;
  bytes: number;
}
/** Rango de páginas de un documento (desde 1, inclusivo). */
export interface PageRange {
  from: number;
  to: number;
}
/** Pasos opcionales sobre el PDF unido; cada spec (cifrado, normalizar, verificar) añade los suyos. */
export interface PostProcess {
  verify?: VerifyLevel;
  verifyExhaustive?: boolean;
  normalizeBestEffort?: boolean;
  /** Normalización del tamaño de página (spec F): escala y centra cada página al tamaño elegido. Solo se declara si está encendida. */
  normalize?: NormalizeSpec;
  /** Cifrado de salida AES-256 (spec D). Las claves solo viven en esta petición: nunca se guardan ni vuelven por ningún evento. */
  encrypt?: EncryptSpec;
}
/** Tamaño al que se normalizan las páginas: A4, Carta o el de la primera página del lote. */
export type NormalizeTarget = "a4" | "letter" | "first";
export const NORMALIZE_TARGETS: readonly NormalizeTarget[] = ["a4", "letter", "first"];
/** «Ajustar» cabe entera con márgenes (sin recortar); «rellenar» cubre la página y puede recortar los bordes. */
export type NormalizeMode = "fit" | "fill";
export const NORMALIZE_MODES: readonly NormalizeMode[] = ["fit", "fill"];
/** Lo que pide la interfaz al motor; `keepOrientation = false` es «Forzar vertical». */
export interface NormalizeSpec {
  target: { kind: NormalizeTarget };
  mode: NormalizeMode;
  keepOrientation: boolean;
}
/** Qué tan a fondo se revisa cada PDF unido (spec H): rápida (por defecto), estándar o completa. */
export type VerifyLevel = "fast" | "standard" | "full";
export const VERIFY_LEVELS: readonly VerifyLevel[] = ["fast", "standard", "full"];
/** Cifrado de salida: clave para abrir y/o clave de permisos, y qué se permite hacer con el PDF. */
export interface EncryptSpec {
  user?: string;
  owner?: string;
  print: boolean;
  copy: boolean;
  modify: boolean;
  annotate: boolean;
  assemble: boolean;
}
/** Lo que se verificó de un lote sellado (los valores del motor): `fast` no se informa. */
export type LotVerified = "fast" | "standard" | "full" | "partial" | "failed";
/** Un pendiente que quedó fuera del plan, para `Pendientes_…csv` (sin contraseñas). */
export interface LeftOutRef {
  path: string;
  name: string;
  status: DocStatus;
}
export interface RunExtras {
  /** Idioma de los textos que escribe el motor (reportes y avisos): `es` o `en`. */
  locale: string;
  /** «Verificar duplicados» activo: el reporte lleva la huella sha256 de cada documento. */
  hashes: boolean;
  /** Escribir también `Resumen_…csv`. */
  summary: boolean;
  /** Añadir el nombre del lote y la fecha como metadatos del PDF unido. */
  metadata: boolean;
  /** Primera página de cada lote con el índice de documentos (spec §5.7). */
  indexSheet: boolean;
  leftOut: LeftOutRef[];
  /** Lotes cuyo único documento excede el límite. */
  exceeds: number[];
  rules: {
    maxPages: number | null;
    maxBytes: number | null;
    slackPercent: number;
    order: OrderKey;
    descending: boolean;
    recutByWeight: boolean;
    fillLookahead?: number;
    splitOversized?: boolean;
    /** Páginas en blanco (spec C): solo se declara cuando está encendida. */
    blankAction?: "mark" | "omit";
  };
  /** Esta corrida repite lotes fallidos de otra (P4). Solo existe en un reintento. */
  retry?: RetryRef;
}
/** Identidad de un reintento de lotes fallidos: espejo de `report::RetryInfo` del motor. */
export interface RetryRef {
  /** `runId` de la corrida original. */
  of: string;
  /** 1 a 5. */
  attempt: number;
  /** Lotes del plan original: `{total}` de la plantilla. */
  totalLots: number;
  /** Inicio de la corrida original (RFC 3339): el reloj con el que se nombraron los lotes. */
  stamp: string;
}
export interface AnalyzeProgress {
  done: number;
  total: number;
}
export interface LotMark {
  n: number;
  status: LotStatus;
  /** 1 = el lote del plan; 2.. = partes extra de un re-corte por peso (3b, 3c…). Ausente = 1. */
  part?: number;
}
/**
 * Progreso real de la unión. `phase` es lo que el motor anuncia: analyze, group, merge (un lote empieza), index (hoja índice),
 * seal (un lote terminó) y, ya sin lotes, save, originals y reports. `outcomes` dice qué pasó con cada lote ya tratado.
 */
/** El documento que se está verificando o uniendo ahora (solo el nombre del archivo, nunca la ruta). */
export interface DocProgress {
  name: string;
  /** Posición (desde 1) dentro del lote en unión, o dentro de toda la lista al verificar. */
  index: number;
  total: number;
  lot: number;
  /** Fracción de las páginas del lote ya unidas (0 a 1). */
  fraction: number;
}
/** ¿Cabe la unión en el disco? Lo que responde `estimate_space` antes de empezar. */
export interface SpaceCheck {
  needed: number;
  /** null = no se pudo medir: no bloquea. */
  free: number | null;
  volume: string;
  ok: boolean;
  /** Menos del 5 % de lo necesario: no se ofrece «Unir de todos modos». */
  critical: boolean;
}
export interface Progress {
  phase: string;
  lot: number;
  lotsTotal: number;
  pdfsDone: number;
  pagesDone: number;
  lotsSealed: number;
  pct: number;
  outcomes: LotMark[];
  /** Partes extra creadas por re-cortes por peso hasta ahora (ya contadas en `lotsTotal`). Ausente = 0. */
  extraLots?: number;
  /** Corrida a la que pertenece este progreso (ausente en eventos antiguos). */
  runId?: string;
  /** Documento en curso (ausente en eventos antiguos o fuera de verificar/unir). */
  doc?: DocProgress;
  /** El motor está detenido esperando que se reanude (ausente en eventos antiguos: se da por confirmada la pausa pedida). */
  paused?: boolean;
  /** Documentos que cambiaron desde el análisis y quedaron fuera al verificar. */
  excluded?: number;
  /** Nombre final (sin extensión) del lote que se fija o se une. */
  lotName?: string;
}
export type LotStatus = "sealed" | "skipped" | "failed";
/** Lo que pasó con el original de un documento: su nuevo lugar si se copió o movió, o el motivo si no. */
export interface OriginalOutcome {
  target: string | null;
  error: string | null;
  /** El mismo motivo con código: se traduce al idioma actual (si falta, vale `error`). */
  errorMsg?: EngineMsg | null;
}
/** Un documento de origen dentro de un lote (spec §8.2). */
export interface LotDoc {
  name: string;
  path: string;
  pages: number;
  /** Primera y última página que ocupa en el lote (desde 1). */
  startPage: number;
  endPage: number;
  /** Pieza de un documento dividido (ausente si entró entero). */
  piece?: PieceInfo | null;
  /** Posición original si «optimizar relleno» adelantó el documento. */
  fromPos?: number | null;
  /** Páginas del archivo que se dejaron fuera por estar en blanco. */
  omitted?: number[];
  /** Páginas detectadas en blanco que no se omitieron. */
  blankMarked?: number[];
  /** Firma, XFA o capas del original, que la unión no conserva. */
  features?: DocFeatures;
  size: number | null;
  /** Huella SHA-256 (hex) del contenido; solo si «Verificar duplicados» estaba activo. */
  sha256?: string | null;
  original?: OriginalOutcome | null;
}
/** Mensaje del motor con código y parámetros: la interfaz lo traduce al idioma ACTUAL (`engine.*` del catálogo). */
export interface EngineMsg {
  code: string;
  params?: Record<string, string>;
}
/** Un lote que pesó más que el límite y se dividió (spec re-corte). Solo bytes y contadores. */
export interface RecutInfo {
  /** Peso real del primer intento del lote original (el que superó el límite). */
  firstBytes: number;
  limitBytes: number;
  attempts: number;
  /** Esta parte es la inicial. */
  head: boolean;
  /** Cuántas partes salieron del lote original. */
  parts: number;
}
export interface LotResult {
  n: number;
  /** 1 = el lote del plan; 2.. = continuaciones de un re-corte (3b, 3c…). Ausente = 1. */
  part?: number;
  /** Presente si este lote es una parte de un lote re-cortado por peso real. */
  recut?: RecutInfo | null;
  errorMsg?: EngineMsg | null;
  warningMsgs?: EngineMsg[];
  file: string | null;
  /** Ruta completa del PDF sellado. */
  output?: string | null;
  pages: number;
  bytes: number;
  status: LotStatus;
  error: string | null;
  /** Aviso de un lote sellado que quedó sin algo accesorio (p. ej. sin marcadores). */
  warning?: string | null;
  /** El único documento del lote excede el límite. */
  exceeds?: boolean;
  /** Páginas de la hoja índice antepuesta al lote (0 o ausente = sin hoja); `pages` ya las cuenta. */
  indexPages?: number;
  docs?: LotDoc[];
  /** El PDF sellado va cifrado con AES-256. Solo un booleano: ninguna clave viaja de vuelta. */
  encrypted?: boolean;
  /** Qué se verificó de verdad; ausente con el nivel rápido. */
  verified?: LotVerified | null;
  /** Este lote se volvió a intentar tras fallar (P4). Solo lo pone la interfaz al fusionar un reintento; el motor no lo envía. */
  retried?: boolean;
}
/** Lo que dice un resultado fusionado sobre el último reintento (P4): qué se repitió y cuántos lotes quedaron sellados. */
export interface RetrySummary {
  /** Reintentos hechos sobre esta corrida (el último incluido). */
  attempts: number;
  /** Lotes que se volvieron a intentar en el último. */
  requested: number;
  /** De ellos, los que quedaron sellados. */
  sealed: number;
}
export interface Finished {
  results: LotResult[];
  cancelled: boolean;
  error: string | null;
  /** Qué se hizo con los originales y dónde; ausente si se dejaron o no hubo nada que hacer. */
  originals?: { mode: OriginalsMode; dir: string } | null;
  /** Reportes CSV que el motor escribió en el destino; ausente si ningún lote se selló. */
  reports?: AutoReports | null;
  /** Corrida a la que pertenece el resultado (ausente en eventos antiguos). */
  runId?: string;
  /** Reloj con el que el motor nombró los lotes (RFC 3339); un reintento lo repite para conservar `{fecha}` y `{hora}`. */
  startedAt?: string;
  /** Presente solo en un resultado fusionado tras reintentar lotes fallidos; lo pone la interfaz. */
  retry?: RetrySummary;
}
export type ReportKind = "report" | "pending" | "summary";
export interface AutoReports {
  dir: string;
  files: { kind: ReportKind; path: string }[];
  /** Avisos de lo que no se pudo escribir (la unión no falla por eso). */
  errors: string[];
}
/** Páginas en blanco (spec C). */
export type BlankAction = "none" | "mark" | "omit";
export const BLANK_ACTIONS: readonly BlankAction[] = ["none", "mark", "omit"];
export type BlankSensitivity = "strict" | "normal" | "loose";
export const BLANK_SENSITIVITIES: readonly BlankSensitivity[] = ["strict", "normal", "loose"];
/** blank: sin contenido (se omite por defecto) · almostAnnots: casi vacía con anotaciones · almostInk: casi vacía con algo de tinta o texto. */
export type BlankKind = "blank" | "almostAnnots" | "almostInk";
export interface BlankPage {
  page: number;
  kind: BlankKind;
  inkPpm: number;
}
/** Lo que la detección encontró en un documento; `error` si no se pudo medir (cifrado sin clave, dañado, cambió mientras se medía…). */
export interface BlankResult {
  path: string;
  pages: BlankPage[];
  scanned: number;
  size: number;
  modified: number;
  error?: EngineMsg | null;
}
/** Idioma elegido en Ajustes: seguir al de Windows (por defecto) o fijar uno. */
export type { LanguagePref } from "./i18n/resources";
export type ThemeMode = "system" | "light" | "dark";
export const THEME_MODES: readonly ThemeMode[] = ["system", "light", "dark"];
/** Secciones plegables del panel de reglas. */
export const RULE_SECTIONS = ["limits", "order", "output", "extras"] as const;
export type RuleSection = (typeof RULE_SECTIONS)[number];
export interface Settings {
  maxPages: number | null;
  maxBytes: number | null;
  slackPercent: number;
  exceedsIgnoresSlack: boolean;
  order: OrderKey;
  descending: boolean;
  layout: Layout;
  conflict: Conflict;
  template: string;
  destination: string;
  /** Última carpeta de destino usada (P2): solo una ruta local, sin secretos; no entra en los perfiles. */
  lastDestination: string;
  checkDuplicates: boolean;
  originals: OriginalsMode;
  originalsDir: string;
  bookmarks: boolean;
  /** Guardar también `Resumen_…csv` con los totales y las reglas de la corrida. */
  summary: boolean;
  /** Añadir el nombre del lote y la fecha como metadatos del PDF unido. */
  lotMetadata: boolean;
  /** Hoja índice al inicio de cada lote. */
  indexSheet: boolean;
  /** Cifrar los lotes con AES-256 (regla de perfil, spec D). Solo los interruptores: la clave se pide al unir y no se guarda nunca. */
  encryptOutput: boolean;
  /** Permisos del PDF cifrado (reglas de perfil). */
  encryptPrint: boolean;
  encryptCopy: boolean;
  encryptModify: boolean;
  encryptAnnotate: boolean;
  encryptAssemble: boolean;
  /** Qué tan a fondo se verifica cada lote sellado (regla de perfil, spec H): rápida por defecto. */
  verifyLevel: VerifyLevel;
  /** Verificación sin muestreo en lotes enormes. */
  verifyExhaustive: boolean;
  /** Modo dividir (regla de perfil): los documentos que exceden se parten en piezas. Apagado por defecto. */
  splitOversized: boolean;
  /** El usuario ya confirmó el aviso de «Dividir documentos» (preferencia de la interfaz: no entra en los perfiles). */
  splitAck: boolean;
  /** Optimizar relleno (regla de perfil): si un documento no cabe, se busca entre los siguientes uno que sí. Apagado por defecto. */
  fillOptimize: boolean;
  /** Cuántos documentos se miran hacia adelante (1–20). */
  fillLookahead: number;
  /** Páginas en blanco (regla de perfil, spec C): no hacer nada, solo marcarlas u omitirlas de la unión. Apagado por defecto. */
  blankAction: BlankAction;
  /** Qué tan estricta es la detección. */
  blankSensitivity: BlankSensitivity;
  /** Omitir las páginas en blanco SIN abrir la hoja de revisión (las «casi en blanco» siguen conservadas). */
  blankAutoOmit: boolean;
  /** Normalizar el tamaño de página (regla de perfil, spec F). Apagado por defecto: la salida no cambia. */
  normalizeSize: boolean;
  /** Tamaño objetivo de la normalización. */
  normalizeTarget: NormalizeTarget;
  /** Ajustar (sin recortar) o rellenar (puede recortar). */
  normalizeMode: NormalizeMode;
  /** Respetar la orientación de cada página (true) o forzar vertical (false). */
  normalizeKeepOrientation: boolean;
  /** El usuario ya confirmó el aviso de «Rellenar» (preferencia de la interfaz: no entra en los perfiles). */
  fillAck: boolean;
  /** Vista de la lista de documentos: filas o miniaturas. */
  view: ViewMode;
  /** true cuando el usuario ya vio (o saltó) la bienvenida de primera vez. */
  onboarded: boolean;
  /** Tema de la interfaz: el del sistema, claro u oscuro. */
  theme: ThemeMode;
  /** Idioma de la interfaz (preferencia de la app, no una regla: no entra en los perfiles). */
  language: LanguagePref;
  /** «Re-cortar por peso real»: si el PDF unido pesa más que el límite de peso, se divide ese lote y se vuelve a unir. Es una regla. */
  recutByWeight: boolean;
  /** Al cargar una carpeta, incluir también sus subcarpetas (spec §5.1). Preferencia de la app: no entra en los perfiles. */
  includeSubfolders: boolean;
  /** Avisar con una notificación de Windows al terminar una unión si la ventana no tiene el foco (spec §5.20). */
  notifyOnFinish: boolean;
  /** «Mantener en la bandeja al cerrar»: la X oculta la ventana a la bandeja del sistema en vez de cerrar la app. Apagado por defecto. Preferencia de la app: no entra en los perfiles. */
  keepInTray: boolean;
  /** Secciones del panel de reglas que están abiertas (preferencia de la interfaz, no una regla: no entra en los perfiles). */
  rulesOpen: RuleSection[];
  /** ¿El panel de reglas (derecha, o abajo en ventana angosta) está visible? Se abre y cierra con el botón «Reglas» de la barra de destino. */
  rulesPanelOpen: boolean;
  /** Ancho del panel de reglas como porcentaje del área de trabajo (se recuerda al redimensionarlo). */
  rulesPanelSize: number;
}
export const DEFAULT_SETTINGS: Settings = {
  maxPages: 50,
  maxBytes: null,
  slackPercent: 5,
  exceedsIgnoresSlack: true,
  order: "natural",
  descending: false,
  layout: "flat",
  conflict: "rename",
  template: "Lote_{n:3}_p{paginas}",
  destination: "",
  lastDestination: "",
  checkDuplicates: false,
  originals: "keep",
  originalsDir: "",
  bookmarks: true,
  summary: false,
  lotMetadata: false,
  indexSheet: false,
  encryptOutput: false,
  encryptPrint: true,
  encryptCopy: true,
  encryptModify: false,
  encryptAnnotate: true,
  encryptAssemble: false,
  verifyLevel: "fast",
  verifyExhaustive: false,
  splitOversized: false,
  splitAck: false,
  fillOptimize: false,
  fillLookahead: 5,
  blankAction: "none",
  blankSensitivity: "normal",
  blankAutoOmit: false,
  normalizeSize: false,
  normalizeTarget: "a4",
  normalizeMode: "fit",
  normalizeKeepOrientation: true,
  fillAck: false,
  view: "list",
  onboarded: false,
  theme: "system",
  language: "system",
  recutByWeight: true,
  includeSubfolders: true,
  notifyOnFinish: true,
  keepInTray: false,
  rulesOpen: ["limits"],
  rulesPanelOpen: true,
  rulesPanelSize: 28,
};

/** Estado de una carpeta para sugerirla como destino (`dir_status`): existe, se puede escribir y es local. */
export interface DirStatus {
  exists: boolean;
  writable: boolean;
  local: boolean;
}

/** Estado de la bandeja del sistema que expone Rust (`set_tray_prefs` / `tray_status`). */
export interface TrayStatus {
  /** Ajuste «Mantener en la bandeja al cerrar» que conoce Rust. */
  keep: boolean;
  /** ¿Existe el icono en la bandeja? */
  active: boolean;
  /** ¿Está visible la ventana principal? */
  visible: boolean;
  /** Idioma vigente de los textos de la bandeja y los textos aplicados. */
  locale: string;
  labels: { open: string; exit: string; tooltip: string };
}

/** PDFs de práctica que crea el motor (`create_sample_pdfs`). */
export interface SampleSet {
  paths: string[];
  /** Contraseña del PDF cifrado de práctica; la define el motor. */
  password: string;
  /** Nombre del PDF cifrado. */
  encrypted: string;
  /** Nombre del PDF que no se puede abrir. */
  damaged: string;
  /** Carpeta de salida sugerida si el usuario aún no eligió destino. */
  destination: string;
}

/** Pendiente que quedó fuera de una unión (sin contraseña): lo justo para listarlo, reportarlo y reintentarlo. */
export interface LeftOut {
  path: string;
  name: string;
  status: DocStatus;
}

/** Metadatos del panel de detalle de un documento (spec §5.15); espejo de `thumbs::DocumentDetails`. */
export interface DocumentDetails {
  pages: number | null;
  /** Tamaño de la primera página en puntos (1/72 de pulgada). */
  pageWidthPt: number | null;
  pageHeightPt: number | null;
  /** Formato reconocido («A4», «Carta»…), con «horizontal» si va apaisada. */
  pageFormat: string | null;
  pdfVersion: string | null;
  encrypted: boolean;
  /** Algoritmo de cifrado («AES-256»…) si se conoce. */
  encryption: string | null;
  /** Cifrado y sin la contraseña correcta: no se pudo leer el contenido. */
  locked: boolean;
  /** Por qué no se pudo leer (dañado, ilegible). */
  problem: string | null;
  /** El mismo problema con código: se traduce al idioma actual (si falta, vale `problem`). */
  problemMsg?: EngineMsg | null;
  size: number;
  /** Fecha de modificación en segundos Unix. */
  modified: number;
  /** Metadatos del PDF (Info): solo se muestran si el motor los entrega. */
  title?: string | null;
  author?: string | null;
  producer?: string | null;
  creator?: string | null;
}
