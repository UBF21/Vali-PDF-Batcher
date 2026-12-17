import { effectiveLocale } from "./i18n/detect";
import { effectiveLookahead } from "./settings";
import { featuresOf } from "./mergeLoss";
import type { DocInfo, EncryptSpec, NormalizeSpec, Lot, MergeRequest, PageRange, Plan, PostProcess, Settings } from "./types";

/** Las claves del cifrado de salida: solo existen entre el diálogo y la petición de unir (nunca en estado, ajustes ni historial). */
export interface EncryptSecret {
  user?: string;
  owner?: string;
}

/**
 * Pasos sobre cada PDF unido según los ajustes: verificación (si no es la rápida) y cifrado (si se pidió y hay clave).
 * Con todo por defecto devuelve `undefined` y la petición es idéntica a la de siempre.
 */
export function postOf(s: Settings, secret?: EncryptSecret): PostProcess | undefined {
  const post: PostProcess = {};
  if (s.verifyLevel !== "fast") {
    post.verify = s.verifyLevel;
    if (s.verifyExhaustive) post.verifyExhaustive = true;
  }
  if (s.encryptOutput && secret && (secret.user || secret.owner)) {
    const encrypt: EncryptSpec = { print: s.encryptPrint, copy: s.encryptCopy, modify: s.encryptModify, annotate: s.encryptAnnotate, assemble: s.encryptAssemble };
    if (secret.user) encrypt.user = secret.user;
    if (secret.owner) encrypt.owner = secret.owner;
    post.encrypt = encrypt;
  }
  if (s.normalizeSize) {
    const normalize: NormalizeSpec = { target: { kind: s.normalizeTarget }, mode: s.normalizeMode, keepOrientation: s.normalizeKeepOrientation };
    post.normalize = normalize;
  }
  return Object.keys(post).length > 0 ? post : undefined;
}

/**
 * Identidad de una fila de documento. Con el modo dividir varias filas comparten la ruta del original, así que una pieza se
 * distingue por su rango. Sin pieza es la ruta: todo lo que se indexa por ruta (miniaturas, contraseñas, duplicados, selección)
 * sigue siendo del ORIGINAL; esta clave es solo para la identidad de la fila (foco, desplazamiento, claves de React).
 */
export const docKey = (d: Pick<DocInfo, "path" | "piece">): string => (d.piece ? `${d.path}#${d.piece.from}-${d.piece.to}` : d.path);

/** Páginas distintas de `omit` que caen dentro de `1..=pages`. */
const omittedWithin = (pages: number, omit: number[] | undefined): number => new Set((omit ?? []).filter((p) => Number.isInteger(p) && p >= 1 && p <= pages)).size;

/**
 * Páginas que un documento aporta a la unión: las del archivo menos las omitidas (en blanco). Una pieza del modo dividir ya trae solo las
 * suyas (las omitidas se descontaron al dividir), así que no se restan otra vez. Espejo de `DocInfo::effective_pages` del motor.
 */
export const effectivePages = (d: Pick<DocInfo, "pages" | "piece" | "omitPages">): number => {
  const pages = d.pages ?? 0;
  return d.piece ? pages : pages - omittedWithin(pages, d.omitPages);
};

/**
 * Rangos (ordenados, sin solaparse) que quedan de `from..=to` al quitar las páginas `omit`; vacío si no se omite nada de ese tramo
 * (= «todas»). Espejo de `blank::keep_ranges` del motor.
 */
export function keepRanges(from: number, to: number, omit: number[]): PageRange[] {
  const gone = [...new Set(omit.filter((p) => p >= from && p <= to))].sort((a, b) => a - b);
  if (gone.length === 0) return [];
  const out: PageRange[] = [];
  let start = from;
  for (const g of gone) {
    if (g > start) out.push({ from: start, to: g - 1 });
    start = g + 1;
  }
  if (start <= to) out.push({ from: start, to });
  return out;
}

export type Row =
  | { kind: "pendingHeader"; count: number }
  | { kind: "cut"; lot: Lot }
  /** `advancedFrom`: posición original (desde 1) si «optimizar relleno» adelantó este documento. */
  | { kind: "doc"; doc: DocInfo; lot: number; advancedFrom?: number }
  | { kind: "pending"; doc: DocInfo };

export function buildRows(docs: DocInfo[], plan: Plan): Row[] {
  const rows: Row[] = [];
  // Los pendientes van arriba (§6.2): es lo que el usuario tiene que resolver antes de unir.
  if (plan.pending.length > 0) {
    rows.push({ kind: "pendingHeader", count: plan.pending.length });
    for (const i of plan.pending) rows.push({ kind: "pending", doc: docs[i] });
  }
  for (const lot of plan.lots) {
    rows.push({ kind: "cut", lot });
    const advanced = new Map((lot.advanced ?? []).map((a) => [a.doc, a.from]));
    for (const i of lot.docs) rows.push({ kind: "doc", doc: docs[i], lot: lot.n, ...(advanced.has(i) ? { advancedFrom: advanced.get(i) } : {}) });
  }
  return rows;
}

