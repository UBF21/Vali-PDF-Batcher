import { describe, expect, it } from "vitest";
import { extrasSummary, limitsSummary, orderSummary, outputSummary, summaryOf } from "./rulesSummary";
import { DEFAULT_SETTINGS, type Settings } from "./types";

const s = (p: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...p });

describe("resumen de «Límites»", () => {
  it("por defecto: páginas y sin límite de peso", () => {
    expect(limitsSummary(DEFAULT_SETTINGS)).toBe("50 págs · sin límite de peso");
  });
  it("con peso muestra los MB y la holgura", () => {
    expect(limitsSummary(s({ maxPages: null, maxBytes: 10 * 1048576, slackPercent: 8 }))).toBe("sin límite de págs · 10 MB (+8 %)");
    expect(limitsSummary(s({ maxPages: 30, maxBytes: 5 * 1048576, slackPercent: 0 }))).toBe("30 págs · 5 MB");
  });
});

describe("resumen de «Orden y duplicados»", () => {
  it("orden natural, sin verificar duplicados", () => {
    expect(orderSummary(DEFAULT_SETTINGS)).toBe("Natural · sin verificar duplicados");
  });
  it("descendente y con verificación", () => {
    expect(orderSummary(s({ order: "size", descending: true, checkDuplicates: true }))).toBe("Tamaño ↓ · verifica duplicados");
  });
});

describe("resumen de «Salida»", () => {
  it("carpeta por lote, nombre y qué pasa con los originales (sin repetir el destino)", () => {
    expect(outputSummary(s({ destination: "C:\Users\a\Unidos" }))).toBe("una carpeta · Lote_{n:3}_p{paginas} · originales intactos");
  });
  it("con subcarpetas, plantilla propia y movimiento", () => {
    expect(outputSummary(s({ layout: "subfolder", originals: "move", template: "X_{n}" }))).toBe("subcarpeta por lote · X_{n} · originales movidos");
    expect(outputSummary(s({ originals: "copy", template: " " }))).toBe("una carpeta · sin nombre · originales copiados");
  });
});

describe("resumen de «Extras»", () => {
  it("nombra lo activado, o dice que no hay nada", () => {
    expect(extrasSummary(DEFAULT_SETTINGS)).toBe("marcadores");
    expect(extrasSummary(s({ bookmarks: false }))).toBe("ninguno activado");
    expect(extrasSummary(s({ indexSheet: true, lotMetadata: true, summary: true }))).toBe("marcadores, hoja índice, metadatos, resumen");
  });
  it("summaryOf elige el resumen de cada sección", () => {
    expect(summaryOf("limits", DEFAULT_SETTINGS)).toBe(limitsSummary(DEFAULT_SETTINGS));
    expect(summaryOf("extras", DEFAULT_SETTINGS)).toBe(extrasSummary(DEFAULT_SETTINGS));
  });
});

describe("resumen de «Límites» y re-corte", () => {
  it("solo nombra el re-corte cuando está apagado y hay límite de peso", () => {
    expect(limitsSummary(s({ maxPages: 30, maxBytes: 5 * 1048576, slackPercent: 0, recutByWeight: false }))).toBe("30 págs · 5 MB · sin re-corte");
    expect(limitsSummary(s({ maxPages: 30, maxBytes: 5 * 1048576, slackPercent: 0, recutByWeight: true }))).toBe("30 págs · 5 MB");
    expect(limitsSummary(s({ recutByWeight: false }))).toBe("50 págs · sin límite de peso");
  });
});
