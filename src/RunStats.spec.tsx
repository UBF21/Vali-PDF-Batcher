// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RunStats } from "./RunStats";
import type { RunModel } from "./runModel";

afterEach(cleanup);
const model: RunModel = { lots: [], current: null, docsInLot: 0, pagesInLot: 0, totalDocs: 9, totalPages: 90, sealed: 0, failed: 0, skipped: 0, sealing: false, docsDone: 3, docsJoined: 3, pagesJoined: 30, pending: 0, stage: "merge", phase: "merge" };

describe("RunStats", () => {
  it("muestra etiquetas y el tiempo transcurrido", () => {
    render(<RunStats model={model} docsDone={3} pagesDone={30} elapsed={65} pct01={0.05} />);
    expect(screen.getByText("Lotes listos")).toBeTruthy();
    expect(screen.getByText("Documentos")).toBeTruthy();
    expect(screen.getByText("Páginas")).toBeTruthy();
    expect(screen.getByTestId("run-elapsed").textContent).toBe("01:05");
    expect(screen.getByText("Transcurrido")).toBeTruthy();
  });
  it("con datos suficientes añade el estimado restante", () => {
    render(<RunStats model={model} docsDone={3} pagesDone={30} elapsed={10} pct01={0.5} />);
    expect(screen.getByText(/faltan ~00:10/)).toBeTruthy();
  });
  it("el tiempo y el estimado se marcan como regiones dinámicas para la comparación visual (data-vr-mask)", () => {
    render(<RunStats model={model} docsDone={3} pagesDone={30} elapsed={10} pct01={0.5} />);
    expect(screen.getByTestId("run-elapsed").hasAttribute("data-vr-mask")).toBe(true);
    expect(screen.getByText(/faltan ~00:10/).hasAttribute("data-vr-mask")).toBe(true);
  });
});
