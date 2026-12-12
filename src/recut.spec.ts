import { describe, expect, it } from "vitest";
import { changeLanguage } from "./i18n";
import { errorText, hasRecut, lotLabel, partLetter, partsList, recutCount, recutGroups, renderMsg, warningText } from "./recut";
import type { Finished, LotResult, RecutInfo } from "./types";

const info = (over: Partial<RecutInfo> = {}): RecutInfo => ({ firstBytes: 11_953_766, limitBytes: 10_485_760, attempts: 1, head: true, parts: 2, ...over });
const lot = (n: number, part = 1, over: Partial<LotResult> = {}): LotResult => ({ n, part, file: null, pages: 5, bytes: 4_000_000, status: "sealed", error: null, ...over }) as LotResult;
const fin = (results: LotResult[]): Finished => ({ results, cancelled: false, error: null });

describe("letras de las partes", () => {
  it("la primera no lleva letra; después b, c…", () => {
    expect([1, 2, 3, 4].map(partLetter)).toEqual(["", "b", "c", "d"]);
    expect(partLetter(undefined)).toBe("");
    expect(lotLabel(3)).toBe("3");
    expect(lotLabel(3, 2)).toBe("3b");
    expect(lotLabel(12, 3)).toBe("12c");
  });
});

describe("recutGroups", () => {
  const results = [lot(1), lot(2, 1, { recut: info() }), lot(2, 2, { recut: info({ head: false }) }), lot(3), lot(4, 1, { recut: info({ parts: 3 }) }), lot(4, 2, { recut: info({ parts: 3, head: false }) }), lot(4, 3, { recut: info({ parts: 3, head: false }) })];
  it("agrupa las partes de cada lote dividido y no cuenta los demás", () => {
    const g = recutGroups(results);
    expect(g.map((x) => [x.n, x.parts.length])).toEqual([
      [2, 2],
      [4, 3],
    ]);
    expect(g[0]).toMatchObject({ firstBytes: 11_953_766, limitBytes: 10_485_760 });
    expect(recutCount(results)).toBe(2);
    expect(hasRecut(fin(results))).toBe(true);
    expect(hasRecut(fin([lot(1)]))).toBe(false);
  });
  it("lista las partes con la conjunción del idioma", () => {
    const [a, b] = recutGroups(results);
    expect(partsList(a!)).toBe("2 y 2b");
    expect(partsList(b!)).toBe("4, 4b y 4c");
    changeLanguage("en");
    expect(partsList(a!)).toBe("2 and 2b");
    expect(partsList(b!)).toBe("4, 4b and 4c");
  });
});

describe("textos del motor en el idioma actual", () => {
  const single = { code: "engine.recut.singleDoc", params: { real: "11953766", max: "10485760" } };
  it("traduce el mensaje con su código y da formato a los pesos", () => {
    expect(renderMsg(single)).toBe("Pesa 11,4 MB y el límite es 10,0 MB, pero tiene un solo documento y no se parte.");
    changeLanguage("en");
    expect(renderMsg(single)).toBe("It weighs 11.4 MB and the limit is 10.0 MB, but it has a single document and is not split.");
  });
  it("el texto ajeno (raw) pasa tal cual", () => {
    expect(renderMsg({ code: "engine.raw", params: { text: "PDF dañado: x" } })).toBe("PDF dañado: x");
  });
  it("el aviso usa los mensajes con código y, sin ellos, el texto que trajo el motor", () => {
    expect(warningText(lot(1, 1, { warningMsgs: [single, { code: "engine.raw", params: { text: "otro" } }] }))).toContain(" · otro");
    expect(warningText(lot(1, 1, { warning: "texto viejo" }))).toBe("texto viejo");
    expect(warningText(lot(1))).toBeNull();
  });
  it("el motivo de un fallo usa el mensaje con código si lo hay", () => {
    expect(errorText(lot(1, 1, { status: "failed", error: "x", errorMsg: { code: "engine.raw", params: { text: "boom" } } }))).toBe("boom");
    expect(errorText(lot(1, 1, { status: "failed", error: "viejo" }))).toBe("viejo");
    expect(errorText(lot(1))).toBeNull();
  });
});
