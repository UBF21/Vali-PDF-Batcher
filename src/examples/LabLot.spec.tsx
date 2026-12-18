// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LabLot, type LabLotProps } from "./LabLot";

vi.mock("@number-flow/react", () => ({ default: ({ value }: { value: number }) => <span data-testid="flow">{value}</span> }));

afterEach(cleanup);

const base: LabLotProps = { lot: { n: 2, docs: [0, 1], acc: 18, status: "open" }, unit: "pages", cap: 25, eff: 25 };

describe("LabLot", () => {
  it("abierto: grupo «Lote 2» a 160 px de ancho y 332 de alto, con la cantidad y el tope", () => {
    const { container } = render(<LabLot {...base} />);
    const lot = screen.getByRole("group", { name: "Lote 2" });
    expect([lot.style.left, lot.style.top, lot.style.width, lot.style.height]).toEqual(["190px", "134px", "160px", "332px"]);
    expect(lot.getAttribute("data-status")).toBe("open");
    expect(screen.getByTestId("flow").textContent).toBe("18");
    expect(lot.textContent).toContain("/ 25 pág.");
    expect(screen.getByText("Abierto")).toBeTruthy();
    expect(container.querySelector(".lab-seal")).toBeNull();
    expect(container.querySelectorAll(".lab-spark")).toHaveLength(0);
  });

  it("el anillo de progreso usa stroke-dashoffset = 88 × (1 − llenado)", () => {
    const { container } = render(<LabLot {...base} lot={{ ...base.lot, acc: 10 }} cap={25} />);
    const fg = container.querySelectorAll("svg circle")[1] as SVGCircleElement;
    expect(fg.style.strokeDashoffset).toBe(String(88 * (1 - 10 / 25)));
  });

  it("sellado: insignia «Sellado», sello con check y 12 partículas", () => {
    const { container } = render(<LabLot {...base} lot={{ ...base.lot, status: "sealed" }} />);
    expect(screen.getByText("Sellado")).toBeTruthy();
    expect(container.querySelector(".lab-seal svg")).not.toBeNull();
    expect(container.querySelectorAll(".lab-spark")).toHaveLength(12);
    expect(container.querySelector(".lab-lot-seal")).not.toBeNull();
  });

  it("excede: insignia «Excede» y sello, pero sin partículas", () => {
    const { container } = render(<LabLot {...base} lot={{ ...base.lot, acc: 60, status: "excess" }} />);
    expect(screen.getByText("Excede")).toBeTruthy();
    expect(container.querySelector(".lab-seal")).not.toBeNull();
    expect(container.querySelectorAll(".lab-spark")).toHaveLength(0);
  });

  it("la línea de holgura solo aparece si el tope efectivo es menor, al 95 % del carril", () => {
    const { container, rerender } = render(<LabLot {...base} />);
    expect(container.querySelector(".border-warning")).toBeNull();
    rerender(<LabLot {...base} unit="mb" cap={12} eff={11.4} />);
    const line = container.querySelector(".border-warning") as HTMLElement;
    expect(parseFloat(line.style.top)).toBeCloseTo(62 + 216 * (11.4 / 12), 5);
  });

  it("en MB la unidad sale traducida y el tope con un decimal", () => {
    render(<LabLot {...base} unit="mb" cap={12} eff={12} />);
    expect(screen.getByRole("group").textContent).toContain("/ 12,0 MB");
  });
});
