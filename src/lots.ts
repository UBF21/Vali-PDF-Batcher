import { effectiveLocale } from "./i18n/detect";
import type { DocInfo, Lot, MergeRequest, Plan, Settings } from "./types";

export type Row =
  | { kind: "pendingHeader"; count: number }
  | { kind: "cut"; lot: Lot }
  | { kind: "doc"; doc: DocInfo; lot: number }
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
    for (const i of lot.docs) rows.push({ kind: "doc", doc: docs[i], lot: lot.n });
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
      inputs: lot.docs.map((i) => ({
        path: docs[i].path,
        password: passwords[docs[i].path] ?? null,
        pages: docs[i].pages ?? 0,
        size: docs[i].size,
        modified: docs[i].modified,
      })),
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
      rules: { maxPages: s.maxPages, maxBytes: s.maxBytes, slackPercent: s.slackPercent, order: s.order, descending: s.descending, recutByWeight: s.recutByWeight },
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
