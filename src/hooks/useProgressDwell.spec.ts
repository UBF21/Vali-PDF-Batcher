// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Progress } from "../types";
import { announcesSeal, SEAL_DWELL_MS, useProgressDwell } from "./useProgressDwell";

const ev = (phase: string, lot: number, sealed = false): Progress =>
  ({ phase, lot, lotsTotal: 30, lotsSealed: sealed ? lot : lot - 1, pdfsDone: lot, pagesDone: lot, pct: lot / 30, outcomes: sealed ? [{ n: lot, status: "sealed" }] : [] }) as unknown as Progress;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("announcesSeal", () => {
  it("solo el evento de sellado con desenlace sellado de ese lote cuenta", () => {
    expect(announcesSeal(ev("seal", 2, true))).toBe(true);
    expect(announcesSeal(ev("seal", 2, false))).toBe(false);
    expect(announcesSeal(ev("merge", 2, true))).toBe(false);
    const failed = { ...ev("seal", 2), outcomes: [{ n: 2, status: "failed" }] } as unknown as Progress;
    expect(announcesSeal(failed)).toBe(false);
  });
});

describe("useProgressDwell", () => {
  it("sin sellado cada evento pasa al instante", () => {
    const { result } = renderHook(() => useProgressDwell());
    act(() => result.current[1](ev("merge", 1)));
    act(() => result.current[1](ev("merge", 2)));
    expect(result.current[0]?.lot).toBe(2);
  });

  it("tras un sellado mantiene ese evento aunque el lote siguiente llegue al instante, y luego muestra el último", () => {
    const { result } = renderHook(() => useProgressDwell());
    act(() => result.current[1](ev("seal", 1, true)));
    act(() => result.current[1](ev("merge", 2)));
    expect(result.current[0]?.phase).toBe("seal");
    act(() => void vi.advanceTimersByTime(SEAL_DWELL_MS - 1));
    expect(result.current[0]?.phase).toBe("seal");
    act(() => void vi.advanceTimersByTime(2));
    expect(result.current[0]?.phase).toBe("merge");
    expect(result.current[0]?.lot).toBe(2);
  });

  it("lo que llega durante la pausa no se encola: al terminar solo se muestra lo último", () => {
    const { result } = renderHook(() => useProgressDwell());
    act(() => result.current[1](ev("seal", 1, true)));
    act(() => result.current[1](ev("merge", 2)));
    act(() => result.current[1](ev("merge", 3)));
    act(() => void vi.advanceTimersByTime(SEAL_DWELL_MS + 1));
    expect(result.current[0]?.lot).toBe(3);
  });

  it("el retraso no se acumula: otro sellado tras la pausa se vuelve a mantener, pero solo una pausa por vez", () => {
    const { result } = renderHook(() => useProgressDwell());
    act(() => result.current[1](ev("seal", 1, true)));
    act(() => result.current[1](ev("seal", 2, true)));
    act(() => void vi.advanceTimersByTime(SEAL_DWELL_MS + 1));
    expect(result.current[0]?.lot).toBe(2);
    act(() => result.current[1](ev("merge", 3)));
    expect(result.current[0]?.lot).toBe(2);
    act(() => void vi.advanceTimersByTime(SEAL_DWELL_MS + 1));
    expect(result.current[0]?.lot).toBe(3);
  });

  it("pasada la pausa, el evento siguiente vuelve a pasar al instante", () => {
    const { result } = renderHook(() => useProgressDwell());
    act(() => result.current[1](ev("seal", 1, true)));
    act(() => void vi.advanceTimersByTime(SEAL_DWELL_MS + 1));
    act(() => result.current[1](ev("merge", 2)));
    expect(result.current[0]?.lot).toBe(2);
  });

  it("reiniciar con null se aplica al instante y cancela lo que esperaba", () => {
    const { result } = renderHook(() => useProgressDwell());
    act(() => result.current[1](ev("seal", 1, true)));
    act(() => result.current[1](ev("merge", 2)));
    act(() => result.current[1](null));
    expect(result.current[0]).toBeNull();
    act(() => void vi.advanceTimersByTime(SEAL_DWELL_MS * 2));
    expect(result.current[0]).toBeNull();
  });

  it("al desmontar no queda ningún temporizador pendiente", () => {
    const { result, unmount } = renderHook(() => useProgressDwell());
    act(() => result.current[1](ev("seal", 1, true)));
    act(() => result.current[1](ev("merge", 2)));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
