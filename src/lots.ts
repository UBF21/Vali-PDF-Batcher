import { effectiveLocale } from "./i18n/detect";
import { effectiveLookahead } from "./settings";
import type { DocInfo, Lot, MergeRequest, Plan, Settings } from "./types";

/**
 * Identidad de una fila de documento. Con el modo dividir varias filas comparten la ruta del original, así que una pieza se
 * distingue por su rango. Sin pieza es la ruta: todo lo que se indexa por ruta (miniaturas, contraseñas, duplicados, selección)
 * sigue siendo del ORIGINAL; esta clave es solo para la identidad de la fila (foco, desplazamiento, claves de React).
 */
export const docKey = (d: Pick<DocInfo, "path" | "piece">): string => (d.piece ? `${d.path}#${d.piece.from}-${d.piece.to}` : d.path);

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
export function buildMergeRequest(docs: DocInfo[], plan: Plan, s: Settings, passwords: Record<string, string> = {}): MergeRequest {
  return {
    lots: plan.lots.map((lot) => ({
      n: lot.n,
      inputs: lot.docs.map((i) => {
        const d = docs[i];
        const from = lot.advanced?.find((a) => a.doc === i)?.from;
        // Una pieza se une como un rango del original: `pages` y `size` son los del ARCHIVO (lo que el análisis vio y la unión comprueba).
        return {
          path: d.path,
          password: passwords[d.path] ?? null,
          pages: d.piece?.originalPages ?? d.pages ?? 0,
          size: d.piece?.originalSize || d.size,
          modified: d.modified,
          ...(d.piece ? { ranges: [{ from: d.piece.from, to: d.piece.to }], piece: d.piece } : {}),
          ...(from !== undefined ? { fromPos: from } : {}),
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
