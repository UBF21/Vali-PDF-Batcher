// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RunRail, barGap, barMax } from "./RunRail";
import type { RunLotView } from "./runModel";

afterEach(cleanup);
const lots: RunLotView[] = [
  { n: 1, pages: 50, docs: 2, bytes: 0, status: "sealed" },
  { n: 2, pages: 25, docs: 1, bytes: 0, status: "active" },
  { n: 3, pages: 1, docs: 1, bytes: 0, status: "pending" },
];
const bars = () => [...screen.getByTestId("run-rail").querySelectorAll<HTMLElement>("[data-lot]")];
const draw = (props: Partial<Parameters<typeof RunRail>[0]> = {}) =>
  render(
    <TooltipProvider>
      <RunRail lots={lots} sealed={1} {...props} />
    </TooltipProvider>,
  );

describe("RunRail", () => {
  it("una barra por lote, en orden, con su estado y altura proporcional a las páginas (mínimo 8 %)", () => {
    draw();
    expect(bars().map((b) => [b.getAttribute("data-lot"), b.getAttribute("data-status"), b.querySelector("b")?.style.height])).toEqual([
      ["1", "sealed", "100%"],
      ["2", "active", "50%"],
      ["3", "pending", "8%"],
    ]);
    expect(screen.getByText("1 de 3 sellados")).toBeTruthy();
  });
  it("mide 56 px de alto como la referencia (40 en ventanas bajas) y separa 6 px con pocos lotes", () => {
    draw();
    const row = bars()[0].parentElement as HTMLElement;
    expect(row.className).toMatch(/\bh-14\b/);
    expect(row.className).toMatch(/short:h-10/);
    expect(row.style.gap).toBe("6px");
    expect([barGap(30), barGap(31), barMax(4), barMax(40)]).toEqual([6, 3, 96, 40]);
  });
  it("sin cierre ninguna barra ondea; en el cierre ondean escalonadas 24 ms", () => {
    const { unmount } = draw();
    expect(bars().some((b) => b.hasAttribute("data-wave"))).toBe(false);
    unmount();
    draw({ wave: true });
    expect(bars().map((b) => [b.hasAttribute("data-wave"), b.style.animationDelay])).toEqual([
      [true, "0ms"],
      [true, "24ms"],
      [true, "48ms"],
    ]);
  });
  it("las partes de un re-corte no repiten llave ni pierden su barra", () => {
    draw({ lots: [...lots, { n: 3, part: 2, label: "3b", extra: true, pages: 0, docs: 0, bytes: 0, status: "pending" }] });
    expect(bars()).toHaveLength(4);
  });
});
