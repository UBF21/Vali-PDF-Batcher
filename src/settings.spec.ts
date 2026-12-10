import { describe, expect, it } from "vitest";
import { applySettingsEdit, hasLimit, limitsFromText, parseSlack, sanitizeSettings } from "./settings";
import { DEFAULT_SETTINGS, type Settings } from "./types";

const base: Settings = { ...DEFAULT_SETTINGS, maxPages: 30, maxBytes: null };

describe("onboarded (bienvenida de primera vez)", () => {
  it("por defecto es false", () => {
    expect(DEFAULT_SETTINGS.onboarded).toBe(false);
  });
  it("ajustes guardados antes de existir el campo se completan con false", () => {
    const old = { maxPages: 20, maxBytes: null } as Partial<Settings>;
    expect(sanitizeSettings(old).onboarded).toBe(false);
    expect(sanitizeSettings(null).onboarded).toBe(false);
  });
  it("se conserva el true guardado", () => {
    expect(sanitizeSettings({ onboarded: true }).onboarded).toBe(true);
  });
  it("un valor que no es booleano se descarta", () => {
    expect(sanitizeSettings({ onboarded: "si" } as unknown as Partial<Settings>).onboarded).toBe(false);
  });
});

describe("holgura y «excede»", () => {
  it("por defecto sigue el spec: excede solo por encima del límite completo", () => {
    expect(DEFAULT_SETTINGS.exceedsIgnoresSlack).toBe(true);
    expect(DEFAULT_SETTINGS.slackPercent).toBe(5);
  });
  it("ajustes guardados por una versión anterior reciben el valor por defecto", () => {
    const old = { maxPages: 20, maxBytes: null, slackPercent: 10 } as Partial<Settings>;
    expect(sanitizeSettings(old)).toMatchObject({ slackPercent: 10, exceedsIgnoresSlack: true });
  });
  it("parseSlack acepta enteros de 0 a 50 y rechaza lo demás", () => {
    expect(parseSlack("5")).toBe(5);
    expect(parseSlack(" 0 ")).toBe(0);
    expect(parseSlack("7,9")).toBe(7);
    expect(parseSlack("80")).toBe(50);
    expect(parseSlack("-3")).toBe(0);
    expect(parseSlack("")).toBeNull();
    expect(parseSlack("mucho")).toBeNull();
  });
});

describe("hasLimit", () => {
  it("basta con uno de los dos", () => {
    expect(hasLimit({ maxPages: 1, maxBytes: null })).toBe(true);
    expect(hasLimit({ maxPages: null, maxBytes: 1 })).toBe(true);
    expect(hasLimit({ maxPages: null, maxBytes: null })).toBe(false);
  });
});

