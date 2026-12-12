// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LotList } from "./LotList";
import { ScrollArea } from "@/components/ui/scroll-area";
import { resetThumbService } from "./thumbs";
import { VIRTUALIZE_AFTER } from "./virtualRows";
import type { DocInfo, Plan } from "./types";

vi.mock("./api", () => ({ api: { thumbnail: vi.fn(async () => new Uint8Array([1]).buffer) } }));

const N = 500;
const doc = (i: number): DocInfo => ({ path: `C:/in/f${i}.pdf`, name: `f${i}.pdf`, size: 2048, pages: 1, status: "ok", modified: 0 });
const docs = Array.from({ length: N }, (_, i) => doc(i));
const plan: Plan = {
  lots: [{ n: 1, docs: docs.map((_, i) => i), pages: N, estBytes: 1, exceeds: false }],
  pending: [],
  stats: { lots: 1, pages: N, fill: 1, estBytes: 1, low: 0, exceeds: 0 },
};
const noop = () => undefined;

// jsdom no tiene geometría: la zona desplazable mide 400 px de alto y cada fila 52 px.
const realRect = HTMLElement.prototype.getBoundingClientRect;
const sizes = ["offsetHeight", "offsetWidth", "clientHeight", "clientWidth"] as const;
const saved = sizes.map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k) ?? Object.getOwnPropertyDescriptor(Element.prototype, k)] as const);
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const h = this.tagName === "LI" ? 52 : 400;
    return { x: 0, y: 0, top: 0, left: 0, bottom: h, right: 600, width: 600, height: h, toJSON: () => ({}) };
  };
  for (const k of sizes) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => (k.endsWith("Height") ? 400 : 600) });
  resetThumbService();
  URL.createObjectURL = () => "blob:fila";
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

describe("LotList: virtualización (spec §12.8)", () => {
  it("fuera de una zona desplazable (sin dónde medir) pinta todas las filas", () => {
    // Basta con superar el umbral: pintar los 500 sin virtualizar cuesta segundos y haría el test dependiente de la carga de la máquina.
    const many = docs.slice(0, VIRTUALIZE_AFTER + 30);
    const p: Plan = { ...plan, lots: [{ n: 1, docs: many.map((_, i) => i), pages: many.length, estBytes: 1, exceeds: false }] };
    render(<LotList docs={many} plan={p} maxPages={50} onRemove={noop} />);
    expect(document.querySelectorAll("[data-row]")).toHaveLength(many.length);
    expect(document.querySelector("[data-virtual]")).toBeNull();
  });

  it("dentro de una zona desplazable con 500 documentos solo pinta una ventana, con su posición accesible", () => {
    render(
      <ScrollArea className="h-96">
        <LotList docs={docs} plan={plan} maxPages={50} onRemove={noop} />
      </ScrollArea>,
    );
    const list = document.querySelector("[data-virtual]") as HTMLElement;
    expect(list).toBeTruthy();
    const painted = list.querySelectorAll("[data-row]").length;
    expect(painted).toBeGreaterThan(0);
    expect(painted).toBeLessThan(60);
    // Cada fila dice qué lugar ocupa entre las 501 (el corte de lote + 500 documentos).
    const first = list.querySelector("li[aria-posinset]") as HTMLElement;
    expect(first.getAttribute("aria-setsize")).toBe(String(N + 1));
    expect(list.style.height).not.toBe("");
  });

  it("una lista corta nunca se virtualiza", () => {
    const few = docs.slice(0, VIRTUALIZE_AFTER - 5);
    const p: Plan = { ...plan, lots: [{ n: 1, docs: few.map((_, i) => i), pages: few.length, estBytes: 1, exceeds: false }] };
    render(
      <ScrollArea className="h-96">
        <LotList docs={few} plan={p} maxPages={50} onRemove={noop} />
      </ScrollArea>,
    );
    expect(document.querySelector("[data-virtual]")).toBeNull();
    expect(document.querySelectorAll("[data-row]")).toHaveLength(few.length);
  });
});

describe("LotList: destello del lote (spec §4.5)", () => {
  it("el chip del lote marcado lleva data-flash y la animación; los demás no", () => {
    const two: Plan = {
      lots: [
        { n: 1, docs: [0], pages: 1, estBytes: 1, exceeds: false },
        { n: 2, docs: [1], pages: 1, estBytes: 1, exceeds: false },
      ],
      pending: [],
      stats: plan.stats,
    };
    render(<LotList docs={docs.slice(0, 2)} plan={two} maxPages={50} onRemove={noop} flash={new Set([2])} />);
    const cuts = Array.from(document.querySelectorAll("[data-lot-cut]"));
    expect(cuts.map((c) => c.hasAttribute("data-flash"))).toEqual([false, true]);
    expect(cuts[1].className).toContain("animate-lot-flash");
    expect(cuts[1].className).toContain("motion-reduce:animate-none");
    expect(cuts[0].className).not.toContain("animate-lot-flash");
  });
});
