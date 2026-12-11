import { describe, expect, it } from "vitest";
import { stagger } from "./motion";

describe("stagger", () => {
  it("escalona el retraso por posición", () => {
    expect(stagger(0).animationDelay).toBe("0ms");
    expect(stagger(2).animationDelay).toBe("110ms");
  });
  it("con listas largas el retraso tiene tope", () => {
    expect(stagger(500).animationDelay).toBe(stagger(10).animationDelay);
  });
});

describe("COLLAPSE_MS", () => {
  it("es una duración corta y positiva", async () => {
    const { COLLAPSE_MS } = await import("./motion");
    expect(COLLAPSE_MS).toBeGreaterThan(0);
    expect(COLLAPSE_MS).toBeLessThanOrEqual(300);
  });
});
