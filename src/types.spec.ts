import { describe, expect, expectTypeOf, it } from "vitest";
import type { Plan, PlanStats } from "./types";

describe("contrato del plan con el motor", () => {
  it("la estimación de tiempo es opcional: un plan guardado por una versión anterior sigue siendo válido", () => {
    const old: PlanStats = { lots: 1, pages: 3, fill: 0, estBytes: 10, low: 0, exceeds: 0 };
    const plan: Plan = { lots: [], pending: [], stats: old };
    expect(plan.stats.estSeconds).toBeUndefined();
    expectTypeOf<PlanStats["estSeconds"]>().toEqualTypeOf<number | undefined>();
  });
});
