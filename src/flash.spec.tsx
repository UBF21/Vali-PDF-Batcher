// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changedLots, FLASH_MS, lotSignatures, useLotFlash } from "./flash";
import type { DocInfo, Plan } from "./types";

const doc = (name: string): DocInfo => ({ path: `C:/in/${name}`, name, size: 1, pages: 1, status: "ok", modified: 0 });
const plan = (...lots: number[][]): Plan => ({
  lots: lots.map((docs, i) => ({ n: i + 1, docs, pages: docs.length, estBytes: 1, exceeds: false })),
  pending: [],
  stats: { lots: lots.length, pages: 0, fill: 1, estBytes: 0, low: 0, exceeds: 0 },
});
const docs = ["a", "b", "c", "d"].map(doc);

describe("changedLots", () => {
  it("sin plan anterior no hay destello (primer plan tras cargar)", () => {
    expect(changedLots(null, lotSignatures(docs, plan([0, 1], [2, 3])))).toEqual([]);
    expect(changedLots(new Map(), lotSignatures(docs, plan([0, 1])))).toEqual([]);
  });
  it("un plan idéntico no destella", () => {
    const p = lotSignatures(docs, plan([0, 1], [2, 3]));
    expect(changedLots(p, new Map(p))).toEqual([]);
  });
  it("solo destellan los lotes con otros documentos u otro orden, y los nuevos", () => {
    const prev = lotSignatures(docs, plan([0, 1], [2, 3]));
    expect(changedLots(prev, lotSignatures(docs, plan([0, 1], [3, 2])))).toEqual([2]);
    expect(changedLots(prev, lotSignatures(docs, plan([0], [1, 2], [3])))).toEqual([1, 2, 3]);
  });
});

describe("useLotFlash", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("el lote que cambia destella 1 s y se apaga solo", () => {
    const { result, rerender } = renderHook(({ p }) => useLotFlash(docs, p), { initialProps: { p: plan([0, 1], [2, 3]) as Plan | null } });
    expect(result.current.size).toBe(0);
    rerender({ p: plan([0, 1], [2]) });
    expect([...result.current]).toEqual([2]);
    act(() => void vi.advanceTimersByTime(FLASH_MS - 1));
    expect([...result.current]).toEqual([2]);
    act(() => void vi.advanceTimersByTime(2));
    expect(result.current.size).toBe(0);
  });

  it("un recálculo sin cambios no crea destellos", () => {
    const { result, rerender } = renderHook(({ p }) => useLotFlash(docs, p), { initialProps: { p: plan([0, 1], [2, 3]) as Plan | null } });
    rerender({ p: plan([0, 1], [2, 3]) });
    expect(result.current.size).toBe(0);
  });

  it("al quedarse sin plan se limpia y el siguiente plan vuelve a ser «el primero»", () => {
    const { result, rerender } = renderHook(({ p }) => useLotFlash(docs, p), { initialProps: { p: plan([0, 1]) as Plan | null } });
    rerender({ p: plan([0]) });
    expect(result.current.size).toBe(1);
    rerender({ p: null });
    expect(result.current.size).toBe(0);
    rerender({ p: plan([0, 1, 2]) });
    expect(result.current.size).toBe(0);
  });
});
