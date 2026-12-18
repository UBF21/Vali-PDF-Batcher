// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Summary } from "./events";
import { LabStats } from "./LabStats";

// NumberFlow anima en un elemento propio que jsdom no completa: se sustituye por el número en texto (como en RunSave.spec).
vi.mock("@number-flow/react", () => ({
  default: ({ value, suffix }: { value: number; suffix?: string }) => <span>{String(value) + (suffix ?? "")}</span>,
}));

afterEach(cleanup);

const summary: Summary = { lots: 3, total: 60, fill: 0.8, lastLot: 5, improvement: null };

describe("LabStats", () => {
  it("muestra Lotes, Total, Relleno y Último lote con sus notas", () => {
    render(<LabStats summary={summary} unit="pages" docCount={6} lookahead={false} lookOn />);
    const labels = ["Lotes", "Total", "Relleno", "Último lote"];
    for (const l of labels) expect(screen.getByText(l)).toBeTruthy();
    expect(screen.getByText("documentos unidos en 3 archivos")).toBeTruthy();
    expect(screen.getByText("6 documentos")).toBeTruthy();
    expect(screen.getByText("80 %")).toBeTruthy();
    expect(screen.queryByText("Mejora")).toBeNull();
  });
  it("en Adelantar la cuarta tarjeta es «Mejora» con relleno antes y después", () => {
    const s = { ...summary, fill: 0.84, improvement: { from: 0.7, to: 0.84 } };
    render(<LabStats summary={s} unit="pages" docCount={7} lookahead lookOn />);
    expect(screen.getByText("Mejora")).toBeTruthy();
    expect(screen.getByText("70 %")).toBeTruthy();
    expect(screen.getAllByText("84 %").length).toBeGreaterThan(0);
    expect(screen.getByText("relleno sin adelantar y con adelantar")).toBeTruthy();
    expect(screen.queryByText("Último lote")).toBeNull();
  });
  it("con Adelantar apagado la nota lo dice", () => {
    render(<LabStats summary={summary} unit="pages" docCount={7} lookahead lookOn={false} />);
    expect(screen.getByText("Adelantar apagado")).toBeTruthy();
  });
  it("son 4 tarjetas y pasan a 2 columnas en ancho estrecho", () => {
    const { container } = render(<LabStats summary={summary} unit="mb" docCount={1} lookahead={false} lookOn />);
    const grid = container.firstElementChild!;
    expect(grid.children).toHaveLength(4);
    expect(grid.className).toContain("max-[900px]:grid-cols-2");
  });
});
