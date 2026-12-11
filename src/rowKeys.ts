import type { KeyboardEvent } from "react";

/** Lo que una fila de documentos sabe hacer con el teclado (spec §15). */
export interface RowKeyActions {
  remove: () => void;
  /** Espacio: marcar o desmarcar la fila. */
  toggle?: () => void;
  /** Intro: abrir el detalle del documento. */
  open?: () => void;
  /** Alt + flecha arriba (-1) o abajo (+1): subir o bajar el documento (solo con el orden manual). */
  move?: (delta: -1 | 1) => void;
}

/**
 * Tras reordenar, el plan se recalcula y React recrea la fila en su nuevo sitio: el foco se pierde. Durante un momento se
 * vigila y, si el foco se perdió (no si la persona lo movió a otro control), se devuelve a la misma fila.
 */
function refocus(path: string | undefined, until = performance.now() + 1500): void {
  if (!path) return;
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`[data-row][data-path="${CSS.escape(path)}"]`);
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (lost && row) row.focus();
    else if (performance.now() < until) refocus(path, until);
  });
}

/** Fila a la que mover el foco: la siguiente o la anterior, la primera (Home) o la última (End) de su lista. */
function targetRow(current: HTMLElement, key: string): HTMLElement | undefined {
  const rows = Array.from(current.closest("[data-row-list]")?.querySelectorAll<HTMLElement>("[data-row]") ?? []);
  const i = rows.indexOf(current);
  const at: Record<string, number> = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: rows.length - 1 };
  return rows[at[key]];
}

const MOVES = new Set(["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"]);

/**
 * Teclado de una fila (o tarjeta) enfocable: flechas y Inicio/Fin mueven el foco entre filas, Espacio selecciona,
 * Intro abre el detalle y Supr quita. Solo actúa con la propia fila enfocada: dentro de un campo (p. ej. la contraseña)
 * las teclas son del campo. Cada lista se marca con `data-row-list` y cada fila con `data-row`.
 */
export function onRowKeyDown(e: KeyboardEvent<HTMLElement>, actions: RowKeyActions): void {
  if (e.target !== e.currentTarget) return;
  if (e.altKey && actions.move && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    actions.move(e.key === "ArrowUp" ? -1 : 1);
    refocus(e.currentTarget.dataset.path);
    return;
  }
  if (MOVES.has(e.key)) {
    e.preventDefault();
    targetRow(e.currentTarget, e.key)?.focus();
    return;
  }
  const run: Record<string, (() => void) | undefined> = { Delete: actions.remove, " ": actions.toggle, Enter: actions.open };
  const action = run[e.key];
  if (!action) return;
  e.preventDefault();
  action();
}
