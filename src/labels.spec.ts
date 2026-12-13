import { describe, expect, it } from "vitest";
import { leftOutReason, lotsLabel, pendingLabel, selectedLabel, startLabel } from "./labels";

describe("labels", () => {
  it("pendientes: singular y plural", () => {
    expect(pendingLabel(1)).toBe("1 pendiente");
    expect(pendingLabel(2)).toBe("2 pendientes");
  });
  it("singular y plural", () => {
    expect(lotsLabel(1)).toBe("1 lote");
    expect(lotsLabel(3)).toBe("3 lotes");
    expect(startLabel(1)).toBe("Unir 1 lote");
    expect(startLabel(4)).toBe("Unir 4 lotes");
  });
  it("motivos de los pendientes que quedaron fuera", () => {
    expect(leftOutReason("needsPassword")).toBe("Protegido");
    expect(leftOutReason("wrongPassword")).toBe("Protegido");
    expect(leftOutReason("corrupt")).toBe("Dañado");
    expect(leftOutReason("unreadable")).toBe("No se pudo abrir");
    expect(leftOutReason("zeroPages")).toBe("Sin páginas");
  });
  it("seleccionados: singular y plural", () => {
    expect(selectedLabel(1)).toBe("1 seleccionado");
    expect(selectedLabel(3)).toBe("3 seleccionados");
  });
  it("neutra con 0 lotes", () => {
    expect(startLabel(0)).toBe("Unir");
  });
  it("el motivo de un pendiente en uso por otro programa", () => {
    expect(leftOutReason("inUse")).toBe("En uso");
  });
});
