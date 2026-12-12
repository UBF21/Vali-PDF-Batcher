import { describe, expect, it } from "vitest";
import { csvSeparatorFor, decimalFor, formatBytesFor, formatDateFor, formatIntFor, formatWhenFor, joinList } from "./format";
import { formattersFor } from "./useLocale";

describe("formatBytesFor", () => {
  it("español idéntico a lo de siempre: coma decimal", () => {
    expect(formatBytesFor("es", 1536)).toBe("1,5 KB");
    expect(formatBytesFor("es", 12)).toBe("12 B");
    expect(formatBytesFor("es", 11_953_766)).toBe("11,4 MB");
  });
  it("inglés: punto decimal", () => {
    expect(formatBytesFor("en", 1536)).toBe("1.5 KB");
    expect(formatBytesFor("en", 11_953_766)).toBe("11.4 MB");
    expect(formatBytesFor("en", 3 * 1024 ** 3)).toBe("3.0 GB");
  });
});

describe("formatIntFor", () => {
  it("español conserva el espacio duro de siempre, también bajo 5 cifras", () => {
    expect(formatIntFor("es", 1234)).toBe("1 234");
    expect(formatIntFor("es", 12)).toBe("12");
    expect(formatIntFor("es", 1_234_567)).toBe("1 234 567");
  });
  it("inglés agrupa con coma", () => {
    expect(formatIntFor("en", 1234)).toBe("1,234");
    expect(formatIntFor("en", 12)).toBe("12");
  });
});

describe("fechas, CSV y listas", () => {
  it("0 no es una fecha en ningún idioma", () => {
    expect(formatDateFor("es", 0)).toBe("—");
    expect(formatDateFor("en", 0)).toBe("—");
  });
  it("la fecha sigue al idioma", () => {
    const ms = Date.UTC(2026, 11, 8, 15, 30);
    expect(formatWhenFor("es", ms)).not.toBe(formatWhenFor("en", ms));
    expect(formatWhenFor("en", ms)).toMatch(/Dec/);
    expect(formatWhenFor("es", ms)).toMatch(/dic/i);
  });
  it("dialecto del CSV: español `;` y coma, inglés `,` y punto", () => {
    expect([csvSeparatorFor("es"), decimalFor("es")]).toEqual([";", ","]);
    expect([csvSeparatorFor("en"), decimalFor("en")]).toEqual([",", "."]);
  });
  it("une listas con la conjunción", () => {
    expect(joinList(["3"], "y")).toBe("3");
    expect(joinList(["3", "3b"], "y")).toBe("3 y 3b");
    expect(joinList(["3", "3b", "3c"], "and")).toBe("3, 3b and 3c");
    expect(joinList([], "y")).toBe("");
  });
  it("los formateadores atados a un idioma usan sus reglas", () => {
    const en = formattersFor("en");
    expect([en.bytes(1536), en.int(1234), en.csvSeparator, en.decimal]).toEqual(["1.5 KB", "1,234", ",", "."]);
    expect(formattersFor("es").bytes(1536)).toBe("1,5 KB");
  });
});
