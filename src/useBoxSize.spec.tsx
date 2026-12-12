// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useBoxSize } from "./useBoxSize";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Probe() {
  const { ref, width, height } = useBoxSize<HTMLDivElement>();
  return (
    <div ref={ref} data-testid="box">
      {width}x{height}
    </div>
  );
}

describe("useBoxSize", () => {
  it("mide el elemento y se actualiza al redimensionar", () => {
    let fire: () => void = () => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          fire = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    render(<Probe />);
    const box = screen.getByTestId("box");
    Object.defineProperty(box, "clientWidth", { configurable: true, value: 640 });
    Object.defineProperty(box, "clientHeight", { configurable: true, value: 240 });
    act(() => fire());
    expect(box.textContent).toBe("640x240");
  });
  it("sin ResizeObserver queda en 0x0 sin fallar", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    render(<Probe />);
    expect(screen.getByTestId("box").textContent).toBe("0x0");
  });
});
