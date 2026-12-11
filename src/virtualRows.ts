import { useLayoutEffect, useRef, useState } from "react";
import { useVirtualizer, type Virtualizer } from "@tanstack/react-virtual";

/** Desde cuántas filas la lista se virtualiza (spec §12.8); por debajo se pintan todas, sin coste alguno. */
export const VIRTUALIZE_AFTER = 120;

/** Filas fuera de la zona visible que se mantienen pintadas a cada lado. */
const OVERSCAN = 10;

/** ¿Se virtualiza una lista de `count` filas? Hace falta una zona desplazable que medir. */
export const shouldVirtualize = (count: number, hasViewport: boolean): boolean => hasViewport && count > VIRTUALIZE_AFTER;

const VIEWPORT = '[data-slot="scroll-area-viewport"]';

/**
 * Virtualización de una lista que vive dentro del `ScrollArea` de shadcn: solo se pintan las filas visibles (más unas
 * pocas de margen). `estimate(i)` da el alto aproximado de la fila i; el real se mide al pintarla. Devuelve la
 * referencia que va en la lista, si se virtualiza y el virtualizador.
 */
export function useVirtualRows(count: number, estimate: (index: number) => number) {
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
    scrollMargin: margin,
    enabled: shouldVirtualize(count, viewport !== null),
  });
  return { listRef, virtual: shouldVirtualize(count, viewport !== null), virtualizer, margin };
}
