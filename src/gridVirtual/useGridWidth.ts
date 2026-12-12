import { useLayoutEffect, useState, type RefObject } from "react";

/** Ancho útil (sin borde) de un elemento, al día al redimensionar. 0 hasta medirlo o si no hay `ResizeObserver`. */
export function useGridWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth((w) => (w === Math.floor(el.clientWidth) ? w : Math.floor(el.clientWidth)));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}
