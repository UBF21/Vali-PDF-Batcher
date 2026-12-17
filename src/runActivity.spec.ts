import { describe, expect, it } from "vitest";
import { activityOrder, lotKey } from "./runActivity";
import type { RunLotView } from "./runModel";

const lot = (n: number, status: RunLotView["status"], doneAt?: number, part?: number): RunLotView => ({ n, part, pages: 1, docs: 1, bytes: 0, status, doneAt });

describe("activityOrder (lista de actividad de la referencia 02)", () => {
  it("en curso arriba, terminados del más reciente al más antiguo y pendientes en orden del plan", () => {
    const rows = [lot(1, "sealed", 0), lot(2, "failed", 1), lot(3, "sealed", 2), lot(4, "active"), lot(5, "pending"), lot(6, "pending")];
    expect(activityOrder(rows).map((l) => l.n)).toEqual([4, 3, 2, 1, 5, 6]);
  });
  it("el orden de terminación manda sobre el número de lote (un re-corte termina después)", () => {
    const rows = [lot(1, "sealed", 2), lot(2, "sealed", 0), lot(3, "skipped", 1)];
    expect(activityOrder(rows).map((l) => l.n)).toEqual([1, 3, 2]);
  });
  it("un lote en pausa cuenta como en curso", () => {
    expect(activityOrder([lot(1, "sealed", 0), lot(2, "paused")]).map((l) => l.n)).toEqual([2, 1]);
  });
  it("sin desenlaces conserva el orden del plan y no modifica la lista recibida", () => {
    const rows = [lot(1, "pending"), lot(2, "pending"), lot(3, "pending")];
    const copy = [...rows];
    expect(activityOrder(rows)).toEqual(rows);
    expect(rows).toEqual(copy);
  });
  it("la clave distingue las partes de un re-corte", () => {
    expect(lotKey(lot(2, "sealed", 0, 2))).toBe("2-2");
    expect(lotKey(lot(2, "pending"))).toBe("2-1");
  });
});
