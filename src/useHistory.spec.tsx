// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { api } from "./api";
import { buildEntry, type HistoryEntry } from "./history";
import { useHistory } from "./useHistory";
import { DEFAULT_SETTINGS } from "./types";

vi.mock("./api", () => ({ api: { loadStore: vi.fn(), saveStore: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }));

const mocked = vi.mocked(api);
const entry = (id: string, startedAt = 1): HistoryEntry => ({
  ...buildEntry({ results: [], cancelled: true, error: null }, { id, startedAt, durationMs: 1, settings: DEFAULT_SETTINGS, profile: { id: null, name: null, modified: false }, leftOut: [] }),
});
const saved = () => mocked.saveStore.mock.calls.at(-1)?.[1] as { schemaVersion: number; limit: number; entries: HistoryEntry[] };

async function setup(raw: unknown = null) {
  mocked.loadStore.mockResolvedValue(raw);
  const h = renderHook(() => useHistory());
  await waitFor(() => expect(h.result.current.ready).toBe(true));
  return h;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocked.saveStore.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("useHistory", () => {
  it("carga el almacén «history»; vacío = sin entradas y límite 200", async () => {
    const { result } = await setup(null);
    expect(mocked.loadStore).toHaveBeenCalledWith("history");
    expect(result.current.entries).toEqual([]);
    expect(result.current.limit).toBe(200);
  });

  it("registrar escribe el almacén versionado con la entrada primero", async () => {
    const { result } = await setup({ schemaVersion: 1, limit: 200, entries: [entry("a")] });
    act(() => result.current.add(entry("b", 2)));
    expect(mocked.saveStore.mock.calls[0][0]).toBe("history");
    await waitFor(() => expect(saved().schemaVersion).toBe(1));
    await waitFor(() => expect(saved().entries.map((e) => e.id)).toEqual(["b", "a"]));
  });

  it("recorta las más antiguas al pasar el límite", async () => {
    const { result } = await setup({ schemaVersion: 1, limit: 3, entries: [entry("c"), entry("b"), entry("a")] });
    act(() => result.current.add(entry("d")));
    expect(result.current.entries.map((e) => e.id)).toEqual(["d", "c", "b"]);
  });

  it("borrar una entrada y vaciar todo", async () => {
    const { result } = await setup({ schemaVersion: 1, limit: 200, entries: [entry("b"), entry("a")] });
    act(() => result.current.remove("a"));
    await waitFor(() => expect(saved().entries.map((e) => e.id)).toEqual(["b"]));
    act(() => result.current.clear());
    await waitFor(() => expect(saved().entries).toEqual([]));
    await waitFor(() => expect(saved().limit).toBe(200));
  });

  it("bajar el límite recorta de inmediato; un límite inválido se ignora", async () => {
    const { result } = await setup({ schemaVersion: 1, limit: 200, entries: [entry("c"), entry("b"), entry("a")] });
    act(() => result.current.setLimit(2));
    await waitFor(() => expect(saved()).toMatchObject({ limit: 2 }));
    await waitFor(() => expect(saved().entries.map((e) => e.id)).toEqual(["c", "b"]));
    mocked.saveStore.mockClear();
    act(() => result.current.setLimit(0));
    expect(mocked.saveStore).not.toHaveBeenCalled();
  });

  it("si guardar falla, avisa sin lanzar y la entrada sigue en memoria", async () => {
    mocked.saveStore.mockRejectedValue("disco lleno");
    const { result } = await setup();
    act(() => result.current.add(entry("a")));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(String(vi.mocked(toast.error).mock.calls[0][0])).toMatch(/historial/i);
    expect(result.current.entries).toHaveLength(1);
  });

  it("un almacén dañado no rompe: arranca vacío y avisa", async () => {
    mocked.loadStore.mockRejectedValue("history.json está dañado");
    const { result } = renderHook(() => useHistory());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.issue).toBe("corrupt");
    expect(result.current.entries).toEqual([]);
  });

  it("de una versión futura se lee pero no se sobrescribe", async () => {
    const { result } = await setup({ schemaVersion: 5, limit: 200, entries: [entry("a")] });
    expect(result.current.issue).toBe("future");
    act(() => result.current.add(entry("b")));
    expect(mocked.saveStore).not.toHaveBeenCalled();
  });

  it("actualizar la entrada de una corrida reintentada la reemplaza en su sitio; si ya no está, la agrega", async () => {
    const { result } = await setup({ schemaVersion: 1, limit: 200, entries: [entry("c"), entry("b"), entry("a")] });
    act(() => result.current.upsert({ ...entry("b"), retries: 1 }));
    await waitFor(() => expect(saved().entries.map((e) => [e.id, e.retries])).toEqual([["c", undefined], ["b", 1], ["a", undefined]]));
    act(() => result.current.upsert({ ...entry("z"), retries: 2 }));
    await waitFor(() => expect(saved().entries.map((e) => e.id)).toEqual(["z", "c", "b", "a"]));
  });
});
