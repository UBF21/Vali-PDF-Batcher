// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { useVersionedStore } from "./useVersionedStore";

vi.mock("./api", () => ({ api: { loadStore: vi.fn(), saveStore: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const mocked = vi.mocked(api);
const cfg = {
  name: "history" as const,
  label: "el historial",
  parse: (raw: unknown) => ({ data: typeof raw === "number" ? raw : 0, issue: raw === 99 ? ("future" as const) : null }),
  serialize: (n: number) => ({ n }),
  empty: 0,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocked.saveStore.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("useVersionedStore", () => {
  it("carga, aplica cambios sobre lo último y los guarda serializados", async () => {
    mocked.loadStore.mockResolvedValue(5);
    const { result } = renderHook(() => useVersionedStore(cfg));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.data).toBe(5);
    act(() => {
      result.current.change((n) => n + 1);
      result.current.change((n) => n + 1);
    });
    expect(result.current.data).toBe(7);
    expect(mocked.saveStore).toHaveBeenLastCalledWith("history", { n: 7 });
  });

  it("con un almacén ilegible sigue funcionando y lo marca como dañado", async () => {
    mocked.loadStore.mockRejectedValue("dañado");
    const { result } = renderHook(() => useVersionedStore(cfg));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.issue).toBe("corrupt");
    expect(result.current.data).toBe(0);
  });

  it("con datos de versión futura cambia la memoria pero no escribe", async () => {
    mocked.loadStore.mockResolvedValue(99);
    const { result } = renderHook(() => useVersionedStore(cfg));
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.change((n) => n + 1));
    expect(result.current.data).toBe(100);
    expect(mocked.saveStore).not.toHaveBeenCalled();
  });
});
