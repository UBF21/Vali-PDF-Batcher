import { useCallback, useEffect, useRef, useState } from "react";

/** Máscara de difuminado vertical: solo en el borde hacia el que todavía hay contenido por desplazar. */
export function fadeMask(top: boolean, bottom: boolean): { maskImage: string; WebkitMaskImage: string } | undefined {
  if (!top && !bottom) return undefined;
  const g = `linear-gradient(to bottom, ${top ? "transparent, #000 14px" : "#000, #000 14px"}, ${bottom ? "#000 calc(100% - 14px), transparent" : "#000 calc(100% - 14px), #000"})`;
  return { maskImage: g, WebkitMaskImage: g };
}

/** Qué bordes de una zona desplazable tienen más contenido detrás (para difuminarlos), al desplazar y al cambiar de tamaño. */
export function useScrollEdges<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = { top: el.scrollTop > 1, bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 1 }; // i18n-ignore: comparación, no texto
    setEdges((e) => (e.top === next.top && e.bottom === next.bottom ? e : next));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  });
  return { ref, edges, onScroll: measure };
}
