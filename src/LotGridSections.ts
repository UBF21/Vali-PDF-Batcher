import { effectivePages, type Row } from "./lots";
import type { DocInfo, Lot } from "./types";

export type Header = { kind: "pending"; count: number } | { kind: "lot"; lot: Lot };

/** Una tarjeta: el documento, su número de orden en el lote y el rango de páginas que ocupa (nulos en los pendientes). */
export interface Item {
  doc: DocInfo;
  order: number | null;
  range: { from: number; to: number } | null;
  /** Posición original (desde 1) si «optimizar relleno» adelantó el documento. */
  advancedFrom?: number;
}

export interface Section {
  header: Header;
  items: Item[];
}

/** Las mismas filas que la lista, agrupadas: los pendientes y cada lote con su chip de corte. */
export function sectionsOf(rows: Row[]): Section[] {
  const out: Section[] = [];
  let offset = 1;
  for (const r of rows) {
    if (r.kind === "pendingHeader") out.push({ header: { kind: "pending", count: r.count }, items: [] });
    else if (r.kind === "cut") {
      out.push({ header: { kind: "lot", lot: r.lot }, items: [] });
      offset = 1;
    } else if (r.kind === "pending") out.at(-1)?.items.push({ doc: r.doc, order: null, range: null });
    else {
      const section = out.at(-1);
      const pages = effectivePages(r.doc);
      section?.items.push({
        doc: r.doc,
        order: (section.items.length ?? 0) + 1,
        range: { from: offset, to: offset + Math.max(pages, 1) - 1 },
        ...(r.advancedFrom !== undefined ? { advancedFrom: r.advancedFrom } : {}),
      });
      offset += pages;
    }
  }
  return out;
}

/** Número del lote al que pertenece una sección (0 para los pendientes). */
export const lotOf = (s: Section): number => (s.header.kind === "lot" ? s.header.lot.n : 0);
