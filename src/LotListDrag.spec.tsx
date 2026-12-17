// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LotList } from "./LotList";
import { ScrollArea } from "@/components/ui/scroll-area";
import { resetThumbService } from "./thumbs";
import type { DocInfo, Plan } from "./types";

vi.mock("./api", () => ({ api: { thumbnail: vi.fn(async () => new Uint8Array([1]).buffer) } }));

const doc = (name: string, status: DocInfo["status"] = "ok", piece?: { from: number; to: number }): DocInfo => ({
  path: `C:/in/${name}`,
  name,
  size: 2048,
  pages: 4,
  status,
  modified: 0,
  ...(piece ? { piece: { n: 1, total: 2, originalPages: 4, ...piece } } : {}),
});
const planOf = (n: number, pending: number[] = []): Plan => ({
  lots: [{ n: 1, docs: Array.from({ length: n }, (_, i) => i), pages: n * 4, estBytes: 1, exceeds: false }],
  pending,
  stats: { lots: 1, pages: n * 4, fill: 1, estBytes: 1, low: 0, exceeds: 0 },
});
const five = ["a", "b", "c", "d", "e"].map((n) => doc(`${n}.pdf`));
const P = (n: string) => `C:/in/${n}.pdf`;

/** jsdom no tiene geometría: cada fila mide 50 px y la zona desplazable 400 px de alto; la lista ocupa 600 px de ancho. */
const realRect = HTMLElement.prototype.getBoundingClientRect;
const sizes = ["offsetHeight", "offsetWidth", "clientHeight", "clientWidth", "offsetTop"] as const;
const saved = sizes.map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k) ?? Object.getOwnPropertyDescriptor(Element.prototype, k)] as const);
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const h = this.tagName === "LI" ? 50 : 400;
    return { x: 0, y: 0, top: 0, left: 0, bottom: h, right: 600, width: 600, height: h, toJSON: () => ({}) };
  };
  for (const k of sizes) {
    Object.defineProperty(HTMLElement.prototype, k, {
      configurable: true,
      get(this: HTMLElement) {
        if (k === "offsetTop") return this.tagName === "LI" ? Array.from(this.parentElement!.children).indexOf(this) * 50 : 0;
        if (k === "offsetHeight") return this.tagName === "LI" ? 50 : 400;
        return k.endsWith("Height") ? 400 : 600;
      },
    });
  }
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  resetThumbService();
  URL.createObjectURL = () => "blob:fila";
  URL.revokeObjectURL = () => undefined;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  HTMLElement.prototype.getBoundingClientRect = realRect;
  for (const [k, d] of saved) {
    if (d) Object.defineProperty(HTMLElement.prototype, k, d);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
  }
});

const noop = () => undefined;
const handle = (name: string) => screen.getByLabelText(`Arrastrar para reordenar «${name}»`);
const mount = (docs: DocInfo[], plan: Plan, over: Partial<Parameters<typeof LotList>[0]> = {}) => {
  const onMoveTo = vi.fn();
  render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={noop} onMoveTo={onMoveTo} {...over} />);
  return onMoveTo;
};
/** Las filas de documento: la primera es la fila 1 (la 0 es el chip de corte del lote), así que el documento i empieza en (i + 1) * 50 px. */
const yOf = (docIndex: number, frac = 0.25) => (docIndex + 1 + frac) * 50;
const drag = (from: string, y: number) => {
  fireEvent.pointerDown(handle(from), { pointerId: 1, button: 0, clientX: 100, clientY: 60 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: y });
};

