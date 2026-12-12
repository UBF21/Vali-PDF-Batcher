// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PlanChart } from "./PlanChart";
import type { Plan } from "./types";

const plan: Plan = {
  lots: [
    { n: 1, docs: [0], pages: 50, estBytes: 1, exceeds: false },
    { n: 2, docs: [1], pages: 20, estBytes: 1, exceeds: false },
  ],
  pending: [],
  stats: { lots: 2, pages: 70, fill: 0.7, estBytes: 2, low: 1, exceeds: 0 },
};

afterEach(cleanup);

describe("PlanChart", () => {
  it("dibuja la línea del límite de páginas cuando hay límite", () => {
    render(<PlanChart plan={plan} maxPages={50} />);
    const line = screen.getByTestId("limit-line");
    expect(line.getAttribute("aria-label")).toBe("Límite: 50 páginas");
  });
  it("usa el singular con un solo lote", () => {
    const one: Plan = { ...plan, lots: [plan.lots[0]], stats: { ...plan.stats, lots: 1 } };
    render(<PlanChart plan={one} maxPages={50} />);
    expect(screen.getByText(/^1 lote ·/)).toBeTruthy();
    expect(screen.queryByText(/1 lotes/)).toBeNull();
  });
  it("sin límite no dibuja la línea", () => {
    render(<PlanChart plan={plan} maxPages={null} />);
    expect(screen.queryByTestId("limit-line")).toBeNull();
  });
});

describe("PlanChart · variante en línea", () => {
  it("marca ámbar los lotes con poco contenido y mantiene la línea del límite", () => {
    render(<PlanChart plan={plan} maxPages={50} compact />);
    expect(screen.getByTestId("limit-line")).toBeTruthy();
    const states = [...document.querySelectorAll("[data-state]")].map((e) => e.getAttribute("data-state"));
    expect(states).toEqual(["ok", "low"]);
    expect(screen.queryByText(/Línea discontinua/)).toBeNull();
  });
  it("marca los lotes que exceden el límite", () => {
    const over: Plan = { ...plan, lots: [{ ...plan.lots[0], pages: 60, exceeds: true }] };
    render(<PlanChart plan={over} maxPages={50} compact />);
    expect(document.querySelector("[data-state]")?.getAttribute("data-state")).toBe("exceeds");
  });
});
