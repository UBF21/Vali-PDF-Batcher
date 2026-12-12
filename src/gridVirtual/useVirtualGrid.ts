import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { defaultRangeExtractor, useVirtualizer, type Range, type Virtualizer } from "@tanstack/react-virtual";
import { cardWidthFor, rowOfPath, type VRow } from "./gridLayout";
import { settleScroll } from "../anchor";

/** Filas de tarjetas fuera de la zona visible que siguen pintadas a cada lado (cada fila mide ~8 filas de la lista). */
export const GRID_OVERSCAN = 3;

const VIEWPORT = '[data-slot="scroll-area-viewport"]';
const PAD_START = 16;
const PAD_END = 4;

/** Alto aproximado de cada fila (el real se mide al pintarla): el chip de lote o una fila de tarjetas con su pie y sus acciones. */
const estimateFor = (rows: VRow[], width: number, cols: number) => {
  const card = Math.round(cardWidthFor(width, cols) * 1.3 + 8 + 56 + 40 + 24);
  return (i: number) => (rows[i]?.kind === "header" ? 48 : card);
};

/** Clave estable de una fila: el encabezado de su lote o la ruta de su primera tarjeta (no el índice: al reordenar se reutiliza el nodo). */
export const vrowKey = (r: VRow | undefined, i: number): string => (!r ? `i${i}` : r.kind === "header" ? `h${r.section}` : `c${r.items[0]?.doc.path ?? i}`);

/** Índice de la fila virtual que contiene el elemento con el foco dentro de `box` (esa fila no puede desmontarse). */
function focusedRow(box: HTMLElement | null): number | null {
  const active = document.activeElement;
  if (!box || !active || !box.contains(active)) return null;
  const n = Number(active.closest<HTMLElement>("[data-vrow]")?.dataset.index);
  return Number.isFinite(n) ? n : null;
}

/**
 * La zona desplazable (el visor del `ScrollArea`) que contiene la caja y cuánto hay encima de ella. `undefined` mientras no se
 * ha buscado; `null` si no hay zona desplazable (entonces no se virtualiza: no habría dónde medir).
 */
function useViewport(boxRef: RefObject<HTMLElement | null>) {
  const [viewport, setViewport] = useState<HTMLElement | null | undefined>(undefined);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const box = boxRef.current;
    const vp = box?.closest<HTMLElement>(VIEWPORT) ?? null;
    setViewport((prev) => (prev === vp ? prev : vp));
    if (!box || !vp) return;
    const m = Math.round(box.getBoundingClientRect().top - vp.getBoundingClientRect().top + vp.scrollTop);
    setMargin((prev) => (Math.abs(prev - m) < 1 ? prev : m));
  });
  return { viewport, margin };
}

/** Tarjeta de referencia (la primera visible): si cambian las columnas se vuelve a ella en vez de dejar el desplazamiento en píxeles. */
function useColsAnchor(virtualizer: Virtualizer<HTMLElement, Element>, rows: VRow[], cols: number, scrollToPath: (p: string, a: "start") => void) {
  const anchor = useRef<string | null>(null);
  const lastCols = useRef(cols);
  useLayoutEffect(() => {
    if (lastCols.current !== cols) {
      lastCols.current = cols;
      if (anchor.current) {
        scrollToPath(anchor.current, "start");
        // Las alturas nuevas se miden después de pintar: se reajusta con la posición real de la tarjeta.
        settleScroll(anchor.current, (p) => scrollToPath(p, "start"));
      }
      return;
    }
    // La primera que se VE (no la primera pintada: las de margen quedan por encima de la zona visible).
    const top = virtualizer.scrollOffset ?? 0;
    const first = virtualizer.getVirtualItems().find((v) => rows[v.index]?.kind === "cards" && v.end > top);
    const row = first ? rows[first.index] : undefined;
    if (row?.kind === "cards") anchor.current = row.items[0]?.doc.path ?? anchor.current;
  });
  return anchor;
}

/**
 * Virtualización de la rejilla: una fila virtual = un encabezado o hasta `cols` tarjetas de un lote. Vive dentro del
 * `ScrollArea` de shadcn (como la lista) y conserva siempre pintada la fila con el foco.
 */
export function useVirtualGrid(boxRef: RefObject<HTMLElement | null>, rows: VRow[], cols: number, width: number) {
  const { viewport, margin } = useViewport(boxRef);
  const rangeExtractor = useCallback(
    (range: Range) => {
      const base = defaultRangeExtractor(range);
      const keep = focusedRow(boxRef.current);
      return keep === null || base.includes(keep) ? base : [...base, keep].sort((a, b) => a - b);
    },
    [boxRef],
  );
  const getItemKey = useCallback((i: number) => vrowKey(rows[i], i), [rows]);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => viewport ?? null,
    estimateSize: estimateFor(rows, width, cols),
    overscan: GRID_OVERSCAN,
    rangeExtractor,
    getItemKey,
    scrollMargin: margin,
    paddingStart: PAD_START,
    paddingEnd: PAD_END,
    enabled: !!viewport && width > 0,
  });
  const rowIndex = useMemo(() => rowOfPath(rows), [rows]);
  /** Desplaza hasta que la fila de esa tarjeta esté a la vista. */
  const scrollToPath = useCallback(
    (path: string, align: "start" | "center" | "end" | "auto" = "auto") => {
      const i = rowIndex.get(path);
      if (i !== undefined) virtualizer.scrollToIndex(i, { align });
    },
    [rowIndex, virtualizer],
  );
  const anchor = useColsAnchor(virtualizer, rows, cols, scrollToPath);
  return { viewport, virtualizer, margin, scrollToPath, rowIndex, anchor };
}
