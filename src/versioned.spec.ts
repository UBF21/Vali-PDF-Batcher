import { describe, expect, it } from "vitest";
import { asBool, asNumber, asString, fold, isRecord, versionOf } from "./versioned";

describe("isRecord", () => {
  it("solo acepta objetos simples", () => {
    expect(isRecord({})).toBe(true);
    for (const v of [null, undefined, [], "x", 3, true]) expect(isRecord(v)).toBe(false);
  });
});

describe("fold", () => {
  it("quita acentos, pasa a minúsculas y unifica los separadores de ruta", () => {
    expect(fold("Facturación\\Ñandú")).toBe("facturacion/nandu");
  });
});

describe("conversores con valor por defecto", () => {
  it("devuelven el valor solo si es del tipo esperado", () => {
    expect(asString("a", "z")).toBe("a");
    expect(asString(1, "z")).toBe("z");
    expect(asBool(false, true)).toBe(false);
    expect(asBool("no", true)).toBe(true);
    expect(asNumber(4, 0)).toBe(4);
    expect(asNumber(Number.NaN, 7)).toBe(7);
    expect(asNumber("4", 7)).toBe(7);
  });
});

describe("versionOf", () => {
  it("sin versión o igual o menor cuenta como actual; mayor es del futuro", () => {
    expect(versionOf({}, 1)).toBe("ok");
    expect(versionOf({ schemaVersion: 1 }, 1)).toBe("ok");
    expect(versionOf({ schemaVersion: 2 }, 1)).toBe("future");
    expect(versionOf({ schemaVersion: "9" }, 1)).toBe("ok");
  });
});
