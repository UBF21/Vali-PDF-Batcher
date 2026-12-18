import { describe, expect, it } from "vitest";
import { replayTo } from "./events";
import { buildLabPlan, defaultData } from "./scenarios";
import {
  LOT_TOP,
  QUEUE_STEP,
  STAGE_PAD,
  TRACK_H,
  TRACK_TOP,
  cardHeight,
  contentWidth,
  formatLabNumber,
  layoutCards,
  lotX,
  stackHeights,
} from "./labLayout";

describe("cardHeight", () => {
  it("es proporcional al tope: valor / tope × 216 − 3, entre 34 y 216", () => {
    expect(cardHeight(10, 25)).toBe(83);
    expect(cardHeight(1, 100)).toBe(34);
    expect(cardHeight(60, 25)).toBe(TRACK_H);
  });
});

describe("stackHeights", () => {
  it("deja las alturas naturales si caben en el carril", () => {
    expect(stackHeights([10, 8, 5], 25)).toEqual([83, 66, 40]);
  });
  it("las reduce por igual cuando muchas tarjetas pequeñas no caben, sin pasar del carril", () => {
    const hs = stackHeights(Array.from({ length: 8 }, () => 1), 50);
    expect(hs.reduce((a, h) => a + h + 3, 0)).toBeLessThanOrEqual(TRACK_H);
    expect(Math.min(...hs)).toBeGreaterThanOrEqual(22);
  });
});

describe("layoutCards", () => {
  const plan = buildLabPlan("paginas", defaultData("paginas"));

  it("al principio todo está en la cola, a un paso de 108 px", () => {
    const rects = layoutCards(plan.docs, replayTo(plan.plan.events, 0, "pages"), plan.cap);
    expect(rects.map((r) => r.x)).toEqual(plan.docs.map((_, i) => STAGE_PAD + i * QUEUE_STEP));
    expect(rects.every((r) => !r.inLot && r.w === 104 && r.h === 58)).toBe(true);
  });

  it("un documento colocado pasa al lote y los de la cola se recorren", () => {
    const rects = layoutCards(plan.docs, replayTo(plan.plan.events, 1, "pages"), plan.cap);
    expect(rects[0]).toMatchObject({ x: lotX(1) + 8, y: LOT_TOP + TRACK_TOP, w: 144, inLot: true });
    expect(rects[1]!.x).toBe(STAGE_PAD);
  });

  it("apila el segundo documento debajo del primero con 3 px de separación", () => {
    const rects = layoutCards(plan.docs, replayTo(plan.plan.events, 2, "pages"), plan.cap);
    expect(rects[1]!.y).toBe(rects[0]!.y + rects[0]!.h + 3);
  });
});

describe("contentWidth", () => {
  it("crece con los lotes (160 + 10 cada uno) y con la cola, sin bajar del ancho de la cola", () => {
    expect(contentWidth(5, 6)).toBe(20 + 5 * 170 - 10 + 20);
    expect(contentWidth(1, 8)).toBe(40 + 7 * 108 + 104);
    expect(contentWidth(9, 3)).toBeGreaterThan(contentWidth(6, 3));
  });
});

describe("formatLabNumber", () => {
  it("páginas enteras y MB con un decimal, con la coma de cada idioma", () => {
    expect(formatLabNumber("es", 10, "pages")).toBe("10");
    expect(formatLabNumber("es", 6.2, "mb")).toBe("6,2");
    expect(formatLabNumber("en", 6, "mb")).toBe("6.0");
  });
});
