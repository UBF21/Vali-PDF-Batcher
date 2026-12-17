import { useMemo, type MutableRefObject, type RefObject } from "react";
import { unitNames, unitsOf } from "./dragTarget";
import { docKey, type Row } from "./lots";
import { useRowDrag, type Line } from "./useRowDrag";

const VIEWPORT = '[data-slot="scroll-area-viewport"]';

export interface GridDragProps {
  /** Con el orden manual: mueve `paths` como bloque delante de `before` (null = al final). Sin él no hay asas. */
  onMoveTo?: (paths: string[], before: string | null) => void;
  selected?: ReadonlySet<string>;
}

/** Tarjetas pintadas de documentos movibles, en el orden del DOM. */
const paintedCards = (box: HTMLElement | null, keys: ReadonlyMap<string, string>): HTMLElement[] =>
  Array.from(box?.querySelectorAll<HTMLElement>("[data-row]") ?? []).filter((el) => keys.has(el.dataset.path ?? ""));

/** La tarjeta pintada más cercana al punto (distancia al centro) y si el punto cae en su mitad izquierda. */
function nearest(cards: HTMLElement[], x: number, y: number): { el: HTMLElement; left: boolean } | null {
  let best: { el: HTMLElement; left: boolean; d: number } | null = null;
  for (const el of cards) {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const d = Math.hypot(x - cx, y - (r.top + r.height / 2));
    if (!best || d < best.d) best = { el, left: x < cx, d };
  }
  return best;
}

/** Caja y zona visible en pantalla: ¿está el punto dentro de la lista y de lo que se ve de ella? */
function inside(box: HTMLElement | null, x: number, y: number): boolean {
  const b = box?.getBoundingClientRect();
  const v = box?.closest<HTMLElement>(VIEWPORT)?.getBoundingClientRect();
  if (!b || x < b.left || x > b.right) return false;
  return !v || (y >= v.top && y <= v.bottom);
}

/**
 * Arrastre de las tarjetas de la REJILLA (spec I §3.1). La rejilla es 2D y virtualizada: el destino sale de la tarjeta pintada más
 * cercana al puntero (su mitad izquierda = antes, la derecha = después) y la línea de inserción es una barra vertical junto a ella.
 */
export function useGridDrag(rows: Row[], p: GridDragProps, box: RefObject<HTMLElement | null>, reveal: MutableRefObject<(key: string) => void>) {
  const units = useMemo(() => unitsOf(rows), [rows]);
  const maps = useMemo(() => {
    const keys = new Map<string, string>();
    const first = new Map<string, string>();
    for (const r of rows) {
      if (r.kind !== "doc") continue;
      keys.set(docKey(r.doc), r.doc.path);
      if (!first.has(r.doc.path)) first.set(r.doc.path, docKey(r.doc));
    }
    return { keys, first, names: unitNames(rows) };
  }, [rows]);
  const locate = (x: number, y: number): number | null => {
    if (!inside(box.current, x, y)) return null;
    const hit = nearest(paintedCards(box.current, maps.keys), x, y);
    if (!hit) return null;
    const at = units.indexOf(maps.keys.get(hit.el.dataset.path ?? "") ?? "");
    return at < 0 ? null : hit.left ? at : at + 1;
  };
  const lineAt = (u: number): Line | null => {
    const path = units[u] ?? units.at(-1) ?? "";
    const cards = paintedCards(box.current, maps.keys).filter((el) => maps.keys.get(el.dataset.path ?? "") === path);
    const el = u < units.length ? cards[0] : cards.at(-1);
    const b = box.current?.getBoundingClientRect();
    if (!el || !b) return null;
    const r = el.getBoundingClientRect();
    return { x: (u < units.length ? r.left - 9 : r.right + 6) - b.left, y: r.top - b.top, w: 3, h: r.height };
  };
  const focusKey = (path: string) => maps.first.get(path) ?? path;
  return useRowDrag({
    enabled: !!p.onMoveTo,
    units,
    selected: p.selected,
    locate,
    lineAt,
    scroller: () => box.current?.closest<HTMLElement>(VIEWPORT) ?? null,
    onDrop: (paths, before) => p.onMoveTo?.(paths, before),
    nameOf: (path) => maps.names.get(path) ?? path,
    reveal: (u) => reveal.current(focusKey(units[u] ?? units.at(-1) ?? "")),
    focusKey,
  });
}
