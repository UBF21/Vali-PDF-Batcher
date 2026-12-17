import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { defaultRangeExtractor, useVirtualizer, type Range, type Virtualizer } from "@tanstack/react-virtual";

/** Desde cuántas filas la lista se virtualiza (spec §12.8); por debajo se pintan todas, sin coste alguno. */
export const VIRTUALIZE_AFTER = 120;

/** Filas fuera de la zona visible que se mantienen pintadas a cada lado. */
const OVERSCAN = 10;

/** ¿Se virtualiza una lista de `count` filas? Hace falta una zona desplazable que medir. */
export const shouldVirtualize = (count: number, hasViewport: boolean): boolean => hasViewport && count > VIRTUALIZE_AFTER;

/** Los índices a pintar más el de la fila que debe seguir pintada (si existe), en orden. */
export function withKept(indexes: number[], keep: number | null, count: number): number[] {
  if (keep === null || keep < 0 || keep >= count || indexes.includes(keep)) return indexes;
  return [...indexes, keep].sort((a, b) => a - b);
}

const VIEWPORT = '[data-slot="scroll-area-viewport"]';

/**
 * Virtualización de una lista que vive dentro del `ScrollArea` de shadcn: solo se pintan las filas visibles (más unas
 * pocas de margen). `estimate(i)` da el alto aproximado de la fila i; el real se mide al pintarla. Devuelve la
 * referencia que va en la lista, si se virtualiza y el virtualizador.
 */
export function useVirtualRows(count: number, estimate: (index: number) => number) {
  // Una fila que debe seguir pintada aunque salga de la zona visible (la que se está arrastrando: conserva su asa y su foco).
  const [keep, setKeep] = useState<number | null>(null);
  const rangeExtractor = useCallback((r: Range) => withKept(defaultRangeExtractor(r), keep, r.count), [keep]);
  const listRef = useRef<HTMLUListElement>(null);
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const [margin, setMargin] = useState(0);
  // El visor se busca una vez montada la lista; el margen (lo que hay encima de ella) se vuelve a medir tras cada pintado.
  useLayoutEffect(() => {
    const list = listRef.current;
    const vp = list?.closest<HTMLElement>(VIEWPORT) ?? null;
    setViewport((prev) => (prev === vp ? prev : vp));
    if (!list || !vp) return;
    const m = Math.round(list.getBoundingClientRect().top - vp.getBoundingClientRect().top + vp.scrollTop);
    setMargin((prev) => (Math.abs(prev - m) < 1 ? prev : m));
  });
  const virtualizer: Virtualizer<HTMLElement, Element> = useVirtualizer({
    count,
    getScrollElement: () => viewport,
    estimateSize: estimate,
    overscan: OVERSCAN,
    rangeExtractor,
    scrollMargin: margin,
    enabled: shouldVirtualize(count, viewport !== null),
  });
  return { listRef, virtual: shouldVirtualize(count, viewport !== null), virtualizer, margin, setKeep };
}
