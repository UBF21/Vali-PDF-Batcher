import i18next from "i18next";
import { describe, expect, it } from "vitest";
import { cutText, rangeText } from "./lotText";

const lot = { n: 3, docs: [], pages: 38, estBytes: 9 * 1024 * 1024, exceeds: false };

describe("cutText y rangeText", () => {
  it("chip de lote con y sin límite, y con aviso de exceso", () => {
    expect(cutText(i18next.t, lot, 50)).toBe("Lote 3 · 38/50 págs · ≈ 9,0 MB");
    expect(cutText(i18next.t, lot, null)).toBe("Lote 3 · 38 págs · ≈ 9,0 MB");
    expect(cutText(i18next.t, { ...lot, exceeds: true }, 30)).toBe("Lote 3 · 38/30 págs · ≈ 9,0 MB · excede el límite");
  });
  it("en inglés usa batch y pages", () => {
    const en = i18next.getFixedT("en");
    expect(cutText(en, lot, 50)).toContain("Batch 3 · 38/50 pages");
  });
  it("rango de páginas", () => {
    expect(rangeText(i18next.t, { from: 3, to: 3 })).toBe("Pág 3");
    expect(rangeText(i18next.t, { from: 4, to: 9 })).toBe("Págs 4–9");
  });
});
