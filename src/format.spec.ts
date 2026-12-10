import { describe, expect, it } from "vitest";
import { formatBytes, formatDate, formatDuration, formatPages, formatPageSize, toCsv } from "./format";

describe("toCsv", () => {
  it("separa con punto y coma y cierra filas con CRLF", () => {
    expect(toCsv([["a", "b"], ["c", "d"]])).toBe('"a";"b"\r\n"c";"d"');
  });

  it("escapa comillas dobles duplicándolas", () => {
    expect(toCsv([['di "hola"']])).toBe('"di ""hola"""');
  });

  it("conserva separadores y saltos de línea dentro de una celda", () => {
    expect(toCsv([["a;b\nc"]])).toBe('"a;b\nc"');
  });

  it.each(["=HYPERLINK(\"http://x\")", "+1+1", "-2+3", "@SUMA(A1)", "\tcmd", "\r=1"])(
    "neutraliza la celda que Excel evaluaría como fórmula: %j",
    (cell) => {
      const out = toCsv([[cell]]);
      expect(out.startsWith("\"'")).toBe(true);
      expect(out).toContain(cell.replace(/"/g, '""'));
    },
  );

  it("no altera celdas normales ni números", () => {
    expect(toCsv([["informe-03.pdf", "12", "Sellado", ""]])).toBe('"informe-03.pdf";"12";"Sellado";""');
  });

  it("neutraliza solo el principio de la celda, no un signo en medio", () => {
    expect(toCsv([["a=b", "x-y", "mail@dominio"]])).toBe('"a=b";"x-y";"mail@dominio"');
  });
});

describe("formatBytes", () => {
  it("usa coma decimal y unidades binarias", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1,5 KB");
    expect(formatBytes(4.6 * 1024 * 1024)).toBe("4,6 MB");
  });
});

describe("formatPages", () => {
  it("singular y plural", () => {
    expect(formatPages(1)).toBe("1 pág");
    expect(formatPages(1247)).toBe("1 247 págs");
  });
});

describe("formatDuration", () => {
  it("mm:ss", () => {
    expect(formatDuration(0)).toBe("00:00");
    expect(formatDuration(83_000)).toBe("01:23");
  });
});

describe("formatDate", () => {
  it("fecha y hora legibles en español a partir de segundos Unix", () => {
    const t = formatDate(1_700_000_000);
    expect(t).toMatch(/2023/);
    expect(t).toMatch(/\d{1,2}:\d{2}/);
  });
  it("sin fecha conocida, un guion", () => {
    expect(formatDate(0)).toBe("—");
  });
});

describe("formatPageSize", () => {
  it("puntos redondeados con el formato entre paréntesis", () => {
    expect(formatPageSize(595.3, 841.9, "A4")).toBe("595 × 842 pt (A4)");
    expect(formatPageSize(200, 200, null)).toBe("200 × 200 pt");
  });
  it("sin tamaño, un guion", () => {
    expect(formatPageSize(null, null, null)).toBe("—");
  });
});
