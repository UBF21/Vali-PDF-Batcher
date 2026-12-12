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
  /**
   * Rejilla de tarjetas: flechas, Inicio/Fin y RePág/AvPág se resuelven en 2D (la rejilla sabe sus columnas). Devuelve true si
   * atendió la tecla; con false se usa el recorrido lineal de la lista.
   */
  grid?: (key: string, e: KeyboardEvent<HTMLElement>) => boolean;
}

/**
 * Tras reordenar, el plan se recalcula y React recrea la fila en su nuevo sitio: el foco se pierde. Durante un momento se
 * vigila y, si el foco se perdió (no si la persona lo movió a otro control), se devuelve a la misma fila.
 */
export function refocus(path: string | undefined, until = performance.now() + 1500): void {
  if (!path) return;
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`[data-row][data-path="${CSS.escape(path)}"]`);
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (lost && row) row.focus();
    else if (performance.now() < until) refocus(path, until);
  });
}

/** Quita la fila y deja el foco en la siguiente (o la anterior si era la última): no se pierde al desaparecer la que lo tenía. */
function removeKeepingFocus(row: HTMLElement, remove: () => void): void {
  const rows = Array.from(row.closest("[data-row-list]")?.querySelectorAll<HTMLElement>("[data-row]") ?? []);
  const at = rows.indexOf(row);
  const next = rows[at + 1] ?? rows[at - 1];
  remove();
  refocus(next?.dataset.path);
}

/** Fila a la que mover el foco: la siguiente o la anterior, la primera (Home) o la última (End) de su lista. */
function targetRow(current: HTMLElement, key: string): HTMLElement | undefined {
  const rows = Array.from(current.closest("[data-row-list]")?.querySelectorAll<HTMLElement>("[data-row]") ?? []);
  const i = rows.indexOf(current);
  const at: Record<string, number> = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: rows.length - 1 };
  return rows[at[key]];
}

const MOVES = new Set(["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"]);
const GRID_KEYS = new Set([...MOVES, "PageUp", "PageDown"]);

/** ¿Es la tecla Menú o Mayús+F10? Abren el menú contextual de la fila enfocada. */
export const isContextMenuKey = (e: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "altKey">): boolean =>
  e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.ctrlKey && !e.altKey);

/**
 * Abre el menú contextual de la fila por el MISMO camino que el ratón: un evento `contextmenu` en su interior (no se confía en
 * que WebView2 lo sintetice con el teclado). El punto es junto al borde izquierdo de la fila, a media altura.
 */
export function openContextMenuFromKeyboard(row: HTMLElement): void {
  const r = row.getBoundingClientRect();
  row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + Math.min(24, r.width / 2), clientY: r.top + Math.min(r.height / 2, 40) }));
}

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
  if (isContextMenuKey(e)) {
    e.preventDefault();
    openContextMenuFromKeyboard(e.currentTarget);
    return;
  }
  if (actions.grid && GRID_KEYS.has(e.key) && !e.altKey && !e.shiftKey && actions.grid(e.key, e)) {
    e.preventDefault();
    return;
  }
  if (MOVES.has(e.key)) {
    e.preventDefault();
    targetRow(e.currentTarget, e.key)?.focus();
    return;
  }
  const here = e.currentTarget;
  const run: Record<string, (() => void) | undefined> = { Delete: actions.remove && (() => removeKeepingFocus(here, actions.remove!)), " ": actions.toggle, Enter: actions.open };
  const action = run[e.key];
  if (!action) return;
  e.preventDefault();
  action();
}
