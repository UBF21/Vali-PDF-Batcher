import { useEffect, useRef } from "react";

/** Documento de referencia al cambiar de vista: el primero que se ve, para volver a él en la otra (las alturas son distintas). */
export interface Anchor {
  path: string;
  token: number;
}

const VIEWPORT = '[data-slot="scroll-area-viewport"]';

/** Ruta del primer documento visible (su borde inferior pasa del borde superior de la zona desplazable), o null si no hay. */
export function firstVisiblePath(root: ParentNode = document): string | null {
  const list = root.querySelector<HTMLElement>("[data-row-list]");
  if (!list) return null;
  const top = list.closest<HTMLElement>(VIEWPORT)?.getBoundingClientRect().top ?? 0;
  const rows = Array.from(list.querySelectorAll<HTMLElement>("[data-row]"));
  const row = rows.find((r) => r.getBoundingClientRect().bottom > top + 1) ?? rows[0];
  return row?.dataset.path ?? null;
}

/**
 * Con alturas estimadas, `scrollToIndex` puede quedarse a varias filas del destino hasta que se miden. Tras él se vuelve a comprobar
 * en los fotogramas siguientes y se corrige con la posición real de la fila (o se repite si aún no está pintada). Se detiene al
 * alinear, al no poder avanzar más (fin de la zona) o tras unos fotogramas.
 */
export function settleScroll(path: string, again: (path: string) => void, root: ParentNode = document, frames = 12): () => void {
  let n = 0;
  let stuck = 0;
  let handle = 0;
  const step = () => {
    const list = root.querySelector<HTMLElement>("[data-row-list]");
    const vp = list?.closest<HTMLElement>(VIEWPORT);
    const row = Array.from(list?.querySelectorAll<HTMLElement>("[data-row]") ?? []).find((r) => r.dataset.path === path);
    if (vp && row) {
      const delta = row.getBoundingClientRect().top - vp.getBoundingClientRect().top;
      if (Math.abs(delta) <= 2) return;
      const before = vp.scrollTop;
      vp.scrollTop += delta;
      stuck = vp.scrollTop === before ? stuck + 1 : 0;
    } else again(path);
    if (++n < frames && stuck < 2) handle = requestAnimationFrame(step);
  };
  handle = requestAnimationFrame(step);
  return () => cancelAnimationFrame(handle);
}

/**
 * Ejecuta `scroll(path)` una sola vez por ancla, en cuanto la vista está lista para desplazarse (`ready`): con la virtualizada
 * hace falta haber medido la zona desplazable y el ancho antes de poder ir a una fila.
 */
export function useAnchorScroll(anchor: Anchor | null | undefined, ready: boolean, scroll: (path: string) => void): void {
  const done = useRef<number | null>(null);
  const latest = useRef(scroll);
  latest.current = scroll;
  useEffect(() => {
    if (!anchor || !ready || done.current === anchor.token) return;
    done.current = anchor.token;
    latest.current(anchor.path);
    return settleScroll(anchor.path, (p) => latest.current(p));
  }, [anchor, ready]);
}
