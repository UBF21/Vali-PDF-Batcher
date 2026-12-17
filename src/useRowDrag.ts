import i18next from "i18next";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type PointerEvent } from "react";
import { beforeOf, dragSet, insertionOf, positionOf, remainingOf, startPosition } from "./dragTarget";
import { refocus } from "./rowKeys";

// Arrastre de filas con EVENTOS DE PUNTERO (spec I §3.1). No usa el DnD de HTML5: con `dragDropEnabled` Tauri intercepta los arrastres
// del sistema y WebView2 no entrega esos eventos con fiabilidad. Con el teclado: Espacio levanta, flechas mueven, Espacio/Intro suelta, Esc cancela.

/** Píxeles que hay que mover el puntero para que sea un arrastre y no un clic. */
export const DRAG_THRESHOLD = 4;
/** Zona (px) junto a los bordes de la lista donde el arrastre la desplaza, y velocidad máxima (px por fotograma). */
export const EDGE = 48;
export const MAX_SPEED = 20;

/** Rectángulo respecto del contenedor de la lista (para la línea de inserción). */
export interface Line {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DragState {
  /** Rutas que se mueven (el bloque), en el orden de la lista. */
  moved: string[];
  mode: "pointer" | "keyboard";
  /** Posición del bloque entre las unidades restantes y delante de cuál cae (null = al final). */
  pos: number;
  before: string | null;
  /** Falso con el puntero fuera de la lista: soltar ahí cancela. */
  hasTarget: boolean;
  x: number;
  y: number;
  line: Line | null;
}

export interface RowDragOptions {
  enabled: boolean;
  /** Rutas movibles únicas en el orden en que se ven (ver `unitsOf`). */
  units: readonly string[];
  selected?: ReadonlySet<string>;
  /** Lugar de inserción (0..n, en unidades) bajo el puntero; null si está fuera de la lista. */
  locate: (x: number, y: number) => number | null;
  /** Dónde se dibuja la línea de inserción delante de la unidad `u` (u = n: al final). */
  lineAt: (u: number) => Line | null;
  /** La zona desplazable que contiene la lista (para el auto-desplazamiento). */
  scroller: () => HTMLElement | null;
  onDrop: (paths: string[], before: string | null) => void;
  nameOf: (path: string) => string;
  /** Con el teclado: lleva a la vista el lugar `u` (la lista puede estar virtualizada). */
  reveal?: (u: number) => void;
  /** Valor de `data-path` de la fila de una ruta (con piezas no es la ruta), para devolverle el foco al soltar. */
  focusKey?: (path: string) => string;
}

/** Manejadores de las asas: estables (siempre leen las últimas opciones), así las filas `memo` no se repintan por ellos. */
export interface RowDragApi {
  onPointerDown: (e: PointerEvent<HTMLElement>, path: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>, path: string) => void;
}

interface Ctx {
  o: MutableRefObject<RowDragOptions>;
  cur: MutableRefObject<DragState | null>;
  stop: MutableRefObject<(() => void) | null>;
  put: (d: DragState | null) => void;
  say: (m: string) => void;
}

/** Estado de arrastre con el bloque en la posición `pos` (entre las restantes). */
function placed(ctx: Ctx, base: Pick<DragState, "moved" | "mode" | "x" | "y">, pos: number): DragState {
  const { units, lineAt } = ctx.o.current;
  const remaining = remainingOf(units, base.moved);
  const p = Math.max(0, Math.min(remaining.length, pos));
  const before = beforeOf(remaining, p);
  return { ...base, pos: p, before, hasTarget: true, line: lineAt(insertionOf(units, before)) };
}

/** Con el puntero en (x, y): el estado con el bloque en el lugar que le toca, o sin destino si el puntero está fuera de la lista. */
function retarget(ctx: Ctx, d: DragState, x: number, y: number): DragState {
  const { units, locate } = ctx.o.current;
  const u = locate(x, y);
  const base = { moved: d.moved, mode: d.mode, x, y };
  if (u === null) return { ...base, pos: d.pos, before: d.before, hasTarget: false, line: null };
  return placed(ctx, base, positionOf(units, d.moved, u));
}

function announceMove(ctx: Ctx, d: DragState): void {
  const { units, nameOf } = ctx.o.current;
  ctx.say(i18next.t("row.dragMoved", { name: nameOf(d.moved[0] ?? ""), pos: d.pos + 1, total: units.length }));
}

const sameLine = (a: Line | null, b: Line | null): boolean => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/** Mismo bloque y mismo destino (sin mirar el puntero). */
const sameTarget = (a: DragState, b: DragState): boolean => a.moved === b.moved && a.mode === b.mode && a.pos === b.pos && a.before === b.before && a.hasTarget === b.hasTarget;

/** ¿Pinta lo mismo? Con el puntero quieto junto al borde, casi todos los fotogramas del auto-desplazamiento dan el mismo destino. */
export function sameDrag(a: DragState | null, b: DragState | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return sameTarget(a, b) && a.x === b.x && a.y === b.y && sameLine(a.line, b.line);
}

/** Guarda el estado nuevo y lo publica para pintar, solo si cambia algo (cada publicación vuelve a renderizar la lista). */
function set(ctx: Ctx, d: DragState | null): void {
  const prev = ctx.cur.current;
  ctx.cur.current = d;
  if (!sameDrag(prev, d)) ctx.put(d);
}

/** Termina el gesto y quita sus escuchas. */
function finish(ctx: Ctx): void {
  ctx.stop.current?.();
  ctx.stop.current = null;
  set(ctx, null);
}

function cancel(ctx: Ctx): void {
  if (!ctx.cur.current) return;
  finish(ctx);
  ctx.say(i18next.t("row.dragCancel"));
}

/** Suelta: aplica el movimiento (si el puntero estaba sobre la lista) y lo anuncia. */
function drop(ctx: Ctx): void {
  const d = ctx.cur.current;
  if (!d) return;
  if (!d.hasTarget) return cancel(ctx);
  finish(ctx);
  ctx.o.current.onDrop(d.moved, d.before);
  announceMove(ctx, d);
  if (d.mode === "keyboard") {
    const first = d.moved[0] ?? "";
    refocus(ctx.o.current.focusKey?.(first) ?? first);
  }
}

/** Velocidad vertical (px por fotograma) según lo cerca que está el puntero del borde de la zona desplazable. */
export function edgeSpeed(y: number, top: number, bottom: number): number {
  if (y < top + EDGE) return -MAX_SPEED * Math.min(1, (top + EDGE - y) / EDGE);
  if (y > bottom - EDGE) return MAX_SPEED * Math.min(1, (y - (bottom - EDGE)) / EDGE);
  return 0;
}

/** Mientras dura el arrastre con puntero, desplaza la lista si el puntero está junto a un borde y recalcula el destino. */
function autoScroll(ctx: Ctx): () => void {
  let frame = 0;
  const tick = () => {
    const d = ctx.cur.current;
    const el = ctx.o.current.scroller();
    const r = el?.getBoundingClientRect();
    const dy = d && r ? edgeSpeed(d.y, r.top, r.bottom) : 0;
    if (d && el && dy !== 0) {
      el.scrollTop += dy;
      set(ctx, retarget(ctx, d, d.x, d.y));
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}

interface Press {
  id: number;
  x0: number;
  y0: number;
  path: string;
}

/** Un movimiento del puntero: empieza el arrastre al pasar el umbral y desde entonces sigue al puntero. */
function onMove(ctx: Ctx, p: Press, ev: globalThis.PointerEvent): void {
  if (ev.pointerId !== p.id) return;
  const { units, selected } = ctx.o.current;
  let d = ctx.cur.current;
  if (!d) {
    if (Math.hypot(ev.clientX - p.x0, ev.clientY - p.y0) < DRAG_THRESHOLD) return;
    const moved = dragSet(p.path, selected, units);
    d = { moved, mode: "pointer", pos: startPosition(units, moved), before: null, hasTarget: false, x: ev.clientX, y: ev.clientY, line: null };
  }
  set(ctx, retarget(ctx, d, ev.clientX, ev.clientY));
}

/** Pulsa sobre un asa: escucha en la ventana (la fila puede desmontarse al desplazar la lista y con ella el asa) hasta soltar o cancelar. */
function press(ctx: Ctx, e: PointerEvent<HTMLElement>, path: string): void {
  const p: Press = { id: e.pointerId, x0: e.clientX, y0: e.clientY, path };
  try {
    e.currentTarget.setPointerCapture?.(e.pointerId);
  } catch {
    // Sin captura (p. ej. el puntero ya no existe) bastan los eventos de la ventana.
  }
  const move = (ev: globalThis.PointerEvent) => onMove(ctx, p, ev);
  const end = (ev: globalThis.PointerEvent, how: (c: Ctx) => void) => {
    if (ev.pointerId === p.id) (ctx.cur.current ? how : finish)(ctx);
  };
  const up = (ev: globalThis.PointerEvent) => end(ev, drop);
  const abort = (ev: globalThis.PointerEvent) => end(ev, cancel);
  const key = (ev: globalThis.KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    (ctx.cur.current ? cancel : finish)(ctx);
  };
  const scroll = autoScroll(ctx);
  const on: [string, EventListener][] = [
    ["pointermove", move as EventListener],
    ["pointerup", up as EventListener],
    ["pointercancel", abort as EventListener],
    ["keydown", key as EventListener],
  ];
  on.forEach(([n, f]) => window.addEventListener(n, f, n === "keydown"));
  ctx.stop.current = () => {
    scroll();
    on.forEach(([n, f]) => window.removeEventListener(n, f, n === "keydown"));
  };
}

/** Teclas mientras hay una fila levantada: flechas mueven, Espacio e Intro sueltan, Esc cancela. Devuelve true si la atendió. */
function liftedKey(ctx: Ctx, key: string): boolean {
  const d = ctx.cur.current;
  if (!d) return false;
  const { units, reveal } = ctx.o.current;
  const to: Record<string, number> = { ArrowUp: d.pos - 1, ArrowLeft: d.pos - 1, ArrowDown: d.pos + 1, ArrowRight: d.pos + 1, Home: 0, End: units.length };
  if (key in to) {
    const next = placed(ctx, d, to[key] as number);
    set(ctx, next);
    announceMove(ctx, next);
    reveal?.(insertionOf(units, next.before));
  } else if (key === " " || key === "Enter") drop(ctx);
  else if (key === "Escape") cancel(ctx);
  else return false;
  return true;
}

/** Levanta la fila con el teclado y se queda a la escucha de las flechas en la ventana (el asa puede desmontarse al desplazar). */
function lift(ctx: Ctx, path: string): void {
  const { units, selected, nameOf } = ctx.o.current;
  const moved = dragSet(path, selected, units);
  set(ctx, placed(ctx, { moved, mode: "keyboard", x: 0, y: 0 }, startPosition(units, moved)));
  ctx.say(i18next.t("row.dragLift", { name: nameOf(path) }));
  const key = (ev: globalThis.KeyboardEvent) => {
    if (!liftedKey(ctx, ev.key)) {
      if (ev.key === "Tab") cancel(ctx);
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
  };
  window.addEventListener("keydown", key, true);
  ctx.stop.current = () => window.removeEventListener("keydown", key, true);
}

/** Manejadores de las asas sobre el contexto (estables: todo lo que cambia lo leen de `ctx.o`). */
function makeApi(ctx: Ctx): RowDragApi {
  return {
    onPointerDown: (e, path) => {
      if (!ctx.o.current.enabled || ctx.cur.current || ctx.stop.current || e.button !== 0) return;
      press(ctx, e, path);
    },
    onKeyDown: (e, path) => {
      if (!ctx.o.current.enabled || ctx.cur.current || e.key !== " ") return;
      e.preventDefault();
      lift(ctx, path);
    },
  };
}

/**
 * Arrastre de filas por puntero y por teclado. Devuelve los manejadores estables para las asas, el estado del gesto (para pintar la
 * línea de inserción y la fila «fantasma») y el último anuncio para el lector de pantalla (`aria-live`).
 */
export function useRowDrag(options: RowDragOptions) {
  const o = useRef(options);
  o.current = options;
  const [drag, setDrag] = useState<DragState | null>(null);
  const [live, setLive] = useState("");
  const cur = useRef<DragState | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const ctx = useMemo<Ctx>(() => ({ o, cur, stop, put: setDrag, say: setLive }), []);
  const api = useMemo(() => makeApi(ctx), [ctx]);
  // Si se desactiva (otro criterio de orden) o se desmonta la lista, el gesto en curso se abandona sin soltar.
  const { enabled } = options;
  useEffect(() => {
    if (!enabled && stop.current) finish(ctx);
  }, [enabled, ctx]);
  useEffect(() => () => finish(ctx), [ctx]);
  const dragging = useCallback((path: string) => drag?.moved.includes(path) ?? false, [drag]);
  return { api, drag, live, dragging };
}
