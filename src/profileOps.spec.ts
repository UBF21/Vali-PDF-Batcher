import { describe, expect, it } from "vitest";
import { activateProfile, createProfile, duplicateProfile, findProfileByName, removeProfile, renameProfile, replaceRules, resolveProfileRules } from "./profileOps";
import { DEFAULT_PROFILE_ID, allProfiles, defaultRules, rulesOf, type ProfilesData } from "./profiles";
import { DEFAULT_SETTINGS } from "./types";

const rules = rulesOf({ ...DEFAULT_SETTINGS, maxPages: 7 });
const base: ProfilesData = { profiles: [{ id: "a", name: "A", rules: defaultRules(), updatedAt: 1 }], activeId: DEFAULT_PROFILE_ID };

describe("operaciones sobre perfiles", () => {
  it("crear añade y activa; un nombre inválido devuelve los mismos datos y el motivo", () => {
    const r = createProfile(base, "  Nuevo ", rules);
    expect(r.error).toBeNull();
    expect(r.data.profiles.at(-1)).toMatchObject({ name: "Nuevo", rules });
    expect(r.data.activeId).toBe(r.data.profiles.at(-1)!.id);
    const bad = createProfile(base, "a", rules);
    expect(bad.data).toBe(base);
    expect(bad.error).toMatch(/ya existe/i);
  });

  it("renombrar rechaza el predeterminado y los duplicados", () => {
    expect(renameProfile(base, DEFAULT_PROFILE_ID, "X").error).toMatch(/no se puede/i);
    expect(renameProfile(base, "a", "Predeterminado").error).toMatch(/ya existe/i);
    expect(renameProfile(base, "a", "B").data.profiles[0].name).toBe("B");
  });

  it("duplicar activa la copia; un id desconocido no cambia nada", () => {
    const d = duplicateProfile(base, "a");
    expect(d.profiles.map((p) => p.name)).toEqual(["A", "A (copia)"]);
    expect(d.activeId).toBe(d.profiles[1].id);
    expect(duplicateProfile(base, "zzz")).toBe(base);
  });

  it("borrar y reemplazar reglas ignoran el predeterminado y ids desconocidos", () => {
    expect(removeProfile(base, DEFAULT_PROFILE_ID)).toBe(base);
    expect(removeProfile(base, "zzz")).toBe(base);
    expect(replaceRules(base, DEFAULT_PROFILE_ID, rules)).toBe(base);
    expect(replaceRules(base, "a", rules).profiles[0].rules).toEqual(rules);
  });

  it("activar solo cambia si el perfil existe y es otro", () => {
    expect(activateProfile(base, "a").activeId).toBe("a");
    expect(activateProfile(base, "zzz")).toBe(base);
    expect(activateProfile(base, DEFAULT_PROFILE_ID)).toBe(base);
  });
});

describe("findProfileByName (--profile)", () => {
  const all = allProfiles([{ id: "f", name: "Facturación", rules: defaultRules(), updatedAt: 1 }]);
  it("encuentra sin distinguir mayúsculas, acentos ni espacios de los extremos; también el predeterminado", () => {
    expect(findProfileByName(all, "  FACTURACION ")?.id).toBe("f");
    expect(findProfileByName(all, "predeterminado")?.id).toBe(DEFAULT_PROFILE_ID);
  });
  it("un nombre que no existe o vacío no encuentra nada", () => {
    expect(findProfileByName(all, "Otro")).toBeUndefined();
    expect(findProfileByName(all, "  ")).toBeUndefined();
  });
});

describe("resolveProfileRules (carpeta vigilada)", () => {
  it("devuelve las reglas del perfil elegido, también del predeterminado, y null si se borró", () => {
    const rules = { ...defaultRules(), maxPages: 9 };
    const all = allProfiles([{ id: "f", name: "Facturación", rules, updatedAt: 1 }]);
    expect(resolveProfileRules(all, "f")).toBe(rules);
    expect(resolveProfileRules(all, DEFAULT_PROFILE_ID)).toEqual(defaultRules());
    expect(resolveProfileRules(all, "borrado")).toBeNull();
  });
});
