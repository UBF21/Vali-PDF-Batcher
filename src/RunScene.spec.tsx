// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RunPhases } from "./RunPhases";
import { RunRail } from "./RunRail";
import { RunWall } from "./RunWall";
import { deriveRun, phaseOf, type RunLotView } from "./runModel";
import type { Plan, Progress } from "./types";

afterEach(cleanup);
const lots: RunLotView[] = [
  { n: 1, pages: 10, docs: 3, bytes: 0, status: "sealed" },
  { n: 2, pages: 20, docs: 2, bytes: 0, status: "active" },
  { n: 3, pages: 5, docs: 1, bytes: 0, status: "pending" },
  { n: 4, pages: 5, docs: 1, bytes: 0, status: "failed" },
];

describe("RunWall", () => {
  it("dibuja una columna por lote y un recuadro por documento, con su índice global", () => {
    render(<RunWall lots={lots} docsDone={4} pending={0} />);
    const wall = screen.getByTestId("run-wall");
    expect(within(wall).getAllByRole("listitem")).toHaveLength(4);
    expect(wall.querySelectorAll("[data-doc]")).toHaveLength(7);
    expect(wall.querySelector('[data-doc="6"]')).toBeTruthy();
  });
  it("marca como unidos solo los documentos ya hechos y resalta los del lote en curso", () => {
    render(<RunWall lots={lots} docsDone={4} pending={0} />);
    const state = (i: number) => document.querySelector(`[data-doc="${i}"]`)?.getAttribute("data-state");
    expect([0, 1, 2, 3].map(state)).toEqual(["done", "done", "done", "done"]);
    expect(state(4)).toBe("live");
    expect(state(5)).toBe("wait");
  });
  it("avisa de los documentos que requieren atención", () => {
    const { rerender } = render(<RunWall lots={lots} docsDone={0} pending={1} />);
    expect(screen.getByText("1 requiere atención")).toBeTruthy();
    rerender(<RunWall lots={lots} docsDone={0} pending={3} />);
    expect(screen.getByText("3 requieren atención")).toBeTruthy();
  });
  it("con muchos documentos no crea nada animado: 500 recuadros estáticos", () => {
    const big: RunLotView[] = Array.from({ length: 10 }, (_, i) => ({ n: i + 1, pages: 50, docs: 50, bytes: 0, status: "pending" as const }));
    render(<RunWall lots={big} docsDone={0} pending={0} />);
    expect(document.querySelectorAll("[data-doc]")).toHaveLength(500);
  });
});

describe("RunRail", () => {
  it("una barra por lote con su estado, decorativa", () => {
    render(<RunRail lots={lots} sealed={1} />);
    const rail = screen.getByTestId("run-rail");
    expect(rail.getAttribute("aria-hidden")).toBe("true");
    expect([...rail.querySelectorAll("[data-lot]")].map((e) => e.getAttribute("data-status"))).toEqual(["sealed", "active", "pending", "failed"]);
    expect(screen.getByText("1 de 4 sellados")).toBeTruthy();
    expect(screen.getByText("1 con fallo")).toBeTruthy();
  });
});

describe("RunPhases", () => {
  it("marca la fase actual con aria-current y las pasadas como hechas", () => {
    render(<RunPhases current={2} paused={false} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(items.map((i) => i.getAttribute("aria-current"))).toEqual([null, null, "step", null]);
    expect(items.map((i) => i.getAttribute("data-state"))).toEqual(["done", "done", "active", "pending"]);
  });
  it("sin noticias del motor todo está pendiente; no se da nada por hecho", () => {
    render(<RunPhases current={-1} paused={false} />);
    expect(screen.getAllByRole("listitem").map((i) => i.getAttribute("data-state"))).toEqual(["pending", "pending", "pending", "pending"]);
  });
  it("con la fase de guardado todo lo anterior está hecho", () => {
    render(<RunPhases current={3} paused={false} />);
    expect(screen.getAllByRole("listitem").map((i) => i.getAttribute("data-state"))).toEqual(["done", "done", "done", "active"]);
  });
});

describe("deriveRun · escena", () => {
  const plan: Plan = {
    lots: [
      { n: 1, docs: [0, 1], pages: 5, estBytes: 1, exceeds: false },
      { n: 2, docs: [2], pages: 3, estBytes: 1, exceeds: false },
    ],
    pending: [3],
    stats: { lots: 2, pages: 8, fill: 1, estBytes: 2, low: 0, exceeds: 0 },
  };
  const docs = [2, 3, 3].map((pages, i) => ({ path: `${i}`, name: `${i}`, size: 1, pages, status: "ok" as const, modified: 0, created: 0 }));
  it("expone documentos hechos, pendientes y páginas por documento", () => {
    const p: Progress = { phase: "merge", lot: 1, lotsTotal: 2, pdfsDone: 1, pagesDone: 2, lotsSealed: 0, pct: 0.2, outcomes: [] };
    const m = deriveRun(p, plan, false, docs);
    expect(m.docsDone).toBe(1);
    expect(m.pending).toBe(1);
    expect(m.lots[0].docPages).toEqual([2, 3]);
    expect(phaseOf(m)).toBe(2);
  });
  it("pasa a Guardar solo cuando el motor anuncia que guarda", () => {
    const sealed: Progress = { phase: "seal", lot: 2, lotsTotal: 2, pdfsDone: 3, pagesDone: 8, lotsSealed: 2, pct: 1, outcomes: [{ n: 1, status: "sealed" }, { n: 2, status: "sealed" }] };
    expect(phaseOf(deriveRun(sealed, plan, false))).toBe(2);
    expect(phaseOf(deriveRun({ ...sealed, phase: "reports" }, plan, false))).toBe(3);
  });
});
