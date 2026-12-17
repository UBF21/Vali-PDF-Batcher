// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunLots } from "./RunLots";
import type { RunLotView } from "./runModel";

afterEach(cleanup);
const lots: RunLotView[] = [
  { n: 1, pages: 10, docs: 1, bytes: 2048, status: "sealed" },
  { n: 2, pages: 20, docs: 2, bytes: 0, status: "active" },
  { n: 3, pages: 5, docs: 1, bytes: 0, status: "pending" },
  { n: 4, pages: 5, docs: 1, bytes: 0, status: "failed" },
];

describe("RunLots", () => {
  it("muestra nombre, estado, páginas y peso por lote", () => {
    render(<RunLots lots={lots} pagesInLot={10} />);
    expect(screen.getByText("Sellado")).toBeTruthy();
    expect(screen.getByText("Uniendo")).toBeTruthy();
    expect(screen.getByText("Pendiente")).toBeTruthy();
    expect(screen.getByText("Falló")).toBeTruthy();
    expect(screen.getByText(/^10 págs · 2,0 KB$/)).toBeTruthy();
  });
  it("es una lista de actividad: en curso arriba, terminados del más reciente al más antiguo y pendientes al final", () => {
    const rows: RunLotView[] = [
      { n: 1, pages: 1, docs: 1, bytes: 0, status: "sealed", doneAt: 0 },
      { n: 2, pages: 1, docs: 1, bytes: 0, status: "failed", doneAt: 1 },
      { n: 3, pages: 1, docs: 1, bytes: 0, status: "active" },
      { n: 4, pages: 1, docs: 1, bytes: 0, status: "pending" },
    ];
    render(<RunLots lots={rows} pagesInLot={0} />);
    const items = screen.getByRole("list", { name: "Lotes de la unión" }).querySelectorAll("li");
    expect([...items].map((li) => li.getAttribute("data-key"))).toEqual(["3-1", "2-1", "1-1", "4-1"]);
    expect([...items].map((li) => li.querySelector("p")?.textContent)).toEqual(["Lote 3", "Lote 2", "Lote 1", "Lote 4"]);
  });
  it("al sellarse un lote, las tarjetas se reordenan con FLIP (Web Animations, 200 ms)", () => {
    const animate = vi.fn(() => ({}) as Animation);
    HTMLElement.prototype.animate = animate as never;
    // jsdom no maqueta: cada tarjeta «mide» 60 px según su puesto en la lista.
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) {
        return this.parentElement ? [...this.parentElement.children].indexOf(this) * 60 : 0;
      },
    });
    const before: RunLotView[] = [
      { n: 1, pages: 1, docs: 1, bytes: 0, status: "active" },
      { n: 2, pages: 1, docs: 1, bytes: 0, status: "pending" },
    ];
    const { rerender } = render(<RunLots lots={before} pagesInLot={0} />);
    expect(animate).not.toHaveBeenCalled();
    rerender(<RunLots lots={[{ ...before[0], status: "sealed", doneAt: 0 }, { ...before[1], status: "active" }]} pagesInLot={0} />);
    expect(animate).toHaveBeenCalled();
    expect(animate.mock.calls.every((c) => (c as unknown[])[1] && ((c as unknown[])[1] as KeyframeAnimationOptions).duration === 200)).toBe(true);
  });
  it("al cambiar el lote en curso la lista vuelve a mostrarlo midiendo su sitio real (offsetTop), no el trasladado por el FLIP", () => {
    HTMLElement.prototype.animate = vi.fn(() => ({}) as Animation) as never;
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) {
        return this.parentElement ? [...this.parentElement.children].indexOf(this) * 60 : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 56 });
    const rows: RunLotView[] = [1, 2, 3, 4].map((n) => ({ n, pages: 1, docs: 1, bytes: 0, status: n === 1 ? "active" : "pending" }));
    const { rerender } = render(<RunLots lots={rows} pagesInLot={0} />);
    const vp = screen.getByRole("list", { name: "Lotes de la unión" }).closest("[data-slot=scroll-area-viewport]") as HTMLElement;
    vp.scrollTop = 150;
    // getBoundingClientRect devolvería una posición trasladada: aquí sería engañosa a propósito.
    const real = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = () => ({ top: 500, bottom: 556, left: 0, right: 0, width: 0, height: 56, x: 0, y: 500, toJSON: () => ({}) });
    rerender(<RunLots lots={rows.map((r) => ({ ...r, status: r.n === 1 ? "sealed" : r.n === 2 ? "active" : "pending", doneAt: r.n === 1 ? 0 : undefined }))} pagesInLot={0} />);
    HTMLElement.prototype.getBoundingClientRect = real;
    expect(vp.scrollTop).toBe(0);
  });
  it("no pinta nada sin lotes", () => {
    const { container } = render(<RunLots lots={[]} pagesInLot={0} />);
    expect(container.firstChild).toBeNull();
  });
  it("la lista tiene scroll propio", () => {
    render(<RunLots lots={lots} pagesInLot={0} />);
    expect(screen.getByRole("list", { name: "Lotes de la unión" }).closest("[data-slot=scroll-area-viewport]")).not.toBeNull();
  });
  it("las partes de un re-corte van como «Lote 2b», con su aviso de continuación y sin repetir llaves", () => {
    const rows: RunLotView[] = [
      { n: 2, part: 1, label: "2", pages: 20, docs: 2, bytes: 0, status: "sealed" },
      { n: 2, part: 2, label: "2b", extra: true, pages: 0, docs: 0, bytes: 0, status: "active", recutting: false },
      { n: 3, part: 1, label: "3", pages: 5, docs: 1, bytes: 0, status: "pending" },
    ];
    render(<RunLots lots={rows} pagesInLot={0} />);
    expect(screen.getByText("Lote 2")).toBeTruthy();
    expect(screen.getByText("Lote 2b")).toBeTruthy();
    expect(screen.getByText("Continuación del lote 2")).toBeTruthy();
  });
  it("mientras re-corta, la tarjeta dice «Re-cortando»", () => {
    render(<RunLots lots={[{ n: 1, part: 1, label: "1", pages: 5, docs: 1, bytes: 0, status: "active", recutting: true }]} pagesInLot={1} />);
    expect(screen.getByText("Re-cortando")).toBeTruthy();
    expect(screen.queryByText("Uniendo")).toBeNull();
  });
});
