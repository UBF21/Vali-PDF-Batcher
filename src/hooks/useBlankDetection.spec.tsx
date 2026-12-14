// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BlankResult, DocInfo } from "../types";

const detectBlankPages = vi.fn<(paths: string[], pw: Record<string, string>, s: string) => Promise<BlankResult[]>>();
const cancelBlank = vi.fn(() => Promise.resolve());
vi.mock("../api", () => ({
  api: { detectBlankPages: (...a: [string[], Record<string, string>, string]) => detectBlankPages(...a), cancelBlank: () => cancelBlank() },
  onBlankProgress: () => Promise.resolve(() => undefined),
}));
const { useBlankDetection } = await import("./useBlankDetection");

const doc = (path: string, extra: Partial<DocInfo> = {}): DocInfo => ({ path, name: path, size: 10, pages: 4, status: "ok", modified: 3, ...extra });
const res = (path: string, over: Partial<BlankResult> = {}): BlankResult => ({ path, pages: [{ page: 2, kind: "blank", inkPpm: 0 }], scanned: 4, size: 10, modified: 3, error: null, ...over });

beforeEach(() => {
  detectBlankPages.mockReset();
  cancelBlank.mockClear();
});

describe("useBlankDetection", () => {
  it("apagado no pide nada", () => {
    renderHook(() => useBlankDetection(false, [doc("a.pdf")], "normal", { current: {} }));
    expect(detectBlankPages).not.toHaveBeenCalled();
  });

  it("encendido pide solo los documentos y manda solo las contraseñas de los que las tienen", async () => {
    detectBlankPages.mockResolvedValue([res("a.pdf")]);
    const targets = [doc("a.pdf"), doc("b.pdf")];
    const { result } = renderHook(() => useBlankDetection(true, targets, "loose", { current: { "b.pdf": "clave-e2e", "z.pdf": "otra" } }));
    await waitFor(() => expect(result.current.detected["a.pdf"]).toHaveLength(1));
    expect(detectBlankPages).toHaveBeenCalledWith(["a.pdf", "b.pdf"], { "b.pdf": "clave-e2e" }, "loose");
  });

  it("un resultado de un archivo que cambió mientras se medía se descarta", async () => {
    detectBlankPages.mockResolvedValue([res("a.pdf", { size: 99 })]);
    const { result } = renderHook(() => useBlankDetection(true, [doc("a.pdf")], "normal", { current: {} }));
    await waitFor(() => expect(result.current.searching).toBe(false));
    expect(result.current.detected).toEqual({});
  });

  it("cuenta los documentos que no se pudieron medir", async () => {
    detectBlankPages.mockResolvedValue([res("a.pdf", { pages: [], error: { code: "engine.blank.changed", params: {} } as never })]);
    const { result } = renderHook(() => useBlankDetection(true, [doc("a.pdf")], "normal", { current: {} }));
    await waitFor(() => expect(result.current.failed).toBe(1));
  });
});
