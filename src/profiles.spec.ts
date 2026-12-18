import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  MAX_NAME,
  PROFILES_SCHEMA,
  allProfiles,
  applyRules,
  defaultRules,
  parseProfiles,
  rulesOf,
  sameRules,
  sanitizeRules,
  serializeProfiles,
  uniqueCopyName,
  validateName,
  type Profile,
} from "./profiles";
import { DEFAULT_SETTINGS, type Settings } from "./types";

const custom: Settings = {
  ...DEFAULT_SETTINGS,
  maxPages: 20,
  maxBytes: 5 * 1048576,
  slackPercent: 10,
  order: "size",
  descending: true,
  layout: "subfolder",
  conflict: "skip",
  template: "X_{n}",
  checkDuplicates: true,
  originals: "copy",
  originalsDir: "C:/orig",
  bookmarks: false,
  summary: true,
  lotMetadata: true,
  indexSheet: true,
  destination: "C:/destino",
  view: "thumbs",
  onboarded: true,
};
const profile = (id: string, name: string, rules = rulesOf(custom)): Profile => ({ id, name, rules, updatedAt: 1 });

describe("rulesOf / applyRules", () => {
  it("toma solo las reglas: nunca el destino, la vista ni la bienvenida", () => {
    const r = rulesOf(custom) as Record<string, unknown>;
    expect(r.maxPages).toBe(20);
    expect(r.originalsDir).toBe("C:/orig");
    for (const k of ["destination", "view", "onboarded"]) expect(k in r).toBe(false);
  });

  it("aplicar conserva destino, vista y bienvenida del usuario", () => {
    const next = applyRules({ ...DEFAULT_SETTINGS, destination: "D:/mio", view: "thumbs", onboarded: true }, rulesOf(custom));
    expect(next).toMatchObject({ maxPages: 20, order: "size", originals: "copy", destination: "D:/mio", view: "thumbs", onboarded: true });
  });

  it("aplicar nunca deja el plan sin ningún límite", () => {
    const r = { ...defaultRules(), maxPages: null, maxBytes: null };
    const next = applyRules(DEFAULT_SETTINGS, r);
    expect(next.maxPages != null || next.maxBytes != null).toBe(true);
  });

  it("sameRules compara solo reglas", () => {
    expect(sameRules(rulesOf(custom), rulesOf({ ...custom, destination: "otro", view: "list" }))).toBe(true);
    expect(sameRules(rulesOf(custom), rulesOf({ ...custom, order: "name" }))).toBe(false);
  });
});

describe("sanitizeRules", () => {
  it("completa con los valores por defecto lo que falta", () => {
    expect(sanitizeRules({})).toEqual(defaultRules());
    expect(sanitizeRules(null)).toEqual(defaultRules());
  });

  it("descarta valores de tipo o rango inválido campo por campo", () => {
    const r = sanitizeRules({ maxPages: "mucho", maxBytes: -5, slackPercent: "5", order: "raro", layout: 3, conflict: "x", originals: "borrar", bookmarks: "si", template: 5, summary: "true" });
    expect(r).toEqual(defaultRules());
  });

  it("acepta valores válidos, redondea y acota", () => {
    const r = sanitizeRules({ maxPages: 12.7, slackPercent: 49.9, order: "pages", originals: "move", summary: true });
    expect(r).toMatchObject({ maxPages: 12, slackPercent: 49, order: "pages", originals: "move", summary: true });
  });

  it("descarta cualquier campo ajeno: contraseñas y rutas de documentos no entran", () => {
    const r = sanitizeRules({ ...rulesOf(custom), password: "secreta", passwords: { a: "b" }, paths: ["C:/a.pdf"], destination: "C:/d" }) as Record<string, unknown>;
    expect(JSON.stringify(r)).not.toContain("secreta");
    for (const k of ["password", "passwords", "paths", "destination"]) expect(k in r).toBe(false);
  });

  it("sin ningún límite vuelve a los límites por defecto", () => {
    const r = sanitizeRules({ maxPages: null, maxBytes: null });
    expect(r.maxPages != null || r.maxBytes != null).toBe(true);
  });
});

describe("validateName", () => {
  const list = [profile("a", "Facturas")];
  it("rechaza vacío o solo espacios", () => {
    expect(validateName("", list)).toMatch(/nombre/i);
    expect(validateName("   ", list)).toMatch(/nombre/i);
  });
  it("rechaza nombres demasiado largos", () => {
    expect(validateName("x".repeat(MAX_NAME + 1), list)).toMatch(/\d+ caracteres/);
    expect(validateName("x".repeat(MAX_NAME), list)).toBeNull();
  });
  it("rechaza duplicados sin distinguir mayúsculas, acentos ni espacios sobrantes", () => {
    expect(validateName("  facturas ", list)).toMatch(/ya existe/i);
    expect(validateName("Predeterminádo", list)).toMatch(/ya existe/i);
  });
  it("al renombrar, el propio perfil no cuenta como duplicado", () => {
    expect(validateName("Facturas", list, "a")).toBeNull();
    expect(validateName("Otro", list, "a")).toBeNull();
  });
});

