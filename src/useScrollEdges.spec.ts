import { describe, expect, it } from "vitest";
import { fadeMask } from "./useScrollEdges";

describe("fadeMask", () => {
  it("sin contenido por desplazar no pone máscara", () => {
    expect(fadeMask(false, false)).toBeUndefined();
  });
  it("difumina solo el borde con más contenido", () => {
    expect(fadeMask(true, false)?.maskImage).toContain("transparent, #000 14px");
    expect(fadeMask(true, false)?.maskImage).not.toContain("calc(100% - 14px), transparent");
    expect(fadeMask(false, true)?.maskImage).toContain("#000 calc(100% - 14px), transparent");
    expect(fadeMask(false, true)?.maskImage).not.toContain("to bottom, transparent");
  });
  it("con ambos bordes difumina los dos", () => {
    const m = fadeMask(true, true)?.maskImage ?? "";
    expect(m).toContain("transparent, #000 14px");
    expect(m).toContain("calc(100% - 14px), transparent");
  });
});
