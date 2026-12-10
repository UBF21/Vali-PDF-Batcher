// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MockIO } from "./ioMock";
import { resetThumbService, THUMB_WIDTH, useInView } from "./thumbs";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Probe({ always = false }: { always?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useInView(ref, always);
  return <div ref={ref} data-testid="probe" data-visible={String(visible)} />;
}

describe("anchos de miniatura", () => {
  it("la lista pide el mínimo del spec (120), la rejilla 240 y la ampliada más", () => {
    expect(THUMB_WIDTH.row).toBe(120);
    expect(THUMB_WIDTH.card).toBe(240);
    expect(THUMB_WIDTH.zoom).toBeGreaterThan(THUMB_WIDTH.card);
  });
});

describe("useInView", () => {
  it("con un solo IntersectionObserver para todos los elementos", () => {
    resetThumbService();
    MockIO.install();
    const { getAllByTestId } = render(
      <>
        <Probe />
        <Probe />
        <Probe />
      </>,
    );
    const created = MockIO.all.length;
    expect(created).toBeLessThanOrEqual(1);
    const [a, b] = getAllByTestId("probe");
    MockIO.show(a);
    expect(a.getAttribute("data-visible")).toBe("true");
    expect(b.getAttribute("data-visible")).toBe("false");
    MockIO.hide(a);
    expect(a.getAttribute("data-visible")).toBe("false");
  });

  it("sin IntersectionObserver (entorno antiguo) todo cuenta como visible", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const { getByTestId } = render(<Probe />);
    expect(getByTestId("probe").getAttribute("data-visible")).toBe("true");
  });

  it("con `always` es visible desde el primer momento", () => {
    resetThumbService();
    MockIO.install();
    const { getByTestId } = render(<Probe always />);
    expect(getByTestId("probe").getAttribute("data-visible")).toBe("true");
  });
});
