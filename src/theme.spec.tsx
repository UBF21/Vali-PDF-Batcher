// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSystemTheme } from "./theme";

type Listener = (e: { matches: boolean }) => void;
let dark = false;
let listeners: Listener[] = [];

beforeEach(() => {
  dark = false;
  listeners = [];
  document.documentElement.className = "";
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return dark;
    },
    addEventListener: (_: string, l: Listener) => listeners.push(l),
    removeEventListener: (_: string, l: Listener) => (listeners = listeners.filter((x) => x !== l)),
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useSystemTheme", () => {
  it("aplica la clase dark según el sistema y la quita al volver a claro", () => {
    dark = true;
    renderHook(() => useSystemTheme());
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    act(() => {
      dark = false;
      listeners.forEach((l) => l({ matches: false }));
    });
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
  it("deja de escuchar al desmontar", () => {
    const { unmount } = renderHook(() => useSystemTheme());
    expect(listeners).toHaveLength(1);
    unmount();
    expect(listeners).toHaveLength(0);
  });
});
