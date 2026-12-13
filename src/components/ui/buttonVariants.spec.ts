import { describe, expect, it } from "vitest";
import { buttonVariants } from "./button";

const cls = (size: Parameters<typeof buttonVariants>[0] extends infer P ? (P extends { size?: infer S } ? S : never) : never) =>
  buttonVariants({ size }).split(/\s+/);

describe("buttonVariants: objetivo táctil ≥ 40 px (P10)", () => {
  it("los tamaños base miden al menos 40 px", () => {
    expect(cls("default")).toContain("h-10");
    expect(cls("sm")).toContain("h-10");
    expect(cls("lg")).toContain("h-10");
    expect(cls("icon")).toContain("size-10");
    expect(cls("icon-sm")).toContain("size-10");
    expect(cls("icon-lg")).toContain("size-10");
  });
  it("sm conserva text-sm", () => {
    expect(cls("sm")).toContain("text-sm");
  });
  it("xs e icon-xs siguen siendo pequeños pero solo con hit-40", () => {
    expect(cls("xs")).toContain("h-6");
    expect(cls("xs")).toContain("hit-40");
    expect(cls("icon-xs")).toContain("size-6");
    expect(cls("icon-xs")).toContain("hit-40");
  });
  it("ningún tamaño usa h-6/h-7/h-8/h-9 sin hit-40", () => {
    for (const s of ["default", "xs", "sm", "lg", "icon", "icon-xs", "icon-sm", "icon-lg"] as const) {
      const c = cls(s);
      const small = c.some((x) => /^(h|size)-(6|7|8|9)$/.test(x));
      expect(small && !c.includes("hit-40")).toBe(false);
    }
  });
});
