import { useEffect, useMemo } from "react";
import { insertionAtY, lineTopAt, unitNames, unitsOf, type Geom } from "./dragTarget";
import { docKey, type Row } from "./lots";
import { useRowDrag, type Line } from "./useRowDrag";
import type { useVirtualRows } from "./virtualRows";

type Virtual = ReturnType<typeof useVirtualRows>;

/** La zona desplazable de shadcn que contiene la lista. */
const VIEWPORT = '[data-slot="scroll-area-viewport"]';

export interface ListDragProps {
  /** Con el orden manual: mueve `paths` como bloque delante de `before` (null = al final). Sin él no hay asas. */
  onMoveTo?: (paths: string[], before: string | null) => void;
  selected?: ReadonlySet<string>;
}

/** Geometría de las filas respecto de la parte alta de la lista: la medida por el virtualizador, o la del DOM si se pintan todas. */
function geomOf(v: Virtual): (index: number) => Geom | null {
  return (i) => {
    if (v.virtual) {
      const m = v.virtualizer.measurementsCache[i];
      return m ? { top: m.start - v.margin, height: m.size } : null;
    }
    const el = v.listRef.current?.children[i] as HTMLElement | undefined;
    return el ? { top: el.offsetTop, height: el.offsetHeight } : null;
  };
}

/** Índice de la primera fila (de las filas de la lista) del documento `path`; -1 si no está. */
const rowOf = (rows: readonly Row[], path: string): number => rows.findIndex((r) => r.kind === "doc" && r.doc.path === path);

/** Lleva a la vista la fila del lugar de inserción `u`: con la lista virtualizada desplaza el virtualizador. */
function reveal(rows: readonly Row[], units: readonly string[], v: Virtual, u: number): void {
  const i = rowOf(rows, units[u] ?? units.at(-1) ?? "");
  if (i < 0) return;
  if (v.virtual) v.virtualizer.scrollToIndex(i, { align: "auto" });
  else v.listRef.current?.children[i]?.scrollIntoView({ block: "nearest" });
}

/**
 * Arrastre de las filas de la LISTA (spec I §3.1): el destino se calcula por posición lógica (índices y medidas del virtualizador),
 * no por los nodos pintados, y la fila levantada se mantiene pintada aunque salga de la ventana al desplazar.
 */
export function useListDrag(rows: Row[], v: Virtual, p: ListDragProps) {
  const units = useMemo(() => unitsOf(rows), [rows]);
  const names = useMemo(() => unitNames(rows), [rows]);
  const geom = geomOf(v);
  const scroller = () => v.listRef.current?.closest<HTMLElement>(VIEWPORT) ?? null;
  const locate = (x: number, y: number): number | null => {
    const list = v.listRef.current?.getBoundingClientRect();
    const view = scroller()?.getBoundingClientRect();
    if (!list || x < list.left || x > list.right) return null;
    if (view && (y < view.top || y > view.bottom)) return null;
    return insertionAtY(rows, geom, y - list.top, units);
  };
  const lineAt = (u: number): Line | null => {
    const top = lineTopAt(rows, geom, units, u);
    return top === null ? null : { x: 0, y: Math.max(0, top - 1), w: v.listRef.current?.clientWidth ?? 0, h: 2 };
  };
  const focusKey = (path: string) => {
    const r = rows[rowOf(rows, path)];
    return r?.kind === "doc" ? docKey(r.doc) : path;
  };
  const drag = useRowDrag({
    enabled: !!p.onMoveTo,
    units,
    selected: p.selected,
    locate,
    lineAt,
    scroller,
    onDrop: (paths, before) => p.onMoveTo?.(paths, before),
    nameOf: (path) => names.get(path) ?? path,
    reveal: (u) => reveal(rows, units, v, u),
    focusKey,
  });
  const lifted = drag.drag?.moved[0];
  const { setKeep } = v;
  // El virtualizador no desmonta la fila levantada aunque salga de la zona visible (así conserva su asa y su foco).
  useEffect(() => {
    setKeep(lifted === undefined ? null : rowOf(rows, lifted));
    return () => setKeep(null);
  }, [lifted, rows, setKeep]);
  return { ...drag, enabled: !!p.onMoveTo };
}
