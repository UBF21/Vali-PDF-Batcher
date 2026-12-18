import i18next from "i18next";
import { describe, expect, it } from "vitest";
import { narrate, type NarrationCtx } from "./narration";
import { narrationText } from "./narrationText";
import { buildLabPlan, defaultData, type ScenarioId } from "./scenarios";


function say(id: ScenarioId, i: number | null, data = defaultData(id)): string {
  const p = buildLabPlan(id, data);
  const ctx: NarrationCtx = { docs: p.docs, unit: p.unit, cap: p.cap, eff: p.eff };
  return narrationText(i18next.t, narrate(i === null ? null : p.plan.events[i]!, ctx));
}

describe("narrationText", () => {
  it("el paso 0 invita a reproducir", () => {
    expect(say("paginas", null)).toContain("Pulsa Reproducir");
  });
  it("place: nombre, valor con su unidad, lote y lo que lleva", () => {
    expect(say("paginas", 0)).toBe("A (10 pág.) entra al lote 1: lleva 10 de 25.");
  });
  it("nofit: la suma que no cabe", () => {
    expect(say("paginas", 2)).toContain("C (9) no cabe: 18 + 9 > 25. Se cierra el lote 1 con 18 y C abre el siguiente.");
  });
  it("last: el resto del último lote", () => {
    const data = { ...defaultData("ultimo"), vals: [20, 9] };
    const last = buildLabPlan("ultimo", data).plan.events.length - 1;
    expect(say("ultimo", last, data)).toBe("Último lote 2 (solo quedan 9 pág.): no llega al tope de 25 y es lo normal, es el resto.");
  });
  it("big y adelantado: la frase del salto se añade a continuación", () => {
    const data = { ...defaultData("paginas"), vals: [12, 60, 8] };
    const big = buildLabPlan("paginas", data).plan.events.findIndex((e) => e.t === "seal" && e.why === "big");
    expect(say("paginas", big, data)).toBe("B (60 pág.) excede el tope de 25: va solo en el lote 2 y se marca «Excede».");
    const jumped = buildLabPlan("adelantar", defaultData("adelantar")).plan.events.findIndex((e) => e.t === "place" && e.jump);
    expect(say("adelantar", jumped)).toMatch(/Adelantado: se salta \d+ documentos? porque/);
  });
});