describe("LotList: asas de arrastre (orden manual)", () => {
  it("cada documento de un lote lleva su asa; los pendientes y las listas sin orden manual no", () => {
    const docs = [doc("a.pdf"), doc("roto.pdf", "corrupt")];
    const plan: Plan = { ...planOf(1), pending: [1] };
    mount(docs, plan);
    expect(handle("a.pdf")).toBeTruthy();
    expect(screen.queryByLabelText(/Arrastrar para reordenar «roto/)).toBeNull();
    cleanup();
    render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={noop} />);
    expect(screen.queryByLabelText(/Arrastrar para reordenar/)).toBeNull();
  });

  it("arrastrar una fila sobre otra mueve el bloque delante de ella y dibuja la línea de inserción", () => {
    const onMoveTo = mount(five, planOf(5));
    drag("a.pdf", yOf(3));
    // El puntero está en la mitad superior del documento d (índice 3): se inserta delante de d.
    expect(document.querySelector("[data-drop-line]")).toBeTruthy();
    expect(document.querySelector("[data-drag-ghost]")?.textContent).toBe("a.pdf");
    expect(document.querySelector("li[data-path='C:/in/a.pdf']")?.hasAttribute("data-lifted")).toBe(true);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).toHaveBeenCalledWith([P("a")], P("d"));
    expect(document.querySelector("[data-drop-line]")).toBeNull();
  });

  it("soltar debajo de la última fila lo manda al final", () => {
    const onMoveTo = mount(five, planOf(5));
    drag("b.pdf", yOf(4, 0.9));
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).toHaveBeenCalledWith([P("b")], null);
  });

  it("con documentos seleccionados, arrastrar uno de ellos mueve toda la selección", () => {
    const onMoveTo = mount(five, planOf(5), { selected: new Set([P("b"), P("d")]), onToggle: noop });
    drag("d.pdf", yOf(0, 0.1));
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).toHaveBeenCalledWith([P("b"), P("d")], P("a"));
  });

  it("Esc cancela, y soltar fuera de la lista (a un lado) no mueve nada", () => {
    const onMoveTo = mount(five, planOf(5));
    drag("a.pdf", yOf(2));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).not.toHaveBeenCalled();
    drag("a.pdf", yOf(2));
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 900, clientY: yOf(2) });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).not.toHaveBeenCalled();
  });

  it("con el teclado: Espacio, flechas y Espacio producen el mismo resultado y el lector recibe el anuncio", () => {
    const onMoveTo = mount(five, planOf(5));
    const h = handle("e.pdf");
    h.focus();
    fireEvent.keyDown(h, { key: " " });
    for (let i = 0; i < 3; i++) fireEvent.keyDown(window, { key: "ArrowUp" });
    const live = document.querySelector("[data-drag-live]") as HTMLElement;
    expect(live.getAttribute("aria-live")).toBe("assertive");
    expect(live.textContent).toBe("«e.pdf» movido a la posición 2 de 5.");
    expect(document.querySelector("[data-drop-line]")).toBeTruthy();
    fireEvent.keyDown(window, { key: " " });
    expect(onMoveTo).toHaveBeenCalledWith([P("e")], P("b"));
  });

  it("el asa se anuncia como elemento arrastrable y refleja si está levantada", () => {
    mount(five, planOf(5));
    const h = handle("a.pdf");
    expect(h.getAttribute("aria-roledescription")).toBe("elemento arrastrable");
    expect(h.getAttribute("aria-pressed")).toBe("false");
    fireEvent.keyDown(h, { key: " " });
    expect(handle("a.pdf").getAttribute("aria-pressed")).toBe("true");
  });

  it("con el modo dividir, las piezas de un documento se mueven como un solo bloque y se inserta delante del bloque, no a mitad", () => {
    const docs = [doc("a.pdf"), doc("g.pdf", "ok", { from: 1, to: 2 }), doc("g.pdf", "ok", { from: 3, to: 4 }), doc("c.pdf")];
    const onMoveTo = mount(docs, planOf(4));
    // El bloque de g ocupa las filas 2 y 3 (100 a 200 px, mitad en 150): en la primera pieza cae delante de g; pasada la mitad, detrás.
    drag("c.pdf", yOf(1, 0.1));
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).toHaveBeenCalledWith([P("c")], P("g"));
    onMoveTo.mockClear();
    drag("a.pdf", yOf(2, 0.1));
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).toHaveBeenCalledWith([P("a")], P("c"));
    onMoveTo.mockClear();
    // Arrastrar una pieza mueve el documento entero.
    fireEvent.pointerDown(screen.getAllByLabelText("Arrastrar para reordenar «g.pdf»")[1], { pointerId: 1, button: 0, clientX: 100, clientY: 150 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: yOf(0, 0.1) });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).toHaveBeenCalledWith([P("g")], P("a"));
  });
});

describe("LotList: arrastre con la lista virtualizada", () => {
  const many = Array.from({ length: 500 }, (_, i) => doc(`f${i}.pdf`));
  it("el destino sale de la posición lógica, aunque solo haya unas decenas de filas pintadas", () => {
    const onMoveTo = vi.fn();
    render(
      <ScrollArea className="h-96">
        <LotList docs={many} plan={planOf(500)} maxPages={50} onRemove={noop} onMoveTo={onMoveTo} />
      </ScrollArea>,
    );
    const list = document.querySelector("[data-virtual]") as HTMLElement;
    expect(list.querySelectorAll("[data-row]").length).toBeLessThan(60);
    fireEvent.pointerDown(within(list).getByLabelText("Arrastrar para reordenar «f0.pdf»"), { pointerId: 1, button: 0, clientX: 100, clientY: 60 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 52 * 4 + 5 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMoveTo).toHaveBeenCalledWith(["C:/in/f0.pdf"], "C:/in/f3.pdf");
  });
});
