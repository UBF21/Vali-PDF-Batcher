import { describe, expect, it } from "vitest";
import { shouldVirtualize, VIRTUALIZE_AFTER } from "./virtualRows";

describe("shouldVirtualize", () => {
  it("las listas cortas se pintan enteras", () => {
    expect(shouldVirtualize(VIRTUALIZE_AFTER, true)).toBe(false);
    expect(shouldVirtualize(10, true)).toBe(false);
  });
  it("las largas se virtualizan, pero solo si hay una zona desplazable que medir", () => {
    expect(shouldVirtualize(VIRTUALIZE_AFTER + 1, true)).toBe(true);
    expect(shouldVirtualize(500, true)).toBe(true);
    expect(shouldVirtualize(500, false)).toBe(false);
  });
});
