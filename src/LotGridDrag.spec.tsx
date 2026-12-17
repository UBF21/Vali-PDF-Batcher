// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LotGrid } from "./LotGrid";
import { resetThumbService } from "./thumbs";
import type { DocInfo, Plan } from "./types";

vi.mock("./api", () => ({ api: { thumbnail: vi.fn(async () => new Uint8Array([1]).buffer) } }));

const doc = (name: string, status: DocInfo["status"] = "ok"): DocInfo => ({ path: `C:/in/${name}`, name, size: 2048, pages: status === "ok" ? 4 : null, status, modified: 0 });
const docs = ["a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.pdf"].map((n) => doc(n));
const plan: Plan = {
  lots: [{ n: 1, docs: [0, 1, 2, 3, 4], pages: 20, estBytes: 1, exceeds: false }],
  pending: [],
  stats: { lots: 1, pages: 20, fill: 1, estBytes: 1, low: 0, exceeds: 0 },
};
const P = (n: string) => `C:/in/${n}.pdf`;
const noop = () => undefined;

/** jsdom no tiene geometría: las tarjetas miden 100 x 100 px y están en una fila (la i-ésima empieza en 100 * i); la caja mide 600 px. */
const realRect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.hasAttribute("data-row")) {
      const i = Array.from(this.parentElement!.children).indexOf(this);
      return { x: i * 100, y: 0, left: i * 100, top: 0, right: i * 100 + 100, bottom: 100, width: 100, height: 100, toJSON: () => ({}) };
    }
    return { x: 0, y: 0, left: 0, top: 0, right: 600, bottom: 300, width: 600, height: 300, toJSON: () => ({}) };
  };
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  resetThumbService();
  URL.createObjectURL = () => "blob:card";
  URL.revokeObjectURL = () => undefined;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  HTMLElement.prototype.getBoundingClientRect = realRect;
});

const handle = (name: string) => screen.getByLabelText(`Arrastrar para reordenar «${name}»`);
const mount = (over: Partial<Parameters<typeof LotGrid>[0]> = {}) => {
  const onMoveTo = vi.fn();
  render(<LotGrid docs={docs} plan={plan} maxPages={50} onRemove={noop} onMoveTo={onMoveTo} {...over} />);
  return onMoveTo;
};
const drag = (from: string, x: number, y = 50) => {
  fireEvent.pointerDown(handle(from), { pointerId: 1, button: 0, clientX: 450, clientY: 50 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: x, clientY: y });
};

describe("LotGrid: arrastre de tarjetas (orden manual)", () => {
  it("cada tarjeta de un lote lleva su asa; sin orden manual no hay asas", () => {
    mount();
    expect(screen.getAllByLabelText(/^Arrastrar para reordenar/)).toHaveLength(5);
    cleanup();
    render(<LotGrid docs={docs} plan={plan} maxPages={50} onRemove={noop} />);
    expect(screen.queryByLabelText(/Arrastrar para reordenar/)).toBeNull();
  });

  it("soltar sobre la mitad izquierda de una tarjeta la inserta delante; sobre la derecha, detrás", () => {
    const onMoveTo = mount();
    drag("e.pdf", 130);
    expect(document.querySelector("[data-drop-line]")).toBeTruthy();
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).toHaveBeenLastCalledWith([P("e")], P("b"));
    drag("e.pdf", 180);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).toHaveBeenLastCalledWith([P("e")], P("c"));
  });

  it("el hueco entre tarjetas usa la más cercana; pasado el final de la fila, va al final", () => {
    const onMoveTo = mount();
    drag("a.pdf", 590, 200);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).toHaveBeenLastCalledWith([P("a")], null);
  });

  it("Esc cancela; soltar fuera de la caja no mueve nada", () => {
    const onMoveTo = mount();
    drag("a.pdf", 250);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(window, { pointerId: 1 });
    drag("a.pdf", 900);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).not.toHaveBeenCalled();
  });

  it("con el teclado: Espacio sobre el asa, flecha y Espacio; el lector recibe el anuncio", () => {
    const onMoveTo = mount();
    fireEvent.keyDown(handle("c.pdf"), { key: " " });
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(document.querySelector("[data-drag-live]")?.textContent).toBe("«c.pdf» movido a la posición 2 de 5.");
    fireEvent.keyDown(window, { key: " " });
    expect(onMoveTo).toHaveBeenCalledWith([P("c")], P("b"));
  });

  it("con documentos seleccionados, arrastrar uno de ellos mueve toda la selección y la tarjeta levantada se atenúa", () => {
    const onMoveTo = mount({ selected: new Set([P("a"), P("e")]), onToggle: noop });
    drag("e.pdf", 230);
    expect(document.querySelector("[data-row][data-path='C:/in/a.pdf']")?.hasAttribute("data-lifted")).toBe(true);
    expect(document.querySelector("[data-drag-ghost]")?.textContent).toBe("a.pdf +1");
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).toHaveBeenCalledWith([P("a"), P("e")], P("c"));
  });
});
