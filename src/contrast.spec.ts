import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");

/** Valor del token dentro del bloque `:root` (claro) o `.dark` (oscuro). */
function token(block: ":root" | ".dark", name: string): string {
  const start = css.indexOf(`\n${block} {`);
  const end = css.indexOf("\n}", start);
  const m = css.slice(start, end).match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\b`));
  if (!m) throw new Error(`token --${name} no encontrado en ${block}`);
  return m[1];
}

const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Superficies sobre las que se escribe texto con estos tokens (spec §10.1: WCAG AA, 4,5:1).
const SURFACES = ["background", "card", "muted", "accent", "surface-2"];

describe("contraste de los tokens de texto (WCAG AA 4,5:1)", () => {
  it.each([":root", ".dark"] as const)("--faint y --muted-foreground cumplen sobre todas las superficies (%s)", (block) => {
    for (const text of ["faint", "muted-foreground"]) {
      for (const surface of SURFACES) {
        const ratio = contrast(token(block, text), token(block, surface));
        expect(ratio, `--${text} sobre --${surface} (${block}) = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("--faint sigue siendo más tenue que --muted-foreground (la jerarquía se conserva)", () => {
    for (const block of [":root", ".dark"] as const) {
      const bg = token(block, "card");
      expect(contrast(token(block, "faint"), bg)).toBeLessThan(contrast(token(block, "muted-foreground"), bg));
    }
  });

  it("el contorno de foco por teclado se distingue (3:1) de todas las superficies (WCAG 1.4.11)", () => {
    for (const block of [":root", ".dark"] as const) {
      for (const surface of ["background", "card", "muted"]) {
        const ratio = contrast(token(block, "focus-ring"), token(block, surface));
        expect(ratio, `--focus-ring sobre --${surface} (${block}) = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
