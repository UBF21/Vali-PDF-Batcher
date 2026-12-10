import { describe, expect, it, vi } from "vitest";
import { shortcutsFor } from "./navigation";

describe("shortcutsFor", () => {
  it("asigna Ctrl+1 y Ctrl+2 a Lotes y Ayuda, en el orden de la barra lateral", () => {
    const navigate = vi.fn();
    const map = shortcutsFor(navigate);
    map["ctrl+1"]();
    map["ctrl+2"]();
    expect(navigate.mock.calls.map((c) => c[0])).toEqual(["batch", "docs"]);
  });

  it("no define atajos fuera de ese rango (aún no hay Historial ni Perfiles)", () => {
    expect(Object.keys(shortcutsFor(() => undefined))).toEqual(["ctrl+1", "ctrl+2"]);
  });
});
