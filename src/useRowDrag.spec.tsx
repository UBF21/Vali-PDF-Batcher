// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DRAG_THRESHOLD, edgeSpeed, EDGE, MAX_SPEED, sameDrag, useRowDrag, type DragState, type RowDragOptions } from "./useRowDrag";

const UNITS = ["a", "b", "c", "d"];

/** Opciones de prueba: `locate` devuelve lo que diga `where.u` (el puntero «está» ahí). */
function setup(over: Partial<RowDragOptions> = {}) {
  const where = { u: 3 as number | null };
  const onDrop = vi.fn();
  const reveal = vi.fn();
  const scroller = document.createElement("div");
  const opts: RowDragOptions = {
    enabled: true,
    units: UNITS,
    locate: () => where.u,
    lineAt: (u) => ({ x: 0, y: u * 10, w: 100, h: 2 }),
    scroller: () => scroller,
    onDrop,
    nameOf: (p) => `doc ${p}`,
    reveal,
    ...over,
  };
  const renders = { n: 0 };
  function Harness() {
    renders.n++;
    const d = useRowDrag(opts);
    return (
      <div>
        <div data-testid="handle" tabIndex={0} onPointerDown={(e) => d.api.onPointerDown(e, "b")} onKeyDown={(e) => d.api.onKeyDown(e, "b")} />
        <span data-testid="state">{d.drag ? `${d.drag.mode}:${d.drag.moved.join(",")}:${d.drag.before}:${d.drag.hasTarget}:${d.drag.line?.y ?? "-"}` : "libre"}</span>
        <span data-testid="live">{d.live}</span>
        <span data-testid="lifted">{String(d.dragging("b"))}</span>
      </div>
    );
  }
  render(<Harness />);
  return { where, onDrop, reveal, scroller, renders, handle: () => screen.getByTestId("handle"), state: () => screen.getByTestId("state").textContent, live: () => screen.getByTestId("live").textContent };
}

const move = (x: number, y: number, pointerId = 1) => fireEvent.pointerMove(window, { pointerId, clientX: x, clientY: y });
const press = (el: Element, x = 10, y = 10) => fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: x, clientY: y });

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useRowDrag con el puntero", () => {
  it("un clic o un movimiento menor al umbral no es un arrastre", () => {
    const t = setup();
    press(t.handle());
    move(10 + DRAG_THRESHOLD - 1, 10);
    expect(t.state()).toBe("libre");
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(t.onDrop).not.toHaveBeenCalled();
  });

  it("pasado el umbral sigue al puntero; al soltar mueve el bloque delante de la unidad bajo el puntero y lo anuncia", () => {
    const t = setup();
    press(t.handle());
    move(10, 10 + DRAG_THRESHOLD + 2);
    // `b` (unidad 1) con el puntero en el lugar 3: cae delante de «d».
    expect(t.state()).toBe("pointer:b:d:true:30");
    expect(screen.getByTestId("lifted").textContent).toBe("true");
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(t.onDrop).toHaveBeenCalledWith(["b"], "d");
    expect(t.state()).toBe("libre");
    expect(t.live()).toBe("«doc b» movido a la posición 3 de 4.");
  });

  it("soltar al final de la lista inserta tras la última unidad (before = null)", () => {
    const t = setup();
    t.where.u = 4;
    press(t.handle());
    move(10, 30);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(t.onDrop).toHaveBeenCalledWith(["b"], null);
  });

  it("soltar fuera de la lista cancela (sin mover nada) y lo anuncia", () => {
    const t = setup();
    t.where.u = null;
    press(t.handle());
    move(500, 500);
    expect(t.state()).toContain("false");
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(t.onDrop).not.toHaveBeenCalled();
    expect(t.live()).toBe("Movimiento cancelado.");
  });

  it("Esc cancela el arrastre en curso y después soltar no mueve nada", () => {
    const t = setup();
    press(t.handle());
    move(10, 40);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(t.state()).toBe("libre");
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(t.onDrop).not.toHaveBeenCalled();
    expect(t.live()).toBe("Movimiento cancelado.");
  });

  it("pointercancel cancela; los eventos de otro puntero se ignoran", () => {
    const t = setup();
    press(t.handle());
    move(10, 40, 2);
    expect(t.state()).toBe("libre");
    move(10, 40);
    fireEvent.pointerCancel(window, { pointerId: 1 });
    expect(t.state()).toBe("libre");
    expect(t.onDrop).not.toHaveBeenCalled();
  });

  it("con la selección múltiple arrastra todo el bloque en el orden de la lista", () => {
    const t = setup({ selected: new Set(["d", "b"]) });
    press(t.handle());
    move(10, 40);
    expect(t.state()).toMatch(/^pointer:b,d:/);
    fireEvent.pointerUp(window, { pointerId: 1 });
    // Con el puntero en el lugar 3 y a, c de restantes: el bloque cae al final.
    expect(t.onDrop).toHaveBeenCalledWith(["b", "d"], null);
  });

  it("deshabilitado (otro criterio de orden) no hace nada; el botón derecho tampoco", () => {
    const off = setup({ enabled: false });
    press(off.handle());
    move(10, 40);
    expect(off.state()).toBe("libre");
    cleanup();
    const t = setup();
    fireEvent.pointerDown(t.handle(), { pointerId: 1, button: 2 });
    move(10, 40);
    expect(t.state()).toBe("libre");
  });

  it("quita sus escuchas al terminar: después de soltar, mover el puntero no hace nada", () => {
    const t = setup();
    press(t.handle());
    move(10, 40);
    fireEvent.pointerUp(window, { pointerId: 1 });
    t.onDrop.mockClear();
    move(10, 80);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(t.state()).toBe("libre");
    expect(t.onDrop).not.toHaveBeenCalled();
  });
});

