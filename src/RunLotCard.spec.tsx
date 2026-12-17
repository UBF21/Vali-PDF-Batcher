// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RunLotCard, sheetOffsets } from "./RunLotCard";
import type { RunLotView, RunModel } from "./runModel";

afterEach(cleanup);
const lot: RunLotView = { n: 2, pages: 30, docs: 3, bytes: 0, status: "active" };
const base: RunModel = { lots: [lot], current: lot, docsInLot: 0, pagesInLot: 0, totalDocs: 3, totalPages: 30, sealed: 0, failed: 0, skipped: 0, sealing: false, docsDone: 0, docsJoined: 0, pagesJoined: 0, pending: 0, stage: "merge", phase: "merge" };

describe("sheetOffsets (montón de la referencia 02)", () => {
  it("la primera hoja va a 6 px y cada una sube max(4, páginas / 6), con tope de 24 px", () => {
    expect(sheetOffsets([12, 48, 6, 90, 3])).toEqual([6, 10, 18, 22, 30]);
  });
  it("sin páginas conocidas sube 4 px por hoja", () => {
    expect(sheetOffsets([undefined, undefined, undefined])).toEqual([6, 10, 14]);
  });
});

describe("RunLotCard · medidas de la referencia", () => {
  it("hojas de 72×90 en un montón de 112 px, colocadas alternando 12 y 18 px", () => {
    render(<RunLotCard model={{ ...base, docsInLot: 2, current: { ...lot, docPages: [12, 48, 6] } }} />);
    const [a, b] = screen.getAllByTestId("run-sheet");
    expect(a.className).toMatch(/h-\[90px\] w-\[72px\]/);
    expect([a.style.left, a.style.bottom, b.style.left, b.style.bottom]).toEqual(["12px", "6px", "18px", "10px"]);
    expect(screen.getByTestId("run-stack").className).toMatch(/size-28/);
    expect(screen.getByTestId("run-card").className).toMatch(/w-\[min\(360px/);
  });
});

describe("RunLotCard", () => {
  it("con el lote en marcha y nada unido aún, el montón muestra un hueco por cada PDF que espera", () => {
    render(<RunLotCard model={base} />);
    expect(screen.getAllByTestId("run-sheet-pending")).toHaveLength(3);
    expect(screen.queryAllByTestId("run-sheet")).toHaveLength(0);
  });
  it("las hojas ya unidas sustituyen a sus huecos y quedan los que faltan", () => {
    render(<RunLotCard model={{ ...base, docsInLot: 2, pagesInLot: 18 }} />);
    expect(screen.getAllByTestId("run-sheet")).toHaveLength(2);
    expect(screen.getAllByTestId("run-sheet-pending")).toHaveLength(1);
  });
  it("los huecos son decorativos y no pasan de las hojas visibles del montón", () => {
    const big: RunLotView = { ...lot, docs: 40 };
    render(<RunLotCard model={{ ...base, current: big, lots: [big], docsInLot: 2 }} />);
    expect(screen.getAllByTestId("run-sheet-pending")).toHaveLength(4);
    for (const g of screen.getAllByTestId("run-sheet-pending")) expect(g.getAttribute("aria-hidden")).toBe("true");
  });
  it("el anillo muestra el arco de trabajo mientras no hay páginas contadas", () => {
    render(<RunLotCard model={base} />);
    expect(screen.getByTestId("run-ring-work")).toBeTruthy();
  });
  it("el arco de trabajo sigue girando mientras el lote se une, aunque ya haya páginas contadas", () => {
    render(<RunLotCard model={{ ...base, docsInLot: 1, pagesInLot: 10, pagesJoined: 10 }} />);
    expect(screen.getByTestId("run-ring-work")).toBeTruthy();
  });
  it("el anillo cuenta las páginas de toda la unión, no solo las del lote en curso", () => {
    render(<RunLotCard model={{ ...base, pagesJoined: 12, totalPages: 30, docsInLot: 1, pagesInLot: 1 }} />);
    const ring = screen.getByTestId("run-ring");
    expect(ring.getAttribute("data-done")).toBe("12");
    expect(ring.getAttribute("data-total")).toBe("30");
    expect(screen.getByText("/ 30 págs")).toBeTruthy();
  });
  it("el anillo se llena según lo unido sobre el total", () => {
    const { container } = render(<RunLotCard model={{ ...base, pagesJoined: 15, totalPages: 30 }} />);
    const fill = container.querySelectorAll("svg circle")[container.querySelectorAll("svg circle").length - 1];
    expect(Number(fill.getAttribute("stroke-dashoffset"))).toBeCloseTo(251.3 / 2, 1);
  });
  it("en pausa no hay arco de trabajo", () => {
    const paused: RunLotView = { ...lot, status: "paused" };
    render(<RunLotCard model={{ ...base, current: paused, lots: [paused] }} />);
    expect(screen.queryByTestId("run-ring-work")).toBeNull();
  });
  it("sellado muestra el cuadernillo sin huecos ni arco", () => {
    render(<RunLotCard model={{ ...base, sealing: true, docsInLot: 3, pagesInLot: 30 }} />);
    expect(screen.queryByTestId("run-ring-work")).toBeNull();
    expect(screen.queryAllByTestId("run-sheet-pending")).toHaveLength(0);
    expect(screen.getByTestId("run-booklet")).toBeTruthy();
  });
  it("sin lote en curso no hay montón ni arco", () => {
    render(<RunLotCard model={{ ...base, current: null, lots: [], stage: "analyze", phase: "analyze" }} />);
    expect(screen.queryAllByTestId("run-sheet-pending")).toHaveLength(0);
    expect(screen.queryByTestId("run-ring-work")).toBeNull();
  });
});

describe("RunLotCard sellada", () => {
  const sealedModel = { ...base, sealing: true, docsInLot: 3, pagesInLot: 30, pagesJoined: 30 };
  it("hay un único check: el del sello, que va en la fila del título y no sobre el cuadernillo", () => {
    render(<RunLotCard model={sealedModel} />);
    const stamp = screen.getByText("Sellado");
    expect(stamp.querySelector("svg.lucide-check")).toBeTruthy();
    expect(stamp.parentElement?.tagName).toBe("P");
    expect(screen.getByTestId("run-booklet").querySelector("svg")).toBeNull();
    expect(screen.getByTestId("run-card").querySelectorAll("svg.lucide-check")).toHaveLength(1);
  });
  it("sin sellar no hay sello", () => {
    render(<RunLotCard model={base} />);
    expect(screen.queryByText("Sellado")).toBeNull();
  });
});

describe("RunLotCard texto de avance", () => {
  it("un lote de varios documentos cuenta los suyos", () => {
    render(<RunLotCard model={{ ...base, docsInLot: 1 }} />);
    expect(screen.getByText("1 de 3 documentos")).toBeTruthy();
  });
  it("un lote de un solo documento da la posición en toda la unión, no un «0 de 1»", () => {
    const one: RunLotView = { ...lot, docs: 1 };
    render(<RunLotCard model={{ ...base, current: one, lots: [one], docsDone: 19, totalDocs: 30 }} />);
    expect(screen.getByText("Documento 20 de 30")).toBeTruthy();
    expect(screen.queryByText(/de 1 documento/)).toBeNull();
  });
  it("la posición no pasa del total", () => {
    const one: RunLotView = { ...lot, docs: 1 };
    render(<RunLotCard model={{ ...base, current: one, lots: [one], docsDone: 30, totalDocs: 30 }} />);
    expect(screen.getByText("Documento 30 de 30")).toBeTruthy();
  });
});
