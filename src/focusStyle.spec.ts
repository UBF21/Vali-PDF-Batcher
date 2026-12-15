import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "index.css"), "utf8");
const rule = css.split("\n").find((l) => l.includes(":focus-visible {") && l.includes('[role="combobox"]')) ?? "";
const [included, excluded = ""] = rule.split("):not(");

describe("contorno de foco global", () => {
  it("existe para los controles que se recorren con Tab", () => {
    expect(included).toContain("button");
    expect(included).toContain('[role="combobox"]');
    expect(included).toContain('[role="switch"]');
  });
  it("no se dibuja sobre los ítems de menús y listas desplegables: su foco es el resaltado de fondo", () => {
    expect(included).not.toContain('[role="option"]');
    expect(included).not.toContain('[role="menuitem"]');
    // Radix da tabindex="0" al ítem enfocado de un menú: la exclusión explícita evita que lo atrape la regla de [tabindex].
    expect(excluded).toContain('[role^="menuitem"]');
    expect(excluded).toContain('[role="option"]');
  });
});
