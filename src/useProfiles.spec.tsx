// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { api } from "./api";
import { DEFAULT_PROFILE_ID, defaultRules, rulesOf, type Profile } from "./profiles";
import { useProfiles } from "./useProfiles";
import { DEFAULT_SETTINGS } from "./types";

vi.mock("./api", () => ({ api: { loadStore: vi.fn(), saveStore: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }));

const mocked = vi.mocked(api);
const rules = rulesOf({ ...DEFAULT_SETTINGS, maxPages: 20, order: "size" });
const stored = (profiles: Profile[], activeId = DEFAULT_PROFILE_ID) => ({ schemaVersion: 1, activeId, profiles });
const saved = () => mocked.saveStore.mock.calls.at(-1)?.[1] as { profiles: Profile[]; activeId: string; schemaVersion: number };

async function setup(raw: unknown = null) {
  mocked.loadStore.mockResolvedValue(raw);
  const h = renderHook(() => useProfiles());
  await waitFor(() => expect(h.result.current.ready).toBe(true));
  return h;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocked.saveStore.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("useProfiles", () => {
  it("carga el almacén «profiles» y solo expone «Predeterminado» y los de fábrica si está vacío", async () => {
    const { result } = await setup(null);
    expect(mocked.loadStore).toHaveBeenCalledWith("profiles");
    expect(result.current.all.map((p) => p.id)).toEqual([DEFAULT_PROFILE_ID, "factory-pages25", "factory-email", "factory-archive"]);
    expect(result.current.user).toEqual([]);
    expect(result.current.active.id).toBe(DEFAULT_PROFILE_ID);
    expect(result.current.issue).toBeNull();
  });

  it("si el almacén no se puede leer, arranca con el predeterminado y avisa que estaba dañado", async () => {
    mocked.loadStore.mockRejectedValue("profiles.json está dañado");
    const { result } = renderHook(() => useProfiles());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.issue).toBe("corrupt");
    expect(result.current.all).toHaveLength(4);
  });

  it("crear guarda el perfil con sus reglas, lo deja activo y escribe el almacén versionado", async () => {
    const { result } = await setup();
    let err: string | null = "x";
    act(() => {
      err = result.current.create("Facturas", rules);
    });
    expect(err).toBeNull();
    await waitFor(() => expect(mocked.saveStore).toHaveBeenCalled());
    expect(mocked.saveStore.mock.calls[0][0]).toBe("profiles");
    expect(saved()).toMatchObject({ schemaVersion: 1, profiles: [{ name: "Facturas", rules }] });
    expect(result.current.active.name).toBe("Facturas");
    expect(saved().activeId).toBe(result.current.active.id);
  });

  it("un nombre inválido devuelve el motivo y no guarda nada", async () => {
    const { result } = await setup(stored([{ id: "a", name: "Facturas", rules, updatedAt: 1 }]));
    for (const bad of ["", "facturas", "x".repeat(61)]) {
      let err: string | null = null;
      act(() => {
        err = result.current.create(bad, rules);
      });
      expect(err, bad).toBeTruthy();
    }
    expect(mocked.saveStore).not.toHaveBeenCalled();
  });

  it("renombrar valida contra los demás y conserva las reglas", async () => {
    const { result } = await setup(stored([{ id: "a", name: "A", rules, updatedAt: 1 }, { id: "b", name: "B", rules, updatedAt: 1 }]));
    let err: string | null = null;
    act(() => {
      err = result.current.rename("a", "B");
    });
    expect(err).toMatch(/ya existe/i);
    act(() => {
      err = result.current.rename("a", "Nuevo");
    });
    expect(err).toBeNull();
    expect(saved().profiles.map((p) => p.name)).toEqual(["Nuevo", "B"]);
    expect(saved().profiles[0].rules).toEqual(rules);
  });

  it("duplicar crea «(copia)» con las mismas reglas", async () => {
    const { result } = await setup(stored([{ id: "a", name: "A", rules, updatedAt: 1 }]));
    act(() => result.current.duplicate("a"));
    expect(saved().profiles.map((p) => p.name)).toEqual(["A", "A (copia)"]);
    expect(saved().profiles[1].rules).toEqual(rules);
    expect(saved().profiles[1].id).not.toBe("a");
  });

  it("duplicar el predeterminado copia las reglas de fábrica", async () => {
    const { result } = await setup();
    act(() => result.current.duplicate(DEFAULT_PROFILE_ID));
    expect(saved().profiles[0]).toMatchObject({ name: "Predeterminado (copia)", rules: defaultRules() });
  });

  it("borrar quita el perfil y, si era el activo, vuelve al predeterminado", async () => {
    const { result } = await setup(stored([{ id: "a", name: "A", rules, updatedAt: 1 }], "a"));
    expect(result.current.active.id).toBe("a");
    act(() => result.current.remove("a"));
    expect(saved().profiles).toEqual([]);
    expect(result.current.active.id).toBe(DEFAULT_PROFILE_ID);
  });

  it("el predeterminado no se puede borrar ni renombrar ni sobrescribir", async () => {
    const { result } = await setup();
    act(() => {
      result.current.remove(DEFAULT_PROFILE_ID);
      result.current.rename(DEFAULT_PROFILE_ID, "Otro");
      result.current.updateRules(DEFAULT_PROFILE_ID, rules);
    });
    expect(mocked.saveStore).not.toHaveBeenCalled();
    expect(result.current.all[0].name).toBe("Predeterminado");
  });

  it("actualizar con las reglas actuales reemplaza solo las reglas", async () => {
    const { result } = await setup(stored([{ id: "a", name: "A", rules: defaultRules(), updatedAt: 1 }]));
    act(() => result.current.updateRules("a", rules));
    expect(saved().profiles[0]).toMatchObject({ id: "a", name: "A", rules });
  });

  it("marcar como activo se recuerda (último usado)", async () => {
    const { result } = await setup(stored([{ id: "a", name: "A", rules, updatedAt: 1 }]));
    act(() => result.current.setActive("a"));
    expect(saved().activeId).toBe("a");
    act(() => result.current.setActive("no-existe"));
    expect(result.current.active.id).toBe("a");
  });

  it("datos de una versión futura se leen pero no se sobrescriben", async () => {
    const { result } = await setup({ schemaVersion: 9, activeId: "a", profiles: [{ id: "a", name: "Futuro", rules, updatedAt: 1 }] });
    expect(result.current.issue).toBe("future");
    expect(result.current.all.map((p) => p.name)).toContain("Futuro");
    act(() => result.current.duplicate("a"));
    expect(mocked.saveStore).not.toHaveBeenCalled();
  });

  it("si guardar falla, avisa sin bloquear y la lista en memoria se conserva", async () => {
    mocked.saveStore.mockRejectedValue("disco lleno");
    const { result } = await setup();
    act(() => {
      result.current.create("Facturas", rules);
    });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(String(vi.mocked(toast.error).mock.calls[0][0])).toMatch(/perfiles/i);
    expect(result.current.all.map((p) => p.name)).toContain("Facturas");
  });

  it("dos cambios seguidos parten de lo último aplicado", async () => {
    const { result } = await setup();
    act(() => {
      result.current.create("Uno", rules);
      result.current.create("Dos", rules);
    });
    await waitFor(() => expect(saved().profiles.map((p) => p.name)).toEqual(["Uno", "Dos"]));
  });
});
