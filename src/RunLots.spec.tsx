// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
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
  it("no pinta nada sin lotes", () => {
    const { container } = render(<RunLots lots={[]} pagesInLot={0} />);
    expect(container.firstChild).toBeNull();
  });
  it("la lista tiene scroll propio", () => {
    render(<RunLots lots={lots} pagesInLot={0} />);
    expect(screen.getByRole("list", { name: "Lotes de la unión" }).className).toMatch(/overflow-y-auto/);
  });
});
