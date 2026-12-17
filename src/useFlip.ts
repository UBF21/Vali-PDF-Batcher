import { useLayoutEffect, useRef, type RefObject } from "react";

/** Filas que se miden y animan como mucho (las de arriba: las que se ven). Lo demás se reordena sin animación. */
export const FLIP_MAX = 24;
const EASE = "cubic-bezier(.16,1,.3,1)";

type Item = HTMLElement & { dataset: { key?: string } };

/** Desplaza cada fila desde donde estaba hasta donde está ahora; la que no estaba entra desde 8 px más arriba (referencia 02). */
function animateMoves(items: Item[], before: Map<string, number>, duration: number) {
  for (const it of items) {
    if (typeof it.animate !== "function") return;
    const was = before.get(it.dataset.key ?? "");
    if (was === undefined) {
      it.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration, easing: EASE });
      continue;
    }
    const dy = was - it.offsetTop;
    if (dy !== 0) it.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration, easing: EASE }); // i18n-ignore: expresión de estilo, no texto
  }
}

/**
 * Reordenado FLIP de una lista (First, Last, Invert, Play): cuando cambia `orderKey`, cada hijo con `data-key` se anima desde su
 * posición anterior (`offsetTop`, inmune al scroll) a la nueva con Web Animations. No provoca renders de React: mide y anima
 * una vez por cambio de orden, nunca por fotograma. Con movimiento reducido solo anota posiciones.
 */
export function useFlip(list: RefObject<HTMLElement | null>, orderKey: string, reduced: boolean, duration: number) {
  const prev = useRef<Map<string, number>>(new Map());
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const items = [...el.children].slice(0, FLIP_MAX) as Item[];
    if (!reduced && prev.current.size > 0) animateMoves(items, prev.current, duration);
    prev.current = new Map(items.map((i) => [i.dataset.key ?? "", i.offsetTop]));
    // Solo el orden dispara la medida: los demás cambios de la lista (páginas, estado del lote en curso) no mueven filas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey]);
}