const stem = (name: string) => name.replace(/\.pdf$/i, "");

/** Último componente del directorio padre (acepta `/` y `\`); vacío si la ruta no tiene carpeta. */
const folderOf = (path: string) => path.split(/[/\\]/).slice(0, -1).pop() ?? "";

/**
 * `passwords` (ruta → contraseña) es el estado de sesión en memoria: solo se copia a `MergeInput.password`
 * de los documentos que tienen una; no viaja en ningún otro campo del request.
 */
export function buildMergeRequest(
  docs: DocInfo[],
  plan: Plan,
  s: Settings,
  passwords: Record<string, string> = {},
  /** Páginas detectadas en blanco que NO se omiten (acción «Marcar»), por ruta: solo para la nota del reporte. */
  blankMarked: Record<string, number[]> = {},
  /** Claves de cifrado de salida: solo al lanzar la unión, directo desde el diálogo. */
  secret?: EncryptSecret,
): MergeRequest {
  const post = postOf(s, secret);
  return {
    lots: plan.lots.map((lot) => ({
      n: lot.n,
      inputs: lot.docs.map((i) => {
        const d = docs[i];
        const from = lot.advanced?.find((a) => a.doc === i)?.from;
        // Una pieza se une como un rango del original: `pages` y `size` son los del ARCHIVO (lo que el análisis vio y la unión comprueba).
        // Las páginas omitidas (en blanco) son el complemento de los rangos, dentro de la pieza o del archivo entero.
        const [lo, hi] = d.piece ? [d.piece.from, d.piece.to] : [1, d.pages ?? 0];
        const kept = d.omitPages?.length ? keepRanges(lo, hi, d.omitPages) : [];
        const ranges = kept.length > 0 ? kept : d.piece ? [{ from: d.piece.from, to: d.piece.to }] : [];
        const marked = (blankMarked[d.path] ?? []).filter((p) => p >= lo && p <= hi);
        const features = featuresOf(d);
        return {
          path: d.path,
          password: passwords[d.path] ?? null,
          pages: d.piece?.originalPages ?? d.pages ?? 0,
          size: d.piece?.originalSize || d.size,
          modified: d.modified,
          ...(ranges.length > 0 ? { ranges } : {}),
          ...(d.piece ? { piece: d.piece } : {}),
          ...(marked.length > 0 ? { blankMarked: marked } : {}),
          ...(from !== undefined ? { fromPos: from } : {}),
          ...(features ? { features } : {}),
        };
      }),
      first: stem(docs[lot.docs[0]].name),
      last: stem(docs[lot.docs[lot.docs.length - 1]].name),
      folder: folderOf(docs[lot.docs[0]].path),
    })),
    dest: s.destination,
    template: s.template,
    layout: s.layout,
    conflict: s.conflict,
    originals: s.originals,
    originalsDir: s.originalsDir,
    bookmarks: s.bookmarks,
    ...(post ? { post } : {}),
    extras: {
      locale: effectiveLocale(s.language),
      hashes: s.checkDuplicates,
      summary: s.summary,
      metadata: s.lotMetadata,
      indexSheet: s.indexSheet,
      leftOut: plan.pending.map((i) => ({ path: docs[i].path, name: docs[i].name, status: docs[i].status })),
      exceeds: plan.lots.filter((lot) => lot.exceeds).map((lot) => lot.n),
      rules: {
        maxPages: s.maxPages,
        maxBytes: s.maxBytes,
        slackPercent: s.slackPercent,
        order: s.order,
        descending: s.descending,
        recutByWeight: s.recutByWeight,
        // Solo se declaran cuando están encendidas: con ambas apagadas la petición es idéntica a la de siempre.
        ...(effectiveLookahead(s) > 0 ? { fillLookahead: effectiveLookahead(s) } : {}),
        ...(s.splitOversized ? { splitOversized: true } : {}),
        ...(s.blankAction !== "none" ? { blankAction: s.blankAction } : {}),
      },
    },
  };
}

export function canStart(s: {
  phase: "idle" | "running" | "finished";
  previewing: boolean;
  planPending: boolean;
  lotsCount: number;
}): boolean {
  return s.phase === "idle" && !s.previewing && !s.planPending && s.lotsCount > 0;
}

/**
 * Documentos de una sola página que exceden por peso con el modo dividir encendido: no se pueden partir y siguen como «excede»
 * (spec B §4). Cuenta los lotes «excede» con una única página sin pieza.
 */
export function unsplittableCount(docs: DocInfo[], plan: Plan | null, splitOn: boolean): number {
  if (!splitOn || !plan) return 0;
  return plan.lots.filter((l) => l.exceeds && l.docs.length === 1 && docs[l.docs[0]]?.pages === 1 && !docs[l.docs[0]]?.piece).length;
}
