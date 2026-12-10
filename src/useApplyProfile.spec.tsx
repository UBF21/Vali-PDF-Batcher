// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { allProfiles, rulesOf, type Profile } from "./profiles";
import { useApplyProfile } from "./useApplyProfile";
import { DEFAULT_SETTINGS, type Settings } from "./types";

vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }));

const facturas: Profile = { id: "f", name: "Facturas", rules: rulesOf({ ...DEFAULT_SETTINGS, maxPages: 20, order: "size" }), updatedAt: 1 };
const settings: Settings = { ...DEFAULT_SETTINGS, destination: "C:/out", view: "thumbs" };

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

function setup(over: { phase?: "idle" | "running" | "finished"; paths?: string[]; settings?: Settings } = {}) {
  const update = vi.fn();
  const setActive = vi.fn();
  const goToBatch = vi.fn();
  const profiles = { all: allProfiles([facturas]), setActive } as never;
  const h = renderHook(() =>
    useApplyProfile({ settings: over.settings ?? settings, update, profiles, batch: { phase: over.phase ?? "idle", paths: over.paths ?? [] }, goToBatch }),
  );
  return { h, update, setActive, goToBatch };
}

describe("useApplyProfile", () => {
  it("sin documentos cargados aplica al instante: reglas del perfil, destino y vista intactos, perfil activo y vuelta a Lotes", () => {
    const { h, update, setActive, goToBatch } = setup();
    act(() => h.result.current.request("f"));
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ maxPages: 20, order: "size", destination: "C:/out", view: "thumbs" }));
    expect(setActive).toHaveBeenCalledWith("f");
    expect(goToBatch).toHaveBeenCalled();
    expect(h.result.current.pending).toBeNull();
  });

  it("con documentos cargados pide confirmación antes de cambiar nada", () => {
    const { h, update } = setup({ paths: ["a.pdf", "b.pdf"] });
    act(() => h.result.current.request("f"));
    expect(update).not.toHaveBeenCalled();
    expect(h.result.current.pending).toMatchObject({ id: "f", name: "Facturas", docs: 2 });
  });

  it("confirmar aplica; cancelar descarta", () => {
    const { h, update, setActive } = setup({ paths: ["a.pdf"] });
    act(() => h.result.current.request("f"));
    act(() => h.result.current.cancel());
    expect(h.result.current.pending).toBeNull();
    expect(update).not.toHaveBeenCalled();
    act(() => h.result.current.request("f"));
    act(() => h.result.current.confirm());
    expect(update).toHaveBeenCalledTimes(1);
    expect(setActive).toHaveBeenCalledWith("f");
    expect(h.result.current.pending).toBeNull();
  });

  it("si las reglas ya son las del perfil no molesta: solo lo marca activo", () => {
    const { h, update, setActive } = setup({ paths: ["a.pdf"], settings: { ...settings, ...facturas.rules } });
    act(() => h.result.current.request("f"));
    expect(update).not.toHaveBeenCalled();
    expect(h.result.current.pending).toBeNull();
    expect(setActive).toHaveBeenCalledWith("f");
  });

  it("durante una unión no se aplica nada y se avisa", () => {
    const { h, update } = setup({ phase: "running", paths: ["a.pdf"] });
    act(() => h.result.current.request("f"));
    expect(update).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
    expect(h.result.current.pending).toBeNull();
  });

  it("tras una unión terminada se aplica sin confirmar (ya no hay plan que recalcular)", () => {
    const { h, update } = setup({ phase: "finished", paths: ["a.pdf"] });
    act(() => h.result.current.request("f"));
    expect(update).toHaveBeenCalled();
  });

  it("un perfil que ya no existe se ignora", () => {
    const { h, update } = setup();
    act(() => h.result.current.request("fantasma"));
    expect(update).not.toHaveBeenCalled();
  });
});
