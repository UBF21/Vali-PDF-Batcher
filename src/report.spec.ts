import { describe, expect, it } from "vitest";
import { bannerState, buildReportRows, clampPct, firstFailure, originalsSummary, reportFileName } from "./report";
import type { Finished, LeftOut, LotDoc } from "./types";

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

const doc = (name: string, startPage: number, endPage: number, over: Partial<LotDoc> = {}): LotDoc => ({
  name,
  path: `C:/in/${name}`,
  pages: endPage - startPage + 1,
  startPage,
  endPage,
  size: 1000 * (endPage - startPage + 1),
  ...over,
});

const detailed: Finished = {
  cancelled: false,
  error: null,
  originals: { mode: "move", dir: "C:/out/Procesados" },
  results: [
    {
      n: 1,
      file: "Lote_001_p5.pdf",
      pages: 5,
      bytes: 4_600_000,
      status: "sealed",
      error: null,
      docs: [
        doc("a.pdf", 1, 2, { original: { target: "C:/out/Procesados/a.pdf", error: null } }),
        doc("b.pdf", 3, 5, { original: { target: null, error: "«b.pdf» cambió desde el análisis: no se tocó." } }),
      ],
    },
    { n: 2, file: null, pages: 1, bytes: 0, status: "failed", error: "PDF dañado", docs: [doc("c.pdf", 1, 1)] },
  ],
};

