import { describe, expect, it } from "vitest";
import { defaultRules } from "./profiles";
import { summarizeRules } from "./profileSummary";

const get = (rules: ReturnType<typeof defaultRules>, label: string) => summarizeRules(rules).find((r) => r.label === label)?.value;

describe("summarizeRules", () => {
  it("describe cada regla en español", () => {
    const rules = { ...defaultRules(), maxPages: 20, maxBytes: 5 * 1048576, slackPercent: 10, order: "size" as const, descending: true, layout: "subfolder" as const, conflict: "skip" as const, originals: "move" as const, indexSheet: true, summary: true, lotMetadata: true, checkDuplicates: true, bookmarks: false };
    expect(get(rules, "Páginas por lote")).toBe("20");
    expect(get(rules, "Peso por lote")).toBe("5 MB (holgura 10 %)");
    expect(get(rules, "Orden")).toBe("Tamaño, descendente");
    expect(get(rules, "Salida")).toBe("Subcarpeta por lote");
    expect(get(rules, "Si el archivo ya existe")).toBe("Omitir");
    expect(get(rules, "Originales")).toBe("Moverlos a una carpeta");
    expect(get(rules, "Hoja índice")).toBe("Sí");
    expect(get(rules, "Resumen de la corrida")).toBe("Sí");
    expect(get(rules, "Metadatos del lote")).toBe("Sí");
    expect(get(rules, "Verificar duplicados")).toBe("Sí");
    expect(get(rules, "Marcadores por documento")).toBe("No");
  });
  it("sin límite se dice «Sin límite»", () => {
    expect(get({ ...defaultRules(), maxPages: null, maxBytes: 1048576 }, "Páginas por lote")).toBe("Sin límite");
    expect(get(defaultRules(), "Peso por lote")).toBe("Sin límite");
  });
  it("incluye la plantilla de nombre", () => {
    expect(get(defaultRules(), "Nombre del lote")).toBe("Lote_{n:3}_p{paginas}");
  });
});

describe("summarizeRules y re-corte", () => {
  it("el perfil con re-corte activo (lo normal) no añade línea; apagado, sí", () => {
    expect(summarizeRules(defaultRules()).some((r) => r.label === "Re-cortar por peso real")).toBe(false);
    expect(get({ ...defaultRules(), recutByWeight: false }, "Re-cortar por peso real")).toBe("No");
  });
});
