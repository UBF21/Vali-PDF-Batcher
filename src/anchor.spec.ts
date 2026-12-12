// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { firstVisiblePath, useAnchorScroll } from "./anchor";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const rect = (top: number, bottom: number) => () => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

describe("firstVisiblePath", () => {
  it("devuelve el primer documento cuyo borde inferior pasa del borde superior de la zona desplazable", () => {
    document.body.innerHTML = `<div data-slot="scroll-area-viewport"><ul data-row-list><li data-row data-path="a"></li><li data-row data-path="b"></li><li data-row data-path="c"></li></ul></div>`;
    const vp = document.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]")!;
    vp.getBoundingClientRect = rect(100, 600);
    const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-row]"));
    rows[0]!.getBoundingClientRect = rect(20, 80); // ya salió por arriba
    rows[1]!.getBoundingClientRect = rect(90, 150); // asoma
    rows[2]!.getBoundingClientRect = rect(150, 210);
    expect(firstVisiblePath()).toBe("b");
  });
  it("sin lista o sin filas devuelve null", () => {
    expect(firstVisiblePath()).toBeNull();
    document.body.innerHTML = `<ul data-row-list></ul>`;
    expect(firstVisiblePath()).toBeNull();
  });
});

describe("useAnchorScroll", () => {
  it("espera a que la vista esté lista y desplaza una sola vez por ancla", () => {
    const scroll = vi.fn();
    const { rerender } = renderHook(({ anchor, ready }) => useAnchorScroll(anchor, ready, scroll), { initialProps: { anchor: { path: "x", token: 1 }, ready: false } });
    expect(scroll).not.toHaveBeenCalled();
    rerender({ anchor: { path: "x", token: 1 }, ready: true });
    expect(scroll).toHaveBeenCalledWith("x");
    rerender({ anchor: { path: "x", token: 1 }, ready: true });
    expect(scroll).toHaveBeenCalledTimes(1);
    rerender({ anchor: { path: "y", token: 2 }, ready: true });
    expect(scroll).toHaveBeenLastCalledWith("y");
  });
  it("sin ancla no hace nada", () => {
    const scroll = vi.fn();
    renderHook(() => useAnchorScroll(null, true, scroll));
    expect(scroll).not.toHaveBeenCalled();
  });
});

describe("settleScroll", () => {
  it("corrige el desplazamiento con la posición real de la fila hasta alinearla y se detiene", async () => {
    const { settleScroll } = await import("./anchor");
    vi.useFakeTimers();
    document.body.innerHTML = `<div data-slot="scroll-area-viewport"><ul data-row-list><li data-row data-path="x"></li></ul></div>`;
    const vp = document.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]")!;
    const row = document.querySelector<HTMLElement>("[data-row]")!;
    vp.getBoundingClientRect = rect(100, 600);
    let rowTop = 400; // la fila está 300 px por debajo del borde superior
    row.getBoundingClientRect = () => rect(rowTop, rowTop + 50)();
    Object.defineProperty(vp, "scrollTop", {
      configurable: true,
      get: () => 0,
      set: (v: number) => {
        rowTop -= v;
      },
    });
    vp.scrollTop += 0;
    const again = vi.fn();
    const cancel = settleScroll("x", again);
    await vi.advanceTimersByTimeAsync(100);
    expect(Math.abs(rowTop - 100)).toBeLessThanOrEqual(2);
    expect(again).not.toHaveBeenCalled();
    cancel();
    vi.useRealTimers();
  });

  it("si la fila aún no está pintada vuelve a pedir el desplazamiento", async () => {
    const { settleScroll } = await import("./anchor");
    vi.useFakeTimers();
    document.body.innerHTML = `<div data-slot="scroll-area-viewport"><ul data-row-list></ul></div>`;
    const again = vi.fn();
    const cancel = settleScroll("falta", again, document, 3);
    await vi.advanceTimersByTimeAsync(100);
    expect(again).toHaveBeenCalledWith("falta");
    expect(again.mock.calls.length).toBeLessThanOrEqual(3);
    cancel();
    vi.useRealTimers();
  });
});
