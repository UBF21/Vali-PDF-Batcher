// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RunHeader } from "./RunHeader";
import { deriveRun } from "./runModel";
import type { Plan, Progress } from "./types";

afterEach(cleanup);
const plan: Plan = {
  lots: [{ n: 1, docs: [0], pages: 50, estBytes: 1, exceeds: false }],
  pending: [],
  stats: { lots: 1, pages: 50, fill: 1, estBytes: 1, low: 0, exceeds: 0 },
};
const progress: Progress = { phase: "merge", lot: 1, lotsTotal: 1, pdfsDone: 0, pagesDone: 38, lotsSealed: 0, pct: 0.4, outcomes: [] };

describe("RunHeader", () => {
  it("anuncia el lote actual en una región viva y cortés", () => {
    render(<RunHeader progress={progress} model={deriveRun(progress, plan, false)} paused={false} pct={40} />);
    const live = screen.getByRole("status");
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.textContent).toBe("Lote 1 de 1 · 38 de 50 págs");
  });
  it("el icono solo se anima con movimiento permitido y se detiene en pausa", () => {
    const { rerender } = render(<RunHeader progress={progress} model={deriveRun(progress, plan, false)} paused={false} pct={40} />);
    expect(screen.getByTestId("run-icon").className).toMatch(/motion-safe:animate-live/);
    rerender(<RunHeader progress={progress} model={deriveRun(progress, plan, true)} paused pct={40} />);
    expect(screen.getByTestId("run-icon").className).not.toMatch(/animate-live/);
    expect(screen.getByRole("status").textContent).toMatch(/En pausa/);
  });
  it("sin progreso dice Preparando", () => {
    render(<RunHeader progress={null} model={deriveRun(null, plan, false)} paused={false} pct={0} />);
    expect(screen.getByText("Preparando…")).toBeTruthy();
  });
});
