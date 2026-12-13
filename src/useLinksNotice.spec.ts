import { describe, expect, it } from "vitest";
import { linksMessages } from "./useLinksNotice";

describe("linksMessages", () => {
  it("no avisa si no hubo enlaces", () => {
    expect(linksMessages({ skipped: 0, rejected: 0 })).toEqual([]);
  });
  it("avisa de los omitidos y de los rechazados por separado, con el plural correcto", () => {
    expect(linksMessages({ skipped: 1, rejected: 0 })).toEqual(["Se omitió 1 enlace simbólico dentro de las carpetas."]);
    expect(linksMessages({ skipped: 3, rejected: 2 })).toEqual([
      "Se omitieron 3 enlaces simbólicos dentro de las carpetas.",
      "Se rechazaron 2 enlaces que llevan a la red o a un dispositivo.",
    ]);
  });
});
