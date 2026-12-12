// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LotGrid } from "./LotGrid";
import { ScrollArea } from "@/components/ui/scroll-area";
import { columnsFor, GRID_VIRTUALIZE_AFTER } from "./gridVirtual/gridLayout";
import { resetThumbService } from "./thumbs";
import type { DocInfo, Plan } from "./types";

vi.mock("./api", () => ({ api: { thumbnail: vi.fn(async () => new Uint8Array([1]).buffer) } }));

const N = 500;
const doc = (i: number, status: DocInfo["status"] = "ok"): DocInfo => ({ path: `C:/in/f${i}.pdf`, name: `f${i}.pdf`, size: 2048, pages: status === "ok" ? 1 : null, status, modified: 0 });
const docs = Array.from({ length: N }, (_, i) => doc(i));
const plan: Plan = {
  lots: [
    { n: 1, docs: docs.slice(0, 250).map((_, i) => i), pages: 250, estBytes: 1, exceeds: false },
    { n: 2, docs: docs.slice(250).map((_, i) => i + 250), pages: 250, estBytes: 1, exceeds: false },
  ],
  pending: [],
  stats: { lots: 2, pages: N, fill: 1, estBytes: 1, low: 0, exceeds: 0 },
};
const noop = () => undefined;
const WIDTH = 600;
const COLS = columnsFor(WIDTH);

// jsdom no tiene geometría: la zona desplazable mide 700 px de alto, la caja 600 de ancho y cada fila de tarjetas 330 px.
const realRect = HTMLElement.prototype.getBoundingClientRect;
const sizes = ["offsetHeight", "offsetWidth", "clientHeight", "clientWidth"] as const;
const saved = sizes.map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k) ?? Object.getOwnPropertyDescriptor(Element.prototype, k)] as const);
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const h = this.hasAttribute("data-vrow") ? 330 : 700;
    return { x: 0, y: 0, top: 0, left: 0, bottom: h, right: WIDTH, width: WIDTH, height: h, toJSON: () => ({}) };
  };
  for (const k of sizes) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get() { return k === "clientWidth" ? WIDTH : k.endsWith("Height") ? (this.hasAttribute("data-vrow") ? 330 : 700) : WIDTH; } });
  resetThumbService();
  URL.createObjectURL = () => "blob:tarjeta";
  URL.revokeObjectURL = () => undefined;
});
afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = realRect;
  for (const [k, d] of saved) {
    if (d) Object.defineProperty(HTMLElement.prototype, k, d);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
  }
});

const show = (over: Partial<Parameters<typeof LotGrid>[0]> = {}, list = docs, p = plan) =>
  render(
    <ScrollArea className="h-96">
      <LotGrid docs={list} plan={p} maxPages={300} onRemove={noop} {...over} />
    </ScrollArea>,
  );
const painted = () => Array.from(document.querySelectorAll<HTMLElement>("[data-testid=lot-grid] [data-row]"));