describe("uniqueCopyName", () => {
  it("añade «(copia)» y numera si ya existe", () => {
    const l = [profile("a", "Facturas")];
    expect(uniqueCopyName("Facturas", l)).toBe("Facturas (copia)");
    expect(uniqueCopyName("Facturas", [...l, profile("b", "Facturas (copia)")])).toBe("Facturas (copia 2)");
  });
  it("respeta el largo máximo", () => {
    const long = "y".repeat(MAX_NAME);
    expect(uniqueCopyName(long, []).length).toBeLessThanOrEqual(MAX_NAME);
    expect(validateName(uniqueCopyName(long, []), [])).toBeNull();
  });
});

describe("parseProfiles / serializeProfiles", () => {
  it("sin datos o con el arreglo vacío heredado: solo el predeterminado", () => {
    for (const raw of [null, undefined, []]) {
      const r = parseProfiles(raw);
      expect(r.data).toEqual({ profiles: [], activeId: DEFAULT_PROFILE_ID });
      expect(r.issue).toBeNull();
    }
  });

  it("ida y vuelta conserva perfiles y perfil activo", () => {
    const data = { profiles: [profile("a", "Facturas")], activeId: "a" };
    const raw = serializeProfiles(data);
    expect(raw).toMatchObject({ schemaVersion: PROFILES_SCHEMA });
    expect(parseProfiles(raw)).toEqual({ data, issue: null });
  });

  it("datos que no son un objeto válido: se ignoran con aviso «dañado»", () => {
    for (const raw of ["texto", 42, true]) {
      const r = parseProfiles(raw);
      expect(r.issue).toBe("corrupt");
      expect(r.data.profiles).toEqual([]);
    }
  });

  it("descarta entradas inválidas o repetidas y avisa de que se reparó", () => {
    const good = profile("a", "Facturas");
    const raw = {
      schemaVersion: 1,
      activeId: "a",
      profiles: [good, null, 5, { id: "x" }, { id: "a", name: "Repetido", rules: {} }, { id: "y", name: "  ", rules: {} }, { id: "z", name: DEFAULT_PROFILE_NAME, rules: {} }],
    };
    const r = parseProfiles(raw);
    expect(r.data.profiles.map((p) => p.id)).toEqual(["a"]);
    expect(r.issue).toBe("repaired");
  });

  it("un perfil activo que ya no existe vuelve al predeterminado", () => {
    expect(parseProfiles({ schemaVersion: 1, activeId: "fantasma", profiles: [] }).data.activeId).toBe(DEFAULT_PROFILE_ID);
  });

  it("versión futura: se leen los campos conocidos y se marca para NO sobrescribirla", () => {
    const r = parseProfiles({ schemaVersion: 99, activeId: "a", profiles: [{ id: "a", name: "Nuevo", rules: { maxPages: 7 }, updatedAt: 3, extra: 1 }], otro: true });
    expect(r.issue).toBe("future");
    expect(r.data.profiles[0]).toMatchObject({ id: "a", name: "Nuevo", rules: { maxPages: 7 } });
  });

  it("al guardar nunca salen contraseñas aunque el perfil en memoria las llevara", () => {
    const dirty = { ...profile("a", "F"), rules: { ...rulesOf(custom), password: "secreta" } as never };
    expect(JSON.stringify(serializeProfiles({ profiles: [dirty], activeId: "a" }))).not.toContain("secreta");
  });
});

describe("allProfiles", () => {
  it("«Predeterminado» siempre va primero, con las reglas de fábrica", () => {
    const all = allProfiles([profile("a", "F")]);
    expect(all.map((p) => p.name)).toEqual([DEFAULT_PROFILE_NAME, "Lotes de 25 páginas", "Para correo (20 MB)", "Archivo verificado", "F"]);
    expect(all[0].id).toBe(DEFAULT_PROFILE_ID);
    expect(all[0].rules).toEqual(defaultRules());
  });
});

describe("sanitizeRules y re-corte por peso", () => {
  it("un perfil antiguo sin el campo lo trae activo; solo un false guardado lo apaga", () => {
    expect(sanitizeRules({}).recutByWeight).toBe(true);
    expect(sanitizeRules({ recutByWeight: "no" }).recutByWeight).toBe(true);
    expect(sanitizeRules({ recutByWeight: false }).recutByWeight).toBe(false);
    expect(rulesOf({ ...DEFAULT_SETTINGS, recutByWeight: false }).recutByWeight).toBe(false);
  });
});
