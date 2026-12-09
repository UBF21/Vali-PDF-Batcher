import { describe, expect, it } from "vitest";
import { bannerState, buildReportRows, clampPct, firstFailure, reportFileName } from "./report";
import type { Finished } from "./types";

describe("reportFileName", () => {
  it("usa la fecha y hora LOCALES (spec §8.1), no las UTC", () => {
    // 23:30 hora local: en UTC-5 ya es el día siguiente, y no debe verse en el nombre.
    expect(reportFileName(new Date(2026, 11, 8, 23, 30))).toBe("Reporte_2026-12-08_23-30.csv");
  });
  it("rellena con ceros", () => {
    expect(reportFileName(new Date(2026, 0, 5, 7, 4))).toBe("Reporte_2026-01-05_07-04.csv");
  });
});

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
  it("si fallan todos los lotes es error, no aviso", () => {
    expect(bannerState({ ...finished, results: [finished.results[1]] })).toBe("error");
  });
  it("fallidos y omitidos sin ninguno sellado es error", () => {
    const skipped = { n: 3, file: null, pages: 1, bytes: 0, status: "skipped" as const, error: null };
    expect(bannerState({ ...finished, results: [skipped, finished.results[1]] })).toBe("error");
  });
  it("cancelado conserva su prioridad aunque todo lo hecho haya fallado", () => {
    expect(bannerState({ results: [finished.results[1]], cancelled: true, error: null })).toBe("cancelled");
  });
  it("sin lotes y sin error no es éxito", () => {
    expect(bannerState({ results: [], cancelled: false, error: null })).toBe("empty");
  });
});

describe("firstFailure", () => {
  it("devuelve el motivo del primer lote fallido", () => {
    expect(firstFailure(finished)).toBe("Lote 2: PDF dañado");
  });
  it("es null si nada falló", () => {
    expect(firstFailure({ ...finished, results: [finished.results[0]] })).toBeNull();
  });
  it("no deja un motivo vacío", () => {
    const r = { ...finished.results[1], error: null };
    expect(firstFailure({ ...finished, results: [r] })).toBe("Lote 2: sin detalle");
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
