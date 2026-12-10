import { describe, expect, it, vi } from "vitest";
import { shortcutsFor } from "./navigation";

describe("shortcutsFor", () => {
  it("asigna Ctrl+1 a Ctrl+4 a Lotes, Ayuda, Perfiles e Historial, en el orden de la barra lateral", () => {
    const navigate = vi.fn();
    const map = shortcutsFor(navigate);
    for (const k of ["ctrl+1", "ctrl+2", "ctrl+3", "ctrl+4"]) map[k]();
    expect(navigate.mock.calls.map((c) => c[0])).toEqual(["batch", "docs", "profiles", "history"]);
  });

  it("no define atajos fuera de ese rango", () => {
    expect(Object.keys(shortcutsFor(() => undefined))).toEqual(["ctrl+1", "ctrl+2", "ctrl+3", "ctrl+4"]);
  });
});
