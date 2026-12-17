import { describe, expect, it, vi } from "vitest";
import { shortcutsFor } from "./navigation";

describe("shortcutsFor", () => {
  it("asigna Ctrl+1 a Ctrl+6 a Lotes, Ayuda, Perfiles, Historial, Ajustes y Vigilancia (Ajustes no se mueve de Ctrl+5)", () => {
    const navigate = vi.fn();
    const map = shortcutsFor(navigate);
    for (const k of ["ctrl+1", "ctrl+2", "ctrl+3", "ctrl+4", "ctrl+5", "ctrl+6"]) map[k]();
    expect(navigate.mock.calls.map((c) => c[0])).toEqual(["batch", "docs", "profiles", "history", "settings", "watch"]);
  });

  it("no define atajos fuera de ese rango", () => {
    expect(Object.keys(shortcutsFor(() => undefined))).toEqual(["ctrl+1", "ctrl+2", "ctrl+3", "ctrl+4", "ctrl+5", "ctrl+6"]);
  });
});
