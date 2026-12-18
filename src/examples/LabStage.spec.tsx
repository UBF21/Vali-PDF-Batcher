// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { replayTo } from "./events";
import { LabStage } from "./LabStage";
import { buildLabPlan, defaultData, setCap, SCENARIOS, type LabPlan } from "./scenarios";

const counter = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@number-flow/react", () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }));
vi.mock("./labLayout", async (orig) => {
  const mod = await orig<typeof import("./labLayout")>();
  return { ...mod, formatLabNumber: (...a: Parameters<typeof mod.formatLabNumber>) => (counter.calls++, mod.formatLabNumber(...a)) };
});

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

const paginas = buildLabPlan("paginas", defaultData("paginas"));
const at = (plan: LabPlan, step: number) => replayTo(plan.plan.events, step, plan.unit);
const noop = () => {};
const props = (plan: LabPlan, step: number) => ({ plan, replay: at(plan, step), playing: false, selected: null, onSelect: noop });

describe("LabStage", () => {
  it("mide 480 px de alto, con la cola y los lotes rotulados, y todos los documentos en la cola al empezar", () => {
    render(<LabStage {...props(paginas, 0)} />);
    const stage = screen.getByRole("group", { name: "Escenario: cola de documentos y lotes" });
    expect(stage.className).toContain("h-[480px]");
    expect(stage.className).toContain("rounded-xl");
    expect(screen.getByText("Cola · en el orden de tu lista")).toBeTruthy();
    expect(screen.getByText("Lotes")).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(6);
    expect(screen.queryAllByRole("group", { name: /Lote/ })).toHaveLength(0);
  });

  it("los documentos colocados salen de la cola (ya no son botones) y su lote aparece", () => {
    render(<LabStage {...props(paginas, 2)} />);
    expect(screen.getAllByRole("button")).toHaveLength(4);
    expect(screen.getByRole("group", { name: "Lote 1" })).toBeTruthy();
  });

  it("selecciona por documento de origen y avisa al tocar una tarjeta de la cola", () => {
    const onSelect = vi.fn();
    render(<LabStage {...props(paginas, 0)} selected={1} onSelect={onSelect} />);
    expect(screen.getByRole("button", { name: "Documento B, 8 páginas" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Documento C, 9 páginas" }));
    expect(onSelect).toHaveBeenCalledWith(2);
  });

  it("la cinta solo corre con `playing`", () => {
    const { container, rerender } = render(<LabStage {...props(paginas, 0)} />);
    expect(container.querySelector(".lab-belt-run")).toBeNull();
    rerender(<LabStage {...props(paginas, 0)} playing />);
    expect(container.querySelector(".lab-belt-run")).not.toBeNull();
  });

  it("sacude la tarjeta que no cupo", () => {
    const { container } = render(<LabStage {...props(paginas, 3)} />);
    expect(container.querySelectorAll(".lab-shake")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Documento C, 9 páginas" }).className).toContain("lab-shake");
  });

  it("un paso que no mueve la cola solo re-renderiza lo que cambió (tarjetas memoizadas)", () => {
    const { rerender } = render(<LabStage {...props(paginas, 2)} />);
    counter.calls = 0;
    rerender(<LabStage {...props(paginas, 3)} />);
    // El lote 1 se sella y la tarjeta C se sacude: dos repintados, no uno por cada documento.
    expect(counter.calls).toBeLessThanOrEqual(2);
  });
});

describe("LabStage con más de 5 lotes", () => {
  const many = buildLabPlan("paginas", setCap(SCENARIOS.paginas, defaultData("paginas"), 10));
  const scroll = vi.fn();
  beforeEach(() => {
    scroll.mockClear();
    Element.prototype.scrollIntoView = scroll;
  });

  it("el contenido es más ancho que el escenario y nunca trunca lotes", () => {
    const { container } = render(<LabStage {...props(many, many.plan.events.length)} />);
    expect(many.plan.lots.length).toBeGreaterThan(5);
    expect(screen.getAllByRole("group", { name: /^Lote \d+$/ })).toHaveLength(many.plan.lots.length);
    const inner = container.querySelector(".relative.h-\\[478px\\]") as HTMLElement;
    expect(parseInt(inner.style.width, 10)).toBeGreaterThan(5 * 170);
  });

  it("al abrirse un lote lo trae a la vista con inline «nearest», suave", () => {
    render(<LabStage {...props(many, many.plan.events.length)} />);
    expect(scroll).toHaveBeenCalledWith({ inline: "nearest", block: "nearest", behavior: "smooth" });
  });

  it("con «reducir movimiento» el desplazamiento es instantáneo", () => {
    const mq = { matches: true, addEventListener: () => {}, removeEventListener: () => {} };
    vi.stubGlobal("matchMedia", () => mq);
    render(<LabStage {...props(many, many.plan.events.length)} />);
    expect(scroll).toHaveBeenCalledWith({ inline: "nearest", block: "nearest", behavior: "auto" });
    vi.unstubAllGlobals();
  });

  it("con 5 lotes o menos no se desplaza", () => {
    render(<LabStage {...props(paginas, paginas.plan.events.length)} />);
    expect(scroll).not.toHaveBeenCalled();
  });
});
