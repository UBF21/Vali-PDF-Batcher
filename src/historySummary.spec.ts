import { describe, expect, it } from "vitest";
import { buildEntry } from "./history";
import { OUTCOME_LABEL, durationLabel, entryLine, lotStatusLabel, profileLabel } from "./historySummary";
import { DEFAULT_SETTINGS, type Finished } from "./types";

const finished: Finished = {
  results: [{ n: 1, file: "C:/o/L1.pdf", pages: 12, bytes: 10, status: "sealed", error: null, docs: [{ name: "a", path: "p", pages: 12, startPage: 1, endPage: 12, size: 1 }] }],
  cancelled: false,
  error: null,
};
const entry = (profile = { id: "default" as string | null, name: "Predeterminado" as string | null, modified: false }) =>
  buildEntry(finished, { id: "x", startedAt: 0, durationMs: 65_000, settings: DEFAULT_SETTINGS, profile, leftOut: [] });

describe("historySummary", () => {
  it("etiquetas de resultado en español", () => {
    expect(OUTCOME_LABEL).toEqual({ ok: "Correcta", warnings: "Con avisos", failed: "Fallida", cancelled: "Cancelada" });
  });
  it("la duración se escribe mm:ss", () => {
    expect(durationLabel(65_000)).toBe("01:05");
    expect(durationLabel(0)).toBe("00:00");
  });
  it("la línea resumen cuenta lotes, documentos y páginas con su plural", () => {
    expect(entryLine(entry())).toBe("1 lote · 1 documento · 12 págs");
  });
  it("el perfil se muestra con «modificado» si las reglas cambiaron, o «Reglas manuales» sin perfil", () => {
    expect(profileLabel(entry())).toBe("Predeterminado");
    expect(profileLabel(entry({ id: "a", name: "Facturas", modified: true }))).toBe("Facturas (modificado)");
    expect(profileLabel(entry({ id: null, name: null, modified: false }))).toBe("Reglas manuales");
  });
  it("una corrida de la carpeta vigilada se etiqueta «Automática (carpeta vigilada)»", () => {
    const auto = { ...entry({ id: "a", name: "Facturas", modified: false }), auto: true };
    expect(profileLabel(auto)).toBe("Facturas · Automática (carpeta vigilada)");
  });
  it("estados de lote", () => {
    expect([lotStatusLabel("sealed"), lotStatusLabel("skipped"), lotStatusLabel("failed")]).toEqual(["Sellado", "Omitido", "Falló"]);
  });
});
