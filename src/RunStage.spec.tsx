// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RunStage } from "./RunStage";
import type { RunModel } from "./runModel";

afterEach(cleanup);
const lot = { n: 2, pages: 30, docs: 3, bytes: 0, status: "active" as const };
const base: RunModel = { lots: [lot], current: lot, docsInLot: 2, pagesInLot: 18, totalDocs: 3, totalPages: 30, sealed: 0, failed: 0, skipped: 0, sealing: false, docsDone: 2, docsJoined: 2, pagesJoined: 18, pending: 0, stage: "merge", phase: "merge" };

describe("RunStage", () => {
  it("apila una hoja por PDF unido y es decorativa", () => {
    render(<RunStage model={base} paused={false} />);
    expect(screen.getAllByTestId("run-sheet")).toHaveLength(2);
    expect(screen.getByTestId("run-stage").getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByText("2 de 3 documentos")).toBeTruthy();
  });
  it("solo la última hoja entra animada (la clase se anula con movimiento reducido en run-motion.css)", () => {
    render(<RunStage model={base} paused={false} />);
    const sheets = screen.getAllByTestId("run-sheet");
    expect(sheets[0].className).not.toMatch(/run-sheet-in/);
    expect(sheets[1].className).toMatch(/run-sheet-in/);
  });
  it("al sellar muestra el cuadernillo en lugar de las hojas", () => {
    render(<RunStage model={{ ...base, sealing: true, docsInLot: 3, pagesInLot: 30 }} paused={false} />);
    expect(screen.queryAllByTestId("run-sheet")).toHaveLength(0);
    expect(screen.getByTestId("run-booklet")).toBeTruthy();
    expect(screen.getByText("Sellado")).toBeTruthy();
    expect(screen.queryByText("Lote sellado")).toBeNull();
  });
  it("sin lote en curso dice qué hace el motor según su fase", () => {
    const idle = { ...base, current: null, docsInLot: 0, pagesInLot: 0 };
    const { rerender } = render(<RunStage model={{ ...idle, stage: "waiting", phase: null }} paused={false} />);
    expect(screen.getByText("Esperando el primer lote")).toBeTruthy();
    expect(screen.getByText("Preparando…")).toBeTruthy();
    rerender(<RunStage model={{ ...idle, stage: "analyze", phase: "analyze" }} paused={false} />);
    expect(screen.getByText("Verificando los documentos")).toBeTruthy();
    rerender(<RunStage model={{ ...idle, stage: "group", phase: "group" }} paused={false} />);
    expect(screen.getByText("Fijando los lotes")).toBeTruthy();
    rerender(<RunStage model={{ ...idle, stage: "save", phase: "reports" }} paused={false} />);
    expect(screen.getByText("Guardando el resultado")).toBeTruthy();
  });
  it("un lote fallido no se presenta como unido", () => {
    const failed = { ...lot, status: "failed" as const };
    render(<RunStage model={{ ...base, lots: [failed], current: failed, docsInLot: 0, pagesInLot: 0, failed: 1, phase: "seal" }} paused={false} />);
    expect(screen.getByText("No se pudo sellar")).toBeTruthy();
    expect(screen.queryByTestId("run-booklet")).toBeNull();
  });
});
