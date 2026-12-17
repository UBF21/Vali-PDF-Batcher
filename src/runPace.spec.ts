import { describe, expect, it } from "vitest";
import { PACE_BOOST, RUN_TIMING, paced, runPace } from "./runPace";

describe("runPace (aceleración progresiva de la referencia 02)", () => {
  it("el primer lote va a ×1 y el último a ×1,7 (+70 %)", () => {
    expect(runPace(1, 26)).toBe(1);
    expect(runPace(26, 26)).toBeCloseTo(1.7, 10);
    expect(PACE_BOOST).toBe(0.7);
  });
  it("crece linealmente con el lote, igual que `boost = 1 + 0.7 * li / 25` del prototipo", () => {
    for (let li = 0; li < 26; li++) expect(runPace(li + 1, 26)).toBeCloseTo(1 + (0.7 * li) / 25, 10);
  });
  it("con un solo lote, sin total o con números no válidos no acelera", () => {
    expect(runPace(1, 1)).toBe(1);
    expect(runPace(3, 0)).toBe(1);
    expect(runPace(Number.NaN, 5)).toBe(1);
    expect(runPace(2, Number.POSITIVE_INFINITY)).toBe(1);
  });
  it("un lote fuera de rango se acota (re-cortes que superan el total, lote 0 al empezar)", () => {
    expect(runPace(0, 5)).toBe(1);
    expect(runPace(9, 5)).toBeCloseTo(1.7, 10);
  });
  it("paced divide la duración por el ritmo y redondea", () => {
    expect(paced(RUN_TIMING.docFlight, 1)).toBe(180);
    expect(paced(RUN_TIMING.docFlight, 1.7)).toBe(106);
    expect(paced(RUN_TIMING.bookFlight, 1.7)).toBe(153);
    expect(paced(100, 0)).toBe(100);
  });
  it("las duraciones de la referencia a ×1 son las del prototipo", () => {
    expect(RUN_TIMING).toEqual({ docFlight: 180, bookFlight: 260, trailStagger: 26, docRipple: 260, barRipple: 320, shock: 520, flip: 200, waveStagger: 24, bigStep: 70 });
  });
});
