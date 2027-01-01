// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ loadStore: vi.fn(), saveStore: vi.fn(), backupStore: vi.fn(), error: vi.fn() }));
vi.mock("./api", () => ({ api: { loadStore: m.loadStore, saveStore: m.saveStore, backupStore: m.backupStore } }));
vi.mock("sonner", () => ({ toast: { error: m.error } }));
vi.mock("./i18n", () => ({ applyLanguagePref: vi.fn().mockResolvedValue(undefined) }));

import { resetBackupsForTests } from "./storeBackup";
import { useAppSettings } from "./useAppSettings";

beforeEach(() => {
  m.loadStore.mockReset().mockResolvedValue(null);
  m.saveStore.mockReset().mockResolvedValue(undefined);
  m.backupStore.mockReset().mockResolvedValue(undefined);
  m.error.mockReset();
  resetBackupsForTests();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useAppSettings", () => {
  it("con el archivo sano guarda sin copia de seguridad", async () => {
    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.patch({ maxPages: 40 }));
    await waitFor(() => expect(m.saveStore).toHaveBeenCalled());
    expect(m.backupStore).not.toHaveBeenCalled();
    expect(m.error).not.toHaveBeenCalled();
  });

  it("si la carga falla avisa con el error real y copia el archivo antes del primer guardado", async () => {
    m.loadStore.mockRejectedValue("archivo bloqueado");
    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(String(m.error.mock.calls[0][0])).toContain("archivo bloqueado");
    expect(m.saveStore).not.toHaveBeenCalled();
    act(() => result.current.patch({ maxPages: 40 }));
    await waitFor(() => expect(m.saveStore).toHaveBeenCalled());
    expect(m.backupStore).toHaveBeenCalledWith("settings");
    expect(m.backupStore.mock.invocationCallOrder[0]).toBeLessThan(m.saveStore.mock.invocationCallOrder[0]);
  });

  it("si la copia falla no guarda y lo avisa", async () => {
    m.loadStore.mockRejectedValue("dañado");
    m.backupStore.mockRejectedValue("disco lleno");
    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.ready).toBe(true));
    m.error.mockClear();
    act(() => result.current.patch({ maxPages: 40 }));
    await waitFor(() => expect(m.error).toHaveBeenCalled());
    expect(String(m.error.mock.calls[0][0])).toContain("disco lleno");
    expect(m.saveStore).not.toHaveBeenCalled();
  });

  it("si guardar falla lo avisa en vez de callar", async () => {
    m.saveStore.mockRejectedValue("sin permiso");
    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.patch({ maxPages: 40 }));
    await waitFor(() => expect(m.error).toHaveBeenCalled());
    expect(String(m.error.mock.calls[0][0])).toContain("sin permiso");
  });
});