describe("buildReportRows (spec §8.2: una fila por documento)", () => {
  const rows = buildReportRows(detailed);
  const col = (name: string) => rows[0].indexOf(name);
  it("la cabecera es exactamente la del spec §8.2, en su orden", () => {
    expect(rows[0].join(" · ")).toBe(
      "lote · archivo_salida · orden_en_lote · orden_original · documento · ruta_original · paginas · pagina_inicio_en_lote · pagina_fin_en_lote · peso_bytes · sha256 · estado · nota · destino_original",
    );
  });
  it("cada documento tiene su fila con su rango de páginas dentro del lote", () => {
    expect(rows).toHaveLength(4);
    expect(rows[1]).toEqual(["1", "Lote_001_p5.pdf", "1", "1", "a.pdf", "C:/in/a.pdf", "2", "1", "2", "2000", "", "Sellado", "", "C:/out/Procesados/a.pdf"]);
    expect(rows[2][col("documento")]).toBe("b.pdf");
    expect([rows[2][col("pagina_inicio_en_lote")], rows[2][col("pagina_fin_en_lote")]]).toEqual(["3", "5"]);
    expect([rows[2][col("orden_en_lote")], rows[2][col("orden_original")]]).toEqual(["2", "2"]);
  });
  it("un original que no se pudo tocar queda anotado en la nota y sin destino", () => {
    expect(rows[2][col("nota")]).toContain("Original no movido");
    expect(rows[2][col("nota")]).toContain("cambió desde el análisis");
    expect(rows[2][col("destino_original")]).toBe("");
  });
  it("el lote fallido lista sus documentos con el motivo y el orden global sigue contando", () => {
    expect(rows[3].slice(0, 2)).toEqual(["2", ""]);
    expect(rows[3][col("documento")]).toBe("c.pdf");
    expect(rows[3][col("orden_original")]).toBe("3");
    expect(rows[3][col("estado")]).toBe("Falló");
    expect(rows[3][col("nota")]).toBe("PDF dañado");
  });
  it("el aviso del lote (p. ej. sin marcadores) y un original que no se pudo retirar van en la nota, con el destino de la copia", () => {
    const f: Finished = {
      ...detailed,
      originals: { mode: "copy", dir: "C:/out/Procesados" },
      results: [{ ...detailed.results[0], warning: "Se unió sin marcadores: qpdf no pudo", docs: [doc("a.pdf", 1, 2, { original: { target: "C:/x/a.pdf", error: "«a.pdf» se copió pero no se pudo retirar del origen: en uso" } })] }],
    };
    const r = buildReportRows(f);
    expect(r[1][col("nota")]).toContain("Se unió sin marcadores");
    expect(r[1][col("nota")]).toContain("no se pudo retirar");
    expect(r[1][col("destino_original")]).toBe("C:/x/a.pdf");
  });
  it("sin detalle de documentos (resultado antiguo) queda una fila por lote", () => {
    const rows2 = buildReportRows({ cancelled: false, error: null, results: [{ n: 7, file: "L.pdf", pages: 3, bytes: 9, status: "sealed", error: null }] });
    expect(rows2).toHaveLength(2);
    expect(rows2[1].slice(0, 2)).toEqual(["7", "L.pdf"]);
    expect(rows2[1][col("documento")]).toBe("");
  });
  it("sin ninguna contraseña en ninguna celda", () => {
    expect(JSON.stringify(rows).toLowerCase()).not.toContain("password");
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

const left: LeftOut[] = [
  { path: "C:/in/clave.pdf", name: "clave.pdf", status: "needsPassword" },
  { path: "C:/in/roto.pdf", name: "roto.pdf", status: "corrupt" },
];
const sealedOne: Finished = { cancelled: false, error: null, results: [{ n: 1, file: "L.pdf", pages: 3, bytes: 9, status: "sealed", error: null }] };

describe("pendientes fuera del resultado", () => {
  it("con pendientes fuera, un éxito pasa a «avisos»; sin ellos sigue siendo éxito", () => {
    expect(bannerState(sealedOne)).toBe("success");
    expect(bannerState(sealedOne, 0)).toBe("success");
    expect(bannerState(sealedOne, 2)).toBe("warnings");
  });
  it("los pendientes no suavizan error, cancelación ni lotes vacíos", () => {
    expect(bannerState({ ...sealedOne, error: "x" }, 2)).toBe("error");
    expect(bannerState({ ...sealedOne, cancelled: true }, 2)).toBe("cancelled");
    expect(bannerState({ ...sealedOne, results: [] }, 2)).toBe("empty");
  });
  it("el reporte añade una fila por pendiente con su motivo, sin ruta ni contraseña", () => {
    const rows = buildReportRows(sealedOne, left);
    expect(rows).toHaveLength(4);
    const blank = (name: string, note: string) => ["", "", "", "", name, "", "", "", "", "", "", "Pendiente", note, ""];
    expect(rows[2]).toEqual(blank("clave.pdf", "Protegido: no se unió"));
    expect(rows[3]).toEqual(blank("roto.pdf", "Dañado: no se unió"));
    expect(JSON.stringify(rows)).not.toContain("C:/in");
  });
  it("sha256 va entre peso_bytes y estado, y solo si se calculó", () => {
    const withSha: Finished = { ...detailed, results: [{ ...detailed.results[0], docs: [doc("a.pdf", 1, 2, { sha256: "ab".repeat(32) }), doc("b.pdf", 3, 5)] }] };
    const r = buildReportRows(withSha);
    expect(r[0].slice(9, 12)).toEqual(["peso_bytes", "sha256", "estado"]);
    expect(r[1][10]).toBe("ab".repeat(32));
    expect(r[2][10]).toBe("");
  });
  it("la nota dice «excede el límite» y que el lote lleva hoja índice, antes del motivo del lote", () => {
    const f: Finished = { ...detailed, results: [{ ...detailed.results[0], exceeds: true, indexPages: 2, warning: "aviso x", docs: [doc("a.pdf", 3, 5)] }] };
    expect(buildReportRows(f)[1][12]).toBe("excede el límite · lleva hoja índice (páginas 1-2) · aviso x");
  });
  it("sin pendientes el reporte no cambia", () => {
    expect(buildReportRows(sealedOne)).toEqual(buildReportRows(sealedOne, []));
    expect(buildReportRows(sealedOne)).toHaveLength(2);
  });
});

describe("avisos en el estado del resultado", () => {
  it("un original que no se pudo mover vuelve el éxito un aviso", () => {
    const f: Finished = { ...sealedOne, results: [{ ...sealedOne.results[0], docs: [doc("a.pdf", 1, 3, { original: { target: null, error: "x" } })] }] };
    expect(bannerState(f)).toBe("warnings");
  });
  it("un lote sellado sin marcadores es un aviso", () => {
    expect(bannerState({ ...sealedOne, results: [{ ...sealedOne.results[0], warning: "Se unió sin marcadores: x" }] })).toBe("warnings");
  });
  it("originales movidos sin problema siguen siendo éxito", () => {
    const f: Finished = { ...sealedOne, results: [{ ...sealedOne.results[0], docs: [doc("a.pdf", 1, 3, { original: { target: "C:/p/a.pdf", error: null } })] }] };
    expect(bannerState(f)).toBe("success");
  });
});

describe("originalsSummary", () => {
  it("cuenta movidos y fallidos, con la carpeta", () => {
    expect(originalsSummary(detailed)).toEqual({ mode: "move", dir: "C:/out/Procesados", done: 1, failures: [{ name: "b.pdf", error: "«b.pdf» cambió desde el análisis: no se tocó." }] });
  });
  it("es null si se dejaron los originales", () => {
    expect(originalsSummary(sealedOne)).toBeNull();
    expect(originalsSummary({ ...sealedOne, originals: null })).toBeNull();
  });
  it("una copia hecha pero cuyo original no se pudo retirar cuenta como fallo y no como movido", () => {
    const f: Finished = { ...detailed, results: [{ ...detailed.results[0], docs: [doc("a.pdf", 1, 2, { original: { target: "C:/p/a.pdf", error: "en uso" } })] }] };
    expect(originalsSummary(f)).toMatchObject({ done: 0, failures: [{ name: "a.pdf", error: "en uso" }] });
  });
});

describe("buildReportRows: firma, XFA y capas", () => {
  it("anota en `nota` lo que la unión no conservó (mismo texto que el motor) sin cambiar las columnas, y solo si el lote se unió", () => {
    const f: Finished = {
      cancelled: false,
      error: null,
      results: [
        { n: 1, file: "Lote_001.pdf", pages: 2, bytes: 9, status: "sealed", error: null, docs: [doc("f.pdf", 1, 1, { features: { signed: true, xfa: true } }), doc("n.pdf", 2, 2)] },
        { n: 2, file: null, pages: 1, bytes: 0, status: "failed", error: "PDF dañado", docs: [doc("c.pdf", 1, 1, { features: { layers: true } })] },
      ],
    };
    const rows = buildReportRows(f);
    expect(rows[0]).toHaveLength(14);
    expect(rows[1][12]).toBe("firma digital invalidada al unir · formulario XFA descartado al unir");
    expect(rows[2][12]).toBe("");
    expect(rows[3][12]).not.toContain("capas");
  });
});