describe("useRowDrag con el teclado", () => {
  it("Espacio levanta, las flechas mueven (anunciando la posición) y Espacio suelta", () => {
    const t = setup();
    fireEvent.keyDown(t.handle(), { key: " " });
    expect(t.live()).toBe("«doc b» levantado. Usa las flechas para moverlo y Espacio para soltarlo.");
    expect(t.state()).toMatch(/^keyboard:b:/);
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(t.live()).toBe("«doc b» movido a la posición 3 de 4.");
    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(t.live()).toBe("«doc b» movido a la posición 3 de 4.");
    expect(t.reveal).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: " " });
    // Posición 3 entre [a, c, d]: delante de «d».
    expect(t.onDrop).toHaveBeenCalledWith(["b"], "d");
    expect(t.state()).toBe("libre");
  });

  it("↑↑↑ no pasa del principio; Intro también suelta; el movimiento al mismo sitio se anuncia igual", () => {
    const t = setup();
    fireEvent.keyDown(t.handle(), { key: " " });
    for (let i = 0; i < 3; i++) fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(t.live()).toBe("«doc b» movido a la posición 1 de 4.");
    fireEvent.keyDown(window, { key: "Enter" });
    expect(t.onDrop).toHaveBeenCalledWith(["b"], "a");
  });

  it("Inicio y Fin llevan el bloque al principio o al final", () => {
    const t = setup();
    fireEvent.keyDown(t.handle(), { key: " " });
    fireEvent.keyDown(window, { key: "End" });
    fireEvent.keyDown(window, { key: " " });
    expect(t.onDrop).toHaveBeenLastCalledWith(["b"], null);
    fireEvent.keyDown(t.handle(), { key: " " });
    fireEvent.keyDown(window, { key: "Home" });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(t.onDrop).toHaveBeenLastCalledWith(["b"], "a");
  });

  it("Esc cancela sin mover nada y avisa; otras teclas no se atienden", () => {
    const t = setup();
    fireEvent.keyDown(t.handle(), { key: " " });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    const other = new KeyboardEvent("keydown", { key: "x", cancelable: true });
    act(() => void window.dispatchEvent(other));
    expect(other.defaultPrevented).toBe(false);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(t.onDrop).not.toHaveBeenCalled();
    expect(t.live()).toBe("Movimiento cancelado.");
    expect(t.state()).toBe("libre");
  });

  it("las teclas del arrastre no llegan al resto de la aplicación (se detienen en la captura)", () => {
    const t = setup();
    fireEvent.keyDown(t.handle(), { key: " " });
    const seen = vi.fn();
    document.body.addEventListener("keydown", seen);
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    expect(seen).not.toHaveBeenCalled();
    document.body.removeEventListener("keydown", seen);
  });

  it("solo Espacio levanta; sin habilitar no levanta", () => {
    const t = setup();
    fireEvent.keyDown(t.handle(), { key: "Enter" });
    expect(t.state()).toBe("libre");
    cleanup();
    const off = setup({ enabled: false });
    fireEvent.keyDown(off.handle(), { key: " " });
    expect(off.state()).toBe("libre");
  });
});

