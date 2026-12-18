import { describe, expect, it } from "vitest";
import { effectiveMaxBytes, exceedsAlone, mulDiv, overflows, plannable, validateConfig, type PlanConfig } from "./planTypes";

const base: PlanConfig = { maxPages: 50, maxBytes: null, slackPercent: 5, exceedsIgnoresSlack: true, splitOversized: false, fillLookahead: 0 };

describe("planTypes", () => {
  it("validateConfig acepta lo razonable y rechaza lo que rechaza el motor", () => {
    expect(() => validateConfig(base)).not.toThrow();
    expect(() => validateConfig({ ...base, slackPercent: 51 })).toThrow("engine.plan.slackTooBig");
    expect(() => validateConfig({ ...base, maxPages: null, maxBytes: 2 ** 51 })).toThrow("engine.plan.bytesTooBig");
    expect(() => validateConfig({ ...base, maxPages: null, maxBytes: 0 })).toThrow("engine.plan.limitZero");
  });
  it("el tope efectivo usa división entera como u64", () => {
    expect(effectiveMaxBytes({ ...base, maxBytes: 999 })).toBe(949);
    expect(effectiveMaxBytes(base)).toBeNull();
    expect(mulDiv(2 ** 50, 99, 100)).toBe(Number((BigInt(2 ** 50) * 99n) / 100n));
  });
  it("exceedsAlone usa el tope completo o el efectivo según la opción", () => {
    const w = { ...base, maxPages: null, maxBytes: 100 };
    expect(exceedsAlone(w, 1, 98)).toBe(false);
    expect(exceedsAlone({ ...w, exceedsIgnoresSlack: false }, 1, 98)).toBe(true);
    expect(exceedsAlone(base, 51, 0)).toBe(true);
  });
  it("overflows usa siempre el tope efectivo", () => {
    const w = { ...base, maxPages: null, maxBytes: 100 };
    expect(overflows(w, { pages: 0, bytes: 90 }, 1, 6)).toBe(true);
    expect(overflows(w, { pages: 0, bytes: 90 }, 1, 5)).toBe(false);
    expect(overflows(base, { pages: 49, bytes: 0 }, 2, 0)).toBe(true);
  });
  it("plannable: páginas > 0", () => {
    expect(plannable({ name: "a", pages: 3, size: 1 })).toBe(3);
    expect(plannable({ name: "a", pages: 0, size: 1 })).toBeNull();
  });
});