describe("LotGrid: rejilla virtualizada (spec 3)", () => {
  it("con 500 documentos solo pinta una ventana de tarjetas (≲ 5 × columnas) y la altura total es la de todas", () => {
    show();
    const grid = screen.getByTestId("lot-grid");
    expect(grid.hasAttribute("data-virtual")).toBe(true);
    expect(grid.getAttribute("role")).toBe("list");
    expect(COLS).toBeGreaterThan(1);
    expect(painted().length).toBeGreaterThan(0);
    expect(painted().length).toBeLessThanOrEqual(5 * COLS);
    // Más de N/cols filas de ≥ 280 px.
    expect(parseInt(grid.style.height, 10)).toBeGreaterThan((N / COLS) * 280);
  });

  it("con pocas tarjetas (≤ 120) mantiene el DOM de siempre: secciones y listas, todas pintadas, sin data-virtual", () => {
    const few = docs.slice(0, GRID_VIRTUALIZE_AFTER);
    const p: Plan = { ...plan, lots: [{ n: 1, docs: few.map((_, i) => i), pages: few.length, estBytes: 1, exceeds: false }] };
    show({}, few, p);
    const grid = screen.getByTestId("lot-grid");
    expect(grid.hasAttribute("data-virtual")).toBe(false);
    expect(grid.getAttribute("role")).toBe("group");
    expect(painted()).toHaveLength(GRID_VIRTUALIZE_AFTER);
    expect(screen.getAllByRole("list").map((l) => l.getAttribute("aria-label"))).toEqual(["Lote 1"]);
  });

  it("sin zona desplazable que medir pinta todas (no hay dónde virtualizar)", () => {
    // Basta con superar el umbral: pintar los 500 sin virtualizar cuesta segundos y haría el test dependiente de la carga de la máquina.
    const many = docs.slice(0, GRID_VIRTUALIZE_AFTER + 30);
    const p: Plan = { ...plan, lots: [{ n: 1, docs: many.map((_, i) => i), pages: many.length, estBytes: 1, exceeds: false }] };
    render(<LotGrid docs={many} plan={p} maxPages={300} onRemove={noop} />);
    expect(screen.getByTestId("lot-grid").hasAttribute("data-virtual")).toBe(false);
    expect(painted()).toHaveLength(many.length);
  });

  it("cada tarjeta y cada encabezado son elementos de una lista con su lugar entre los 502; las filas no se anuncian", () => {
    show();
    const items = screen.getAllByRole("listitem");
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.getAttribute("aria-setsize") === String(N + 2))).toBe(true);
    const header = items.find((i) => i.hasAttribute("data-lot-cut"))!;
    expect(header.getAttribute("aria-posinset")).toBe("1");
    const first = painted()[0]!;
    expect(first.getAttribute("aria-posinset")).toBe("2");
    expect(first.getAttribute("aria-label")).toBe("f0.pdf, lote 1, orden 1");
    expect(document.querySelectorAll("[data-vrow]")[0]!.getAttribute("role")).toBe("presentation");
  });

  it("solo una tarjeta es parada de Tab (roving tabindex): la primera, y la que recibe el foco la releva", async () => {
    show();
    const tabbable = () => painted().filter((c) => c.tabIndex === 0);
    expect(tabbable()).toHaveLength(1);
    expect(tabbable()[0]!.dataset.path).toBe("C:/in/f0.pdf");
    const second = painted()[1]!;
    act(() => second.focus());
    expect(tabbable()).toHaveLength(1);
    expect(tabbable()[0]).toBe(second);
    expect(screen.getByRole("status").textContent).toBe("Documento 2 de 500");
  });

  it("↓ salta una fila de tarjetas (misma columna), → pasa a la siguiente y Supr/Espacio/Intro siguen funcionando", async () => {
    const onRemove = vi.fn();
    const onToggle = vi.fn();
    const onPreview = vi.fn();
    // Sin pausas entre teclas (delay: null): el resultado no depende de temporizadores ni de la carga de la máquina.
    const user = userEvent.setup({ delay: null });
    show({ onRemove, onToggle, onPreview });
    const cards = painted();
    act(() => cards[0]!.focus());
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(cards[1]);
    await user.keyboard("{ArrowDown}");
    expect((document.activeElement as HTMLElement).dataset.path).toBe(`C:/in/f${1 + COLS}.pdf`);
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(cards[1]);
    await user.keyboard(" ");
    expect(onToggle).toHaveBeenCalledWith("C:/in/f1.pdf");
    await user.keyboard("{Enter}");
    expect(onPreview).toHaveBeenCalledWith("C:/in/f1.pdf", true);
    await user.keyboard("{Delete}");
    expect(onRemove).toHaveBeenCalledWith("C:/in/f1.pdf");
  });

  it("la fila con el foco no se desmonta aunque se desplace lejos", () => {
    show();
    const first = painted()[0]!;
    act(() => first.focus());
    const viewport = document.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    act(() => {
      viewport.scrollTop = 60000;
      viewport.dispatchEvent(new Event("scroll"));
    });
    expect(document.contains(first)).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  it("el destello del lote marca su encabezado y la casilla refleja la selección", () => {
    show({ flash: new Set([1]), selected: new Set(["C:/in/f0.pdf"]), onToggle: noop });
    const cut = document.querySelector("[data-lot-cut='1']")!;
    expect(cut.hasAttribute("data-flash")).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Seleccionar f0.pdf" }) as HTMLElement).getAttribute("data-state")).toBe("checked");
  });
});