describe("sanitizeSettings", () => {
  it("sin ajustes guardados usa los de fábrica", () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
  it("completa campos que faltan", () => {
    expect(sanitizeSettings({ maxPages: 10 })).toEqual({ ...DEFAULT_SETTINGS, maxPages: 10 });
  });
  it("sin ningún límite restaura los límites de fábrica y conserva el resto", () => {
    const r = sanitizeSettings({ maxPages: null, maxBytes: null, template: "X_{n}" });
    expect(r.maxPages).toBe(DEFAULT_SETTINGS.maxPages);
    expect(r.maxBytes).toBe(DEFAULT_SETTINGS.maxBytes);
    expect(r.template).toBe("X_{n}");
  });
  it("respeta un solo límite de peso", () => {
    expect(sanitizeSettings({ maxPages: null, maxBytes: 5_242_880 })).toMatchObject({ maxPages: null, maxBytes: 5_242_880 });
  });
});

describe("applySettingsEdit", () => {
  it("acepta ediciones válidas", () => {
    const next = { ...base, maxPages: 40 };
    expect(applySettingsEdit(base, next)).toBe(next);
  });
  it("vaciar el único límite conserva el anterior y aplica el resto de la edición", () => {
    const r = applySettingsEdit(base, { ...base, maxPages: null, template: "Y_{n}" });
    expect(r.maxPages).toBe(30);
    expect(r.template).toBe("Y_{n}");
  });
  it("puede cambiar de un límite a otro", () => {
    const next = { ...base, maxPages: null, maxBytes: 1_048_576 };
    expect(applySettingsEdit(base, next)).toBe(next);
  });
  it("si el anterior tampoco era válido, vuelve a los de fábrica", () => {
    const bad = { ...base, maxPages: null, maxBytes: null };
    const r = applySettingsEdit(bad, bad);
    expect(hasLimit(r)).toBe(true);
    expect(r.maxPages).toBe(DEFAULT_SETTINGS.maxPages);
  });
});

describe("limitsFromText", () => {
  it("ambos vacíos no es un cambio válido", () => {
    expect(limitsFromText("", "  ")).toBeNull();
  });
  it("convierte MB a bytes y vacío a null", () => {
    expect(limitsFromText("", "5")).toEqual({ maxPages: null, maxBytes: 5_242_880 });
    expect(limitsFromText("40", "")).toEqual({ maxPages: 40, maxBytes: null });
  });
  it("un valor menor que 1 sube a 1 y los decimales de páginas se truncan", () => {
    expect(limitsFromText("0", "")).toEqual({ maxPages: 1, maxBytes: null });
    expect(limitsFromText("12,7", "")).toEqual({ maxPages: 12, maxBytes: null });
  });
  it("un texto que no es un número rechaza la edición en vez de aplicar 1", () => {
    expect(limitsFromText("abc", "")).toBeNull();
    expect(limitsFromText("40", "mucho")).toBeNull();
    expect(limitsFromText("1e999", "")).toBeNull();
  });
  it("acepta coma o punto decimal en los MB", () => {
    expect(limitsFromText("", "2,5")).toEqual({ maxPages: null, maxBytes: 2_621_440 });
    expect(limitsFromText("", "2.5")).toEqual({ maxPages: null, maxBytes: 2_621_440 });
  });
  it("limita los valores enormes a lo que acepta el motor", () => {
    expect(limitsFromText("99999999", "")).toEqual({ maxPages: 1_000_000, maxBytes: null });
    expect(limitsFromText("", "99999999999")?.maxBytes).toBe(1_000_000 * 1048576);
  });
});

describe("verificar duplicados", () => {
  it("por defecto está apagado", () => {
    expect(DEFAULT_SETTINGS.checkDuplicates).toBe(false);
  });
  it("ajustes guardados por una versión anterior reciben el valor por defecto y el nuevo se conserva", () => {
    expect(sanitizeSettings({ maxPages: 20 } as Partial<Settings>).checkDuplicates).toBe(false);
    expect(sanitizeSettings({ maxPages: 20, checkDuplicates: true }).checkDuplicates).toBe(true);
  });
  it("una edición lo conserva", () => {
    expect(applySettingsEdit(base, { ...base, checkDuplicates: true }).checkDuplicates).toBe(true);
  });
});

describe("originales y marcadores (lote B)", () => {
  it("por defecto se dejan los originales, sin carpeta propia, y se añaden marcadores", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ originals: "keep", originalsDir: "", bookmarks: true });
  });
  it("ajustes guardados por una versión anterior reciben los valores por defecto", () => {
    expect(sanitizeSettings({ maxPages: 20, maxBytes: null } as Partial<Settings>)).toMatchObject({ originals: "keep", originalsDir: "", bookmarks: true });
  });
  it("se conservan los valores guardados válidos", () => {
    const s = sanitizeSettings({ originals: "move", originalsDir: "D:/Procesados", bookmarks: false });
    expect(s).toMatchObject({ originals: "move", originalsDir: "D:/Procesados", bookmarks: false });
  });
  it("un valor inválido nunca activa copiar o mover: vuelve a «dejar»", () => {
    for (const bad of ["borrar", "", 1, null, undefined, {}]) {
      expect(sanitizeSettings({ originals: bad } as unknown as Partial<Settings>).originals).toBe("keep");
    }
  });
  it("carpeta o marcadores con tipo erróneo se descartan", () => {
    const s = sanitizeSettings({ originalsDir: 5, bookmarks: "si" } as unknown as Partial<Settings>);
    expect(s.originalsDir).toBe("");
    expect(s.bookmarks).toBe(true);
  });
});

describe("resumen y metadatos del lote (lote B2)", () => {
  it("por defecto el resumen y los metadatos están apagados", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ summary: false, lotMetadata: false, indexSheet: false });
  });
  it("ajustes guardados por una versión anterior reciben los valores por defecto", () => {
    expect(sanitizeSettings({ maxPages: 20, maxBytes: null } as Partial<Settings>)).toMatchObject({ summary: false, lotMetadata: false });
  });
  it("se conservan los valores guardados válidos", () => {
    expect(sanitizeSettings({ summary: true, lotMetadata: true })).toMatchObject({ summary: true, lotMetadata: true });
  });
  it("un valor que no es booleano no activa nada", () => {
    const s = sanitizeSettings({ summary: "si", lotMetadata: 1 } as unknown as Partial<Settings>);
    expect(s).toMatchObject({ summary: false, lotMetadata: false });
  });
  it("una edición los conserva", () => {
    expect(applySettingsEdit(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, summary: true, lotMetadata: true })).toMatchObject({ summary: true, lotMetadata: true });
  });
});

describe("vista de la lista (spec §5.15)", () => {
  it("por defecto es la lista", () => {
    expect(DEFAULT_SETTINGS.view).toBe("list");
    expect(sanitizeSettings(null).view).toBe("list");
    expect(sanitizeSettings({ maxPages: 10 }).view).toBe("list");
  });
  it("recuerda «miniaturas» y «lista»", () => {
    expect(sanitizeSettings({ view: "thumbs" }).view).toBe("thumbs");
    expect(sanitizeSettings({ view: "list" }).view).toBe("list");
  });
  it("un valor guardado desconocido vuelve a la lista", () => {
    for (const bad of ["grid", "", null, 3, true, undefined]) {
      expect(sanitizeSettings({ view: bad } as unknown as Partial<Settings>).view).toBe("list");
    }
  });
});
