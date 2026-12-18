import { afterEach, describe, expect, it } from "vitest";
import { FACTORY_DEFS, isFactoryId } from "./factoryProfiles";
import { changeLanguage } from "./i18n";
import { createProfile, duplicateProfile, findProfileByName, removeProfile, renameProfile, replaceRules } from "./profileOps";
import { DEFAULT_PROFILE_ID, MAX_NAME, allProfiles, defaultRules, factoryProfiles, isBuiltInId, parseProfiles, sameRules, sanitizeRules, serializeProfiles, validateName, type ProfilesData } from "./profiles";
import { hasLimit } from "./settings";

afterEach(() => changeLanguage("es"));

const empty: ProfilesData = { profiles: [], activeId: DEFAULT_PROFILE_ID };
const userProfile = (name: string, id = "u1") => ({ id, name, rules: defaultRules(), updatedAt: 1 });

describe("perfiles de fábrica", () => {
  it("hay al menos 3 además de «Predeterminado», con ids únicos y reservados", () => {
    expect(FACTORY_DEFS.length).toBeGreaterThanOrEqual(3);
    expect(new Set(FACTORY_DEFS.map((f) => f.id)).size).toBe(FACTORY_DEFS.length);
    expect(allProfiles([]).length).toBeGreaterThanOrEqual(4);
    expect(allProfiles([])[0].id).toBe(DEFAULT_PROFILE_ID);
    expect(FACTORY_DEFS.every((f) => isFactoryId(f.id) && isBuiltInId(f.id))).toBe(true);
    expect(isFactoryId("otro")).toBe(false);
  });

  it("sus reglas son válidas, tienen algún límite y cada una difiere de «Predeterminado» y de las demás", () => {
    const list = factoryProfiles();
    for (const p of list) {
      expect(sameRules(p.rules, sanitizeRules(p.rules)), p.name).toBe(true);
      expect(hasLimit(p.rules), p.name).toBe(true);
      expect(sameRules(p.rules, defaultRules()), p.name).toBe(false);
    }
    for (const [i, a] of list.entries()) for (const b of list.slice(i + 1)) expect(sameRules(a.rules, b.rules)).toBe(false);
  });

  it("valores concretos: 25 páginas; 20 MB sin tope de páginas; verificación completa", () => {
    const [pages, email, archive] = factoryProfiles();
    expect(pages.rules.maxPages).toBe(25);
    expect(email.rules).toMatchObject({ maxPages: null, maxBytes: 20 * 1048576, slackPercent: 0, fillOptimize: true });
    expect(archive.rules).toMatchObject({ verifyLevel: "full", indexSheet: true, checkDuplicates: true });
    // No activan acciones que piden confirmación aparte ni tocan lo que es del usuario (cifrado, originales, páginas en blanco, tamaño).
    for (const p of [pages, email, archive]) expect(p.rules).toMatchObject({ splitOversized: false, encryptOutput: false, originals: "keep", blankAction: "none", normalizeSize: false });
  });

  it("los nombres se traducen y caben en el largo máximo; los ids no cambian de idioma", () => {
    const ids = factoryProfiles().map((p) => p.id);
    const es = factoryProfiles().map((p) => p.name);
    changeLanguage("en");
    const en = factoryProfiles().map((p) => p.name);
    expect(factoryProfiles().map((p) => p.id)).toEqual(ids);
    expect(en).toEqual(["25-page batches", "For email (20 MB)", "Verified archive"]);
    for (const n of [...es, ...en]) expect(n.length).toBeLessThanOrEqual(MAX_NAME);
    expect(en).not.toEqual(es);
  });

  it("nunca se guardan en disco", () => {
    const out = JSON.stringify(serializeProfiles({ profiles: [userProfile("Mío")], activeId: "factory-email" }));
    expect(out).not.toContain("factory-pages25");
    expect(out).toContain("Mío");
  });
});

describe("nombres e ids reservados", () => {
  it("no se puede crear ni renombrar con el nombre de uno de fábrica, en ningún idioma", () => {
    for (const name of ["Para correo (20 MB)", "para CORREO (20 mb)", "For email (20 MB)", "25-page batches", "Archivo verificado"]) {
      expect(validateName(name, []), name).not.toBeNull();
      expect(createProfile(empty, name, defaultRules()).error, name).not.toBeNull();
    }
    changeLanguage("en");
    expect(validateName("Lotes de 25 páginas", [])).not.toBeNull();
  });

  it("un perfil guardado con un id de fábrica se descarta, pero uno con su nombre se conserva (nada se pierde al actualizar)", () => {
    const raw = { schemaVersion: 1, activeId: "u1", profiles: [{ ...userProfile("Falso", "factory-email") }, userProfile("Para correo (20 MB)"), userProfile("Predeterminado", "u2")] };
    const r = parseProfiles(raw);
    expect(r.data.profiles.map((p) => p.id)).toEqual(["u1"]);
    expect(r.data.profiles[0].name).toBe("Para correo (20 MB)");
    expect(r.issue).toBe("repaired");
  });

  it("al buscar por nombre gana el perfil propio sobre el de fábrica homónimo", () => {
    const all = allProfiles([userProfile("Para correo (20 MB)")]);
    expect(findProfileByName(all, "para correo (20 mb)")?.id).toBe("u1");
    expect(findProfileByName(allProfiles([]), "Para correo (20 MB)")?.id).toBe("factory-email");
  });
});

describe("activo y migración", () => {
  it("un perfil de fábrica puede ser el activo guardado; uno desconocido vuelve al predeterminado", () => {
    expect(parseProfiles({ schemaVersion: 1, activeId: "factory-email", profiles: [] }).data.activeId).toBe("factory-email");
    expect(parseProfiles({ schemaVersion: 1, activeId: "factory-fantasma", profiles: [] }).data.activeId).toBe(DEFAULT_PROFILE_ID);
  });

  it("un almacén de una instalación existente conserva sus perfiles y añade los de fábrica delante de ellos", () => {
    const stored = { schemaVersion: 1, activeId: "u1", profiles: [userProfile("Facturas")] };
    const { data } = parseProfiles(stored);
    expect(data.profiles).toHaveLength(1);
    expect(allProfiles(data.profiles).map((p) => p.name)).toEqual(["Predeterminado", "Lotes de 25 páginas", "Para correo (20 MB)", "Archivo verificado", "Facturas"]);
    expect(serializeProfiles(data)).toEqual({ schemaVersion: 1, activeId: "u1", profiles: [{ ...userProfile("Facturas"), rules: sanitizeRules(defaultRules()) }] });
  });
});

describe("solo lectura, duplicables", () => {
  const withEmail: ProfilesData = { profiles: [userProfile("Mío")], activeId: "factory-email" };
  it("no se renombran, borran ni sobrescriben", () => {
    expect(renameProfile(withEmail, "factory-email", "X").error).toContain("Para correo (20 MB)");
    expect(removeProfile(withEmail, "factory-email")).toBe(withEmail);
    expect(replaceRules(withEmail, "factory-email", defaultRules())).toBe(withEmail);
  });

  it("duplicar crea un perfil propio, editable, con las mismas reglas y lo deja activo", () => {
    const d = duplicateProfile(empty, "factory-archive");
    const copy = d.profiles[0];
    expect(copy.name).toBe("Archivo verificado (copia)");
    expect(isBuiltInId(copy.id)).toBe(false);
    expect(sameRules(copy.rules, factoryProfiles()[2].rules)).toBe(true);
    expect(d.activeId).toBe(copy.id);
    expect(renameProfile(d, copy.id, "Mi archivo").error).toBeNull();
  });
});
