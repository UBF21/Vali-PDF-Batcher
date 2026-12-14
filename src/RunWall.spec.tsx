// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunLotView } from "./runModel";
import { RunWall } from "./RunWall";

vi.mock("./useBoxSize", () => ({ useBoxSize: () => ({ ref: { current: null }, width: 900, height: 300 }) }));

afterEach(cleanup);
const lot = (n: number, status: RunLotView["status"]): RunLotView => ({ n, pages: 1, docs: 1, bytes: 0, status });
const head = (container: HTMLElement, n: number) => container.querySelector(`li[data-lot="${n}"] > span`) as HTMLElement;

describe("RunWall", () => {
  it("el lote sellado marca su cabecera con el icono Check de lucide, no con un carácter de texto", () => {
    const { container } = render(<RunWall lots={[lot(1, "sealed"), lot(2, "pending")]} docsDone={1} pending={0} />);
    const sealed = head(container, 1);
    expect(sealed.querySelector("svg.lucide-check")).toBeTruthy();
    expect(sealed.textContent).toBe("");
  });

  it("el lote fallido usa el icono X y el pendiente muestra su número", () => {
    const { container } = render(<RunWall lots={[lot(1, "failed"), lot(2, "pending")]} docsDone={0} pending={0} />);
    expect(head(container, 1).querySelector("svg.lucide-x")).toBeTruthy();
    expect(head(container, 1).textContent).toBe("");
    expect(head(container, 2).textContent).toBe("2");
    expect(head(container, 2).querySelector("svg")).toBeNull();
  });

  it("los iconos son decorativos", () => {
    const { container } = render(<RunWall lots={[lot(1, "sealed")]} docsDone={1} pending={0} />);
    expect(head(container, 1).querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});
