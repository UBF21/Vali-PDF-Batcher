import { describe, expect, it } from "vitest";
import { compareBaseline } from "./literals";

// El CLI (`cli.ts`) es un script de Node sin lógica propia: toda su decisión es `compareBaseline`, que se prueba a fondo en
// literals.spec.ts. Aquí solo se fija la regla de «primera vez / sube / baja» que el script aplica.
describe("regla del baseline que aplica el CLI", () => {
  it("sube o archivo nuevo = rechazo; igual o baja = permitido", () => {
    expect(compareBaseline({ "a.ts": 2 }, { "a.ts": 2 }).grew).toEqual([]);
    expect(compareBaseline({ "a.ts": 1 }, { "a.ts": 2 }).grew).toEqual([]);
    expect(compareBaseline({ "a.ts": 3 }, { "a.ts": 2 }).grew).toEqual(["a.ts: 2 → 3"]);
    expect(compareBaseline({ "n.ts": 1 }, {}).grew).toEqual(["n.ts: 0 → 1"]);
  });
});
