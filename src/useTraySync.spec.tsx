// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { useTraySync } from "./useTraySync";

vi.mock("./api", () => ({ api: { setTrayPrefs: vi.fn() } }));

const status = (keep: boolean, active: boolean) => ({ keep, active, visible: true, locale: "es", labels: { open: "Abrir", exit: "Salir", tooltip: "Vali-PDF-Batcher" } });

beforeEach(() => vi.resetAllMocks());

describe("useTraySync", () => {
  it("no habla con Rust hasta que los ajustes están cargados", () => {
    renderHook(() => useTraySync(false, true, "es"));
    expect(api.setTrayPrefs).not.toHaveBeenCalled();
  });

  it("al cargar envía el ajuste y el idioma, y la X oculta solo si Rust confirma el icono", async () => {
    vi.mocked(api.setTrayPrefs).mockResolvedValue(status(true, true));
    const { result } = renderHook(() => useTraySync(true, true, "en"));
    await waitFor(() => expect(result.current).toBe(true));
    expect(api.setTrayPrefs).toHaveBeenCalledWith(true, "en");
  });

  it("apagado (por defecto): se sincroniza igualmente y la X no se oculta", async () => {
    vi.mocked(api.setTrayPrefs).mockResolvedValue(status(false, false));
    const { result } = renderHook(() => useTraySync(true, false, "es"));
    await waitFor(() => expect(api.setTrayPrefs).toHaveBeenCalledWith(false, "es"));
    expect(result.current).toBe(false);
  });

  it("si el icono no pudo crearse, la X sigue cerrando la app", async () => {
    vi.mocked(api.setTrayPrefs).mockRejectedValue("sin bandeja");
    const { result } = renderHook(() => useTraySync(true, true, "es"));
    await waitFor(() => expect(api.setTrayPrefs).toHaveBeenCalled());
    expect(result.current).toBe(false);
  });

  it("al cambiar el idioma o el ajuste vuelve a sincronizar", async () => {
    vi.mocked(api.setTrayPrefs).mockResolvedValue(status(true, true));
    const { rerender } = renderHook(({ k, l }) => useTraySync(true, k, l), { initialProps: { k: true, l: "es" } });
    await waitFor(() => expect(api.setTrayPrefs).toHaveBeenCalledTimes(1));
    rerender({ k: true, l: "en" });
    await waitFor(() => expect(api.setTrayPrefs).toHaveBeenLastCalledWith(true, "en"));
    rerender({ k: false, l: "en" });
    await waitFor(() => expect(api.setTrayPrefs).toHaveBeenLastCalledWith(false, "en"));
  });
});
