import { describe, expect, it } from "vitest";
import { formatBytes, formatDuration, formatPages, toCsv } from "./format";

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
