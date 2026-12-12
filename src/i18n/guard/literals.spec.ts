import { describe, expect, it } from "vitest";
import { compareBaseline, isCounted, looksSpanish, scanLiterals } from "./literals";

describe("looksSpanish", () => {
  it("acentos, comillas españolas o dos palabras vacías", () => {
    expect(looksSpanish("Cancelar")).toBe(false);
    expect(looksSpanish("Sí")).toBe(true);
    expect(looksSpanish("el lote de la unión")).toBe(true);
    expect(looksSpanish("Ver la bienvenida")).toBe(false);
    expect(looksSpanish("Se quitó")).toBe(true);
    expect(looksSpanish("«x»")).toBe(true);
  });
});

describe("scanLiterals", () => {
  it("cuenta cadenas en español y texto JSX, no comentarios, atributos técnicos ni rutas", () => {
    const src = [
      `import { a } from "./ñandú";`,
      `// Esto es un comentario con acentos: está bien`,
      `/** Doc con «comillas» y más palabras de la casa */`,
      `const a = "Se quitaron los documentos de la lista";`,
      `const b = "./ruta/archivo";`,
      `<div className="flex min-w-0 items-center de la">`,
      `  <p>No se pudo abrir el archivo</p>`,
      `  Texto suelto en español de la pantalla`,
      `const ok = t("undo.removed");`,
      `const dev = "Algo más"; // i18n-ignore: texto de ejemplo`,
    ].join("\n");
    expect(scanLiterals(src)).toBe(3);
  });
  it("no cuenta nada en un archivo ya migrado", () => {
    expect(scanLiterals(`const x = t("a.b");\nreturn <p>{t("c")}</p>;`)).toBe(0);
  });
});

describe("isCounted", () => {
  it("excluye pruebas, demostración, ayuda, componentes de shadcn y el propio i18n", () => {
    for (const f of ["App.spec.tsx", "devDemo.ts", "devDemoPlan.ts", "docsContent.ts", "components/ui/button.tsx", "i18n/index.ts", "global.d.ts"]) expect(isCounted(f)).toBe(false);
    for (const f of ["App.tsx", "format.ts", "ResultLots.tsx"]) expect(isCounted(f)).toBe(true);
  });
});

describe("compareBaseline", () => {
  it("separa lo que sube (o es nuevo) de lo que baja", () => {
    const r = compareBaseline({ "a.ts": 3, "b.ts": 1, "n.ts": 1 }, { "a.ts": 2, "b.ts": 4, "c.ts": 1 });
    expect(r.grew).toEqual(["a.ts: 2 → 3", "n.ts: 0 → 1"]);
    expect(r.shrank).toEqual(["b.ts: 4 → 1", "c.ts: 1 → 0"]);
  });
});
