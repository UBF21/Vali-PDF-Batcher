// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LabCard, type LabCardProps } from "./LabCard";

afterEach(cleanup);

const base: LabCardProps = {
  name: "A",
  value: 10,
  unit: "pages",
  src: 0,
  x: 20,
  y: 32,
  w: 104,
  h: 58,
  inLot: false,
  selected: false,
  exceeds: false,
  shake: false,
  advanced: false,
  onSelect: () => {},
};

describe("LabCard en la cola", () => {
  it("es un botón con nombre «Documento A, 10 páginas» y aria-pressed según la selección", () => {
    const { rerender } = render(<LabCard {...base} />);
    const btn = screen.getByRole("button", { name: "Documento A, 10 páginas" });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    rerender(<LabCard {...base} selected />);
    expect(screen.getByRole("button", { name: "Documento A, 10 páginas" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("al pulsarla avisa con el documento de origen", () => {
    const onSelect = vi.fn();
    render(<LabCard {...base} src={3} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  it("pinta su rectángulo, el degradado del color del documento y el tamaño con su unidad", () => {
    render(<LabCard {...base} src={2} />);
    const btn = screen.getByRole("button");
    expect([btn.style.left, btn.style.top, btn.style.width, btn.style.height]).toEqual(["20px", "32px", "104px", "58px"]);
    expect(btn.style.background).toContain("var(--lab-doc-3)");
    expect(btn.textContent).toContain("10 pág.");
  });

  it("en MB usa un decimal y la unidad, también en el nombre accesible", () => {
    render(<LabCard {...base} unit="mb" value={6} />);
    expect(screen.getByRole("button", { name: "Documento A, 6,0 MB" })).toBeTruthy();
  });
});

describe("LabCard en el lote", () => {
  const inLot = { ...base, inLot: true, x: 28, y: 196, w: 144, h: 84 };

  it("es un div sin interacción: no hay botón", () => {
    render(<LabCard {...inLot} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("A")).toBeTruthy();
    expect(screen.getByText("10 pág.")).toBeTruthy();
  });

  it("por debajo de 46 px se vuelve compacta: sin hoja, padding de 4 px y lateral de 12", () => {
    const { container, rerender } = render(<LabCard {...inLot} h={84} />);
    expect(container.querySelector("b")).not.toBeNull();
    rerender(<LabCard {...inLot} h={40} />);
    expect(container.querySelector("b")).toBeNull();
    expect(container.firstElementChild!.className).toMatch(/py-1\b/);
    expect(container.firstElementChild!.className).toMatch(/px-3\b/);
  });

  it("si excede lleva el anillo destructive y el chip «Excede»", () => {
    const { container } = render(<LabCard {...inLot} exceeds />);
    expect(screen.getByText("Excede")).toBeTruthy();
    expect(container.firstElementChild!.className).toContain("var(--destructive)");
  });

  it("el adelantado lleva su chip y la sacudida su clase", () => {
    const { container } = render(<LabCard {...base} advanced shake />);
    expect(screen.getByText("Adelantado")).toBeTruthy();
    expect(container.firstElementChild!.className).toContain("lab-shake");
  });

  it("el chip «Adelantado» es solo un icono (texto para lectores): no deja el nombre en 0 px ni tapa el tamaño", () => {
    for (const h of [84, 40]) {
      const { unmount } = render(<LabCard {...inLot} h={h} advanced />);
      expect(screen.getByText("Adelantado").className).toContain("sr-only");
      expect(screen.getByText("A")).toBeTruthy();
      expect(screen.getByText("10 pág.")).toBeTruthy();
      unmount();
    }
  });

  it("anima solo propiedades de caja explícitas, nunca `transition: all`", () => {
    const { container } = render(<LabCard {...base} />);
    const cls = container.firstElementChild!.className;
    expect(cls).toContain("transition-property:left,top,width,height");
    expect(cls).not.toMatch(/transition-all/);
  });
});
