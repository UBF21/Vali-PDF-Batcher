// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Phase } from "./hooks";
import type { Finished } from "./types";
import { CLOSING_DONE_MS, CLOSING_SAVED_MS, celebrates, useRunClosing } from "./useRunClosing";

const fin = (o: Partial<Finished> = {}): Finished => ({ results: [{ n: 1, file: "L.pdf", pages: 3, bytes: 1, status: "sealed", error: null }], cancelled: false, error: null, ...o }) as Finished;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("celebrates", () => {
  it("solo una unión completa: sin cancelar, sin error y con todos los lotes sellados", () => {
    expect(celebrates(fin())).toBe(true);
    expect(celebrates(fin({ cancelled: true }))).toBe(false);
    expect(celebrates(fin({ error: "x" }))).toBe(false);
    expect(celebrates(fin({ results: [] }))).toBe(false);
    expect(celebrates(fin({ results: [{ n: 1, file: "", pages: 1, bytes: 1, status: "failed", error: "x" }] as Finished["results"] }))).toBe(false);
    expect(celebrates(null)).toBe(false);
  });
  it("con pendientes fuera el resultado es «con avisos»: no se celebra", () => {
    expect(celebrates(fin(), 2)).toBe(false);
  });
});

describe("useRunClosing", () => {
  const run = (phase: Phase, finished: Finished | null) => ({ phase, finished });
  it("al terminar una unión completa: verificaciones hechas, celebración y luego nada (el resultado)", () => {
    const { result, rerender } = renderHook((p) => useRunClosing(p.phase, p.finished), { initialProps: run("running", null) });
    expect(result.current).toBeNull();
    rerender(run("finished", fin()));
    expect(result.current).toBe("saved");
    act(() => void vi.advanceTimersByTime(CLOSING_SAVED_MS));
    expect(result.current).toBe("done");
    act(() => void vi.advanceTimersByTime(CLOSING_DONE_MS - 1));
    expect(result.current).toBe("done");
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current).toBeNull();
  });
  it("una unión cancelada o con fallos va directa al resultado", () => {
    const { result, rerender } = renderHook((p) => useRunClosing(p.phase, p.finished), { initialProps: run("running", null) });
    rerender(run("finished", fin({ cancelled: true })));
    expect(result.current).toBeNull();
  });
  it("si al montar la unión ya había terminado (se volvió a la vista), no hay cierre", () => {
    const { result } = renderHook((p) => useRunClosing(p.phase, p.finished), { initialProps: run("finished", fin()) });
    expect(result.current).toBeNull();
  });
  it("«Nuevo lote» durante el cierre lo corta al instante y no deja temporizadores", () => {
    const { result, rerender, unmount } = renderHook((p) => useRunClosing(p.phase, p.finished), { initialProps: run("running", null) });
    rerender(run("finished", fin()));
    rerender(run("idle", null));
    expect(result.current).toBeNull();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
