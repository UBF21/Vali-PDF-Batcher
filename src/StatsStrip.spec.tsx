// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { StatsStrip } from "./StatsStrip";
import type { Plan } from "./types";

afterEach(cleanup);
const plan: Plan = {
  lots: [
    { n: 1, docs: [0], pages: 50, estBytes: 1, exceeds: false },
    { n: 2, docs: [1], pages: 20, estBytes: 1, exceeds: false },
  ],
  pending: [],
  stats: { lots: 2, pages: 70, fill: 0.7, estBytes: 2048, low: 1, exceeds: 0 },
};

describe("StatsStrip", () => {
  it("muestra las métricas y la gráfica de distribución con la línea del límite", () => {
    render(<StatsStrip plan={plan} maxPages={50} />);
    expect(screen.getByRole("group", { name: "Resumen del lote" })).toBeTruthy();
    expect(screen.getByText("70 %")).toBeTruthy();
    expect(screen.getByText("lote casi vacío")).toBeTruthy();
    expect(screen.getByRole("figure", { name: "Distribución de los lotes" })).toBeTruthy();
    expect(screen.getByTestId("limit-line")).toBeTruthy();
  });
});
