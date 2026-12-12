// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGridWidth } from "./useGridWidth";

let notify: () => void = () => undefined;
let disconnect = vi.fn();
const realRO = window.ResizeObserver;
let width = 500;

function Probe() {
  const ref = useRef<HTMLDivElement>(null);
  const w = useGridWidth(ref);
  return (
    <div ref={ref} data-testid="box">
      {w}
    </div>
  );
}

beforeEach(() => {
  width = 500;
  disconnect = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  window.ResizeObserver = class {
    constructor(cb: () => void) {
      notify = cb;
    }
    observe() {}
    unobserve() {}
    disconnect = disconnect;
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  window.ResizeObserver = realRO;
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

describe("useGridWidth", () => {
  it("mide el ancho al montar, lo actualiza al redimensionar (redondeado) y se desconecta al salir", () => {
    const { unmount } = render(<Probe />);
    expect(screen.getByTestId("box").textContent).toBe("500");
    width = 733.6;
    act(() => notify());
    expect(screen.getByTestId("box").textContent).toBe("733");
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it("sin ResizeObserver mide una vez y no falla", () => {
    // @ts-expect-error simulamos un entorno sin la API
    delete window.ResizeObserver;
    render(<Probe />);
    expect(screen.getByTestId("box").textContent).toBe("500");
  });
});
