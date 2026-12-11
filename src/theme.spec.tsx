// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const setTheme = vi.fn();
vi.mock("next-themes", () => ({ useTheme: () => ({ setTheme }) }));
import { useLegacyThemeMigration } from "./theme";

beforeEach(() => {
  setTheme.mockClear();
  window.localStorage.clear();
});
afterEach(cleanup);

describe("useLegacyThemeMigration", () => {
  it("pasa el tema viejo a next-themes y lo borra de los ajustes", () => {
    const clear = vi.fn();
    renderHook(() => useLegacyThemeMigration("dark", true, clear));
    expect(setTheme).toHaveBeenCalledWith("dark");
    expect(clear).toHaveBeenCalledTimes(1);
  });
  it("no pisa una elección que next-themes ya recuerda", () => {
    window.localStorage.setItem("theme", "light");
    const clear = vi.fn();
    renderHook(() => useLegacyThemeMigration("dark", true, clear));
    expect(setTheme).not.toHaveBeenCalled();
    expect(clear).toHaveBeenCalled();
  });
  it("no hace nada con «system» ni antes de que los ajustes estén cargados", () => {
    const clear = vi.fn();
    renderHook(() => useLegacyThemeMigration("system", true, clear));
    renderHook(() => useLegacyThemeMigration("dark", false, clear));
    expect(setTheme).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });
});
