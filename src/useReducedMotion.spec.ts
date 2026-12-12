// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useReducedMotion } from "./useReducedMotion";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubMedia(matches: boolean) {
  let on: (() => void) | null = null;
  const mq = {
    matches,
    addEventListener: (_: string, f: () => void) => (on = f),
    removeEventListener: () => (on = null),
  };
  vi.stubGlobal("matchMedia", () => mq);
  return (v: boolean) => {
    mq.matches = v;
    on?.();
  };
}

describe("useReducedMotion", () => {
  it("sin matchMedia (pruebas) no reduce", () => {
    expect(renderHook(() => useReducedMotion()).result.current).toBe(false);
  });
  it("refleja la preferencia del sistema y sus cambios en vivo", () => {
    const set = stubMedia(true);
    const { result } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(true);
    act(() => set(false));
    expect(result.current).toBe(false);
  });
});
