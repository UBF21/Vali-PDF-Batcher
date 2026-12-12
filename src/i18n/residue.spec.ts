// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { spanishOnlyTexts, spanishResidue } from "./residue";

describe("residuo de español", () => {
  it("lista textos del catálogo que difieren en inglés y no tienen variables", () => {
    const all = spanishOnlyTexts();
    expect(all).toContain("Ajustes");
    expect(all.some((s) => s.includes("{{"))).toBe(false);
  });

  it("encuentra español en el texto y en los atributos, pero no dentro de otra palabra", () => {
    document.body.innerHTML = `<p>Lote_001_p48.pdf</p><button aria-label="Ajustes">x</button>`;
    expect(spanishResidue()).toEqual(["Ajustes"]);
    document.body.innerHTML = `<p>Batch_Lotes_x</p>`;
    expect(spanishResidue()).toEqual([]);
  });
});
