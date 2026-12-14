// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BlankResult, DocInfo, Settings } from "../types";
import { DEFAULT_SETTINGS } from "../types";

const detectBlankPages = vi.fn<(paths: string[], pw: Record<string, string>, s: string) => Promise<BlankResult[]>>();
const cancelBlank = vi.fn(() => Promise.resolve());
vi.mock("../api", () => ({
  api: { detectBlankPages: (...a: [string[], Record<string, string>, string]) => detectBlankPages(...a), cancelBlank: () => cancelBlank() },
  onBlankProgress: () => Promise.resolve(() => undefined),
}));
const { useBlankPages } = await import("./useBlankPages");

const doc: DocInfo = { path: "a.pdf", name: "a.pdf", size: 10, pages: 9, status: "ok", modified: 3 };
const analysis = { paths: ["a.pdf"], docs: [doc] };
const result = (): BlankResult => ({ path: "a.pdf", pages: [{ page: 2, kind: "blank", inkPpm: 0 }, { page: 7, kind: "almostAnnots", inkPpm: 0 }], scanned: 9, size: 10, modified: 3, error: null });
const settings = (extra: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...extra });

beforeEach(() => {
  detectBlankPages.mockReset();
  cancelBlank.mockClear();
  detectBlankPages.mockImplementation(() => Promise.resolve([result()]));
});
afterEach(() => vi.clearAllMocks());

describe("useBlankPages", () => {
  it("apagado no llama al motor ni omite nada", () => {
    const { result: r } = renderHook(() => useBlankPages(analysis, settings(), {}));
    expect(detectBlankPages).not.toHaveBeenCalled();
    expect(r.current.detectedCount).toBe(0);
    const docs = [doc];
    expect(r.current.applyTo(docs)).toBe(docs);
  });

  it("con «marcar» detecta pero no omite", async () => {
    const { result: r } = renderHook(() => useBlankPages(analysis, settings({ blankAction: "mark" }), {}));
    await waitFor(() => expect(r.current.detectedCount).toBe(2));
    expect(r.current.omitted).toEqual({});
    expect(r.current.marked).toEqual({ "a.pdf": [2, 7] });
  });

  it("con «omitir» nada se omite hasta confirmar en la hoja", async () => {
    const { result: r } = renderHook(() => useBlankPages(analysis, settings({ blankAction: "omit" }), {}));
    await waitFor(() => expect(r.current.detectedCount).toBe(2));
    expect(r.current.omitted).toEqual({});
    act(() => r.current.confirm({ "a.pdf": [2] }));
    expect(r.current.omitted).toEqual({ "a.pdf": [2] });
    expect(r.current.applyTo([doc])[0]!.omitPages).toEqual([2]);
    expect(r.current.marked).toEqual({ "a.pdf": [7] });
  });

  it("«omitir sin revisar» omite las en blanco al instante", async () => {
    const { result: r } = renderHook(() => useBlankPages(analysis, settings({ blankAction: "omit", blankAutoOmit: true }), {}));
    await waitFor(() => expect(r.current.omitted).toEqual({ "a.pdf": [2] }));
  });

  it("no vuelve a leer lo ya medido y cambiar la sensibilidad sí relee", async () => {
    const { rerender } = renderHook(({ s }) => useBlankPages(analysis, s, {}), { initialProps: { s: settings({ blankAction: "mark" }) } });
    await waitFor(() => expect(detectBlankPages).toHaveBeenCalledTimes(1));
    rerender({ s: settings({ blankAction: "mark", blankAutoOmit: true }) });
    await new Promise((r) => setTimeout(r, 20));
    expect(detectBlankPages).toHaveBeenCalledTimes(1);
    rerender({ s: settings({ blankAction: "mark", blankSensitivity: "strict" }) });
    await waitFor(() => expect(detectBlankPages).toHaveBeenCalledTimes(2));
    expect(detectBlankPages.mock.calls[1]![2]).toBe("strict");
  });

  it("apagarlo con una búsqueda en marcha la cancela", async () => {
    detectBlankPages.mockImplementation(() => new Promise(() => undefined));
    const { rerender } = renderHook(({ s }) => useBlankPages(analysis, s, {}), { initialProps: { s: settings({ blankAction: "mark" }) } });
    await waitFor(() => expect(detectBlankPages).toHaveBeenCalled());
    rerender({ s: settings() });
    await waitFor(() => expect(cancelBlank).toHaveBeenCalled());
  });

  it("un fallo del motor se informa aparte", async () => {
    detectBlankPages.mockImplementation(() => Promise.reject(new Error("boom")));
    const { result: r } = renderHook(() => useBlankPages(analysis, settings({ blankAction: "mark" }), {}));
    await waitFor(() => expect(r.current.error).toBeTruthy());
  });
});
