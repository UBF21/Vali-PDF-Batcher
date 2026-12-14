import type { KeyboardEvent } from "react";
import { docKey, type Row } from "./lots";
import type { useVirtualRows } from "./virtualRows";

type Virtualizer = ReturnType<typeof useVirtualRows>["virtualizer"];

/** Primera (Inicio) o última (Fin) fila de documento de la lista, con su posición entre todas las filas. */
function endRow(rows: Row[], key: "Home" | "End"): { index: number; path: string } | undefined {
  const docs = rows.flatMap((r, index) => (r.kind === "doc" || r.kind === "pending" ? [{ index, path: docKey(r.doc) }] : []));
  return key === "Home" ? docs[0] : docs.at(-1);
}

/** Zona de una lista virtualizada (la de filas o la rejilla): ahí se busca la fila a enfocar. */
const VIRTUAL_LIST = "[data-row-list][data-virtual]";

/** Da el foco a la fila de ese documento en cuanto esté pintada (tras desplazar, tarda unos fotogramas). */
export function focusWhenPainted(path: string, scope: string = VIRTUAL_LIST, tries = 20): void {
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`${scope} [data-row][data-path="${CSS.escape(path)}"]`);
    if (row) row.focus();
    else if (tries > 0) focusWhenPainted(path, scope, tries - 1);
  });
}

/**
 * Con la lista virtualizada, Inicio y Fin pueden apuntar a una fila que no está pintada: se desplaza hasta ella y
 * se le da el foco cuando aparece. Devuelve true si atendió la tecla. Las demás teclas (flechas, con filas vecinas
 * pintadas) las resuelve `onRowKeyDown`.
 */
export function jumpToEnd(e: KeyboardEvent<HTMLElement>, rows: Row[], virtualizer: Virtualizer): boolean {
  if (e.target !== e.currentTarget || (e.key !== "Home" && e.key !== "End")) return false;
  const target = endRow(rows, e.key);
  if (!target) return false;
  e.preventDefault();
  virtualizer.scrollToIndex(target.index, { align: e.key === "Home" ? "start" : "end" });
  focusWhenPainted(target.path);
  return true;
}