describe("auto-desplazamiento", () => {
  it("la velocidad crece al acercarse al borde (hasta 20 px por fotograma) y es 0 en el centro", () => {
    expect(edgeSpeed(500, 0, 1000)).toBe(0);
    expect(edgeSpeed(EDGE, 0, 1000)).toBe(0);
    expect(edgeSpeed(0, 0, 1000)).toBe(-MAX_SPEED);
    expect(edgeSpeed(-30, 0, 1000)).toBe(-MAX_SPEED);
    expect(edgeSpeed(1000, 0, 1000)).toBe(MAX_SPEED);
    expect(edgeSpeed(1000 - EDGE / 2, 0, 1000)).toBeCloseTo(MAX_SPEED / 2);
  });

  it("junto al borde inferior desplaza la zona y recalcula el destino en cada fotograma", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    const locate = vi.fn(() => 2);
    const t = setup({ locate });
    vi.spyOn(t.scroller, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 400, left: 0, right: 100, width: 100, height: 400, x: 0, y: 0, toJSON: () => ({}) });
    press(t.handle());
    move(10, 395);
    const before = locate.mock.calls.length;
    act(() => frames.shift()?.(0));
    expect(t.scroller.scrollTop).toBeGreaterThan(0);
    expect(locate.mock.calls.length).toBeGreaterThan(before);
  });

  it("un fotograma que no cambia el destino no vuelve a renderizar la lista; uno que lo cambia, sí", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    const t = setup();
    vi.spyOn(t.scroller, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 400, left: 0, right: 100, width: 100, height: 400, x: 0, y: 0, toJSON: () => ({}) });
    press(t.handle());
    move(10, 395);
    const settled = t.renders.n;
    for (let i = 0; i < 5; i++) act(() => frames.shift()?.(0));
    expect(t.scroller.scrollTop).toBeGreaterThan(0);
    expect(t.renders.n).toBe(settled);
    t.where.u = 4;
    act(() => frames.shift()?.(0));
    expect(t.renders.n).toBe(settled + 1);
    expect(t.state()).toBe("pointer:b:null:true:40");
  });
});

describe("sameDrag", () => {
  const moved = ["b"];
  const d: DragState = { moved, mode: "pointer", pos: 1, before: "c", hasTarget: true, x: 5, y: 6, line: { x: 0, y: 10, w: 100, h: 2 } };
  it("mismo bloque, destino, puntero y línea (aunque sean objetos nuevos) es lo mismo", () => {
    expect(sameDrag(d, { ...d, line: { x: 0, y: 10, w: 100, h: 2 } })).toBe(true);
    expect(sameDrag(null, null)).toBe(true);
  });
  it("cualquier cambio que se pinte lo distingue", () => {
    for (const over of [{ pos: 2 }, { before: null }, { hasTarget: false }, { x: 6 }, { y: 7 }, { line: null }, { line: { x: 0, y: 12, w: 100, h: 2 } }, { moved: ["b"] }, { mode: "keyboard" as const }]) {
      expect(sameDrag(d, { ...d, ...over })).toBe(false);
    }
    expect(sameDrag(d, null)).toBe(false);
  });
});
