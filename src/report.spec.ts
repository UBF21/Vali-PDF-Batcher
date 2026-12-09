import { describe, expect, it } from "vitest";
import { bannerState, buildReportRows, clampPct } from "./report";
import type { Finished } from "./types";

const finished: Finished = {
  cancelled: false,
  error: null,
  results: [
    { n: 1, file: "Lote_001_p48.pdf", pages: 48, bytes: 4_600_000, status: "sealed", error: null },
    { n: 2, file: null, pages: 10, bytes: 0, status: "failed", error: "PDF dañado" },
  ],
};

describe("buildReportRows", () => {
  it("lleva cabecera y una fila por lote con su estado en español", () => {
    const rows = buildReportRows(finished);
    expect(rows[0]).toEqual(["Lote", "Archivo", "Páginas", "Peso (bytes)", "Estado", "Detalle"]);
    expect(rows[1]).toEqual(["1", "Lote_001_p48.pdf", "48", "4600000", "Sellado", ""]);
    expect(rows[2]).toEqual(["2", "", "10", "0", "Falló", "PDF dañado"]);
  });
});

describe("bannerState", () => {
  it("un error interno no es un éxito vacío", () => {
    expect(bannerState({ results: [], cancelled: false, error: "fallo interno" })).toBe("error");
  });
  it("error tiene prioridad sobre cancelado", () => {
    expect(bannerState({ results: [], cancelled: true, error: "x" })).toBe("error");
  });
  it("cancelado", () => {
    expect(bannerState({ results: [], cancelled: true, error: null })).toBe("cancelled");
  });
  it("con lotes fallidos es aviso", () => {
    expect(bannerState(finished)).toBe("warnings");
  });
  it("todo sellado es éxito", () => {
    expect(bannerState({ ...finished, results: [finished.results[0]] })).toBe("success");
  });
  it("sin lotes y sin error no es éxito", () => {
    expect(bannerState({ results: [], cancelled: false, error: null })).toBe("empty");
  });
});

describe("clampPct", () => {
  it("limita y sanea", () => {
    expect(clampPct(Number.NaN)).toBe(0);
    expect(clampPct(Infinity)).toBe(0);
    expect(clampPct(-0.2)).toBe(0);
    expect(clampPct(1.7)).toBe(1);
    expect(clampPct(0.42)).toBe(0.42);
  });
});
