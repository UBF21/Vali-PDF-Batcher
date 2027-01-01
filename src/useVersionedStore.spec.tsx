// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { api } from "./api";
import { resetBackupsForTests } from "./storeBackup";
import { useVersionedStore } from "./useVersionedStore";

vi.mock("./api", () => ({ api: { loadStore: vi.fn(), saveStore: vi.fn(), backupStore: vi.fn() } }));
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
  mocked.backupStore.mockResolvedValue(undefined);
  resetBackupsForTests();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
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
    // Los guardados del mismo almacén van en orden: el segundo espera al primero y el disco acaba con lo último.
    await waitFor(() => expect(mocked.saveStore).toHaveBeenLastCalledWith("history", { n: 7 }));
    expect(mocked.saveStore).toHaveBeenCalledTimes(2);
  });

  it("con un almacén ilegible sigue funcionando y lo marca como dañado", async () => {
    mocked.loadStore.mockRejectedValue("dañado");
    const { result } = renderHook(() => useVersionedStore(cfg));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.issue).toBe("corrupt");
    expect(result.current.data).toBe(0);
  });

  it("un fallo de lectura se registra con el error real, copia el archivo y solo después guarda", async () => {
    mocked.loadStore.mockRejectedValue("bloqueado por el antivirus");
    const { result } = renderHook(() => useVersionedStore(cfg));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(String(vi.mocked(toast.error).mock.calls[0][0])).toContain("bloqueado por el antivirus");
    act(() => result.current.change((n) => n + 1));
    act(() => result.current.change((n) => n + 1));
    await waitFor(() => expect(mocked.saveStore).toHaveBeenCalledTimes(2));
    expect(mocked.backupStore).toHaveBeenCalledTimes(1);
    expect(mocked.backupStore).toHaveBeenCalledWith("history");
    expect(mocked.backupStore.mock.invocationCallOrder[0]).toBeLessThan(mocked.saveStore.mock.invocationCallOrder[0]);
  });

  it("un almacén reparado también se copia antes de reescribirlo", async () => {
    mocked.loadStore.mockResolvedValue(7);
    const repaired = { ...cfg, parse: (raw: unknown) => ({ data: Number(raw), issue: "repaired" as const }) };
    const { result } = renderHook(() => useVersionedStore(repaired));
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.change((n) => n + 1));
    await waitFor(() => expect(mocked.saveStore).toHaveBeenCalledWith("history", { n: 8 }));
    expect(mocked.backupStore).toHaveBeenCalledWith("history");
  });

  it("si la copia falla no se guarda y se avisa", async () => {
    mocked.loadStore.mockRejectedValue("dañado");
    mocked.backupStore.mockRejectedValue("disco lleno");
    const { result } = renderHook(() => useVersionedStore(cfg));
    await waitFor(() => expect(result.current.ready).toBe(true));
    vi.mocked(toast.error).mockClear();
    act(() => result.current.change((n) => n + 1));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(String(vi.mocked(toast.error).mock.calls[0][0])).toContain("disco lleno");
    expect(mocked.saveStore).not.toHaveBeenCalled();
  });

  it("con un archivo sano no hay copia de seguridad", async () => {
    mocked.loadStore.mockResolvedValue(5);
    const { result } = renderHook(() => useVersionedStore(cfg));
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.change((n) => n + 1));
    expect(mocked.saveStore).toHaveBeenCalledTimes(1);
    expect(mocked.backupStore).not.toHaveBeenCalled();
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
