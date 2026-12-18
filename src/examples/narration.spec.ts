import { describe, expect, it } from "vitest";
import { narrate, unitKey, type NarrationCtx } from "./narration";
import { applySuggestion, buildLabPlan, defaultData, SCENARIOS, type ScenarioId } from "./scenarios";

function ctxOf(id: ScenarioId, data = defaultData(id)) {
  const p = buildLabPlan(id, data);
  const ctx: NarrationCtx = { docs: p.docs, unit: p.unit, cap: p.cap, eff: p.eff };
  return { ctx, events: p.plan.events };
}

describe("narrate", () => {
  it("el paso 0 invita a reproducir", () => {
    expect(narrate(null, ctxOf("paginas").ctx)).toEqual({ key: "examples.say.intro", params: {} });
  });
  it("place: nombre, valor, lote y lo que lleva (A entra al lote 1: lleva 10 de 25)", () => {
    const { ctx, events } = ctxOf("paginas");
    expect(narrate(events[0]!, ctx)).toEqual({
      key: "examples.say.place",
      params: { lot: 1, unit: "pages", unitKey: "examples.unit.pages", cap: 25, acc: 10, name: "A", v: 10, count: 10 },
    });
  });
  it("nofit: documento que no cabe, lo acumulado y el tope efectivo (18 + 9 > 25)", () => {
    const { ctx, events } = ctxOf("paginas");
    const n = narrate(events[2]!, ctx);
    expect(n.key).toBe("examples.say.nofit");
    expect(n.params).toMatchObject({ name: "C", v: 9, acc: 18, eff: 25, lot: 1, count: 18 });
  });
  it("big: el documento que excede va solo; before: el lote anterior se cierra por él", () => {
    const { ctx, events } = ctxOf("paginas", { ...defaultData("paginas"), vals: [12, 60, 8] });
    const seals = events.filter((e) => e.t === "seal").map((e) => narrate(e, ctx));
    expect(seals.map((s) => s.key)).toEqual(["examples.say.before", "examples.say.big", "examples.say.last"]);
    expect(seals[0]!.params).toMatchObject({ name: "B", acc: 12, lot: 1 });
    expect(seals[1]!.params).toMatchObject({ name: "B", v: 60, cap: 25, lot: 2, count: 60 });
  });
  it("last: el resto del último lote", () => {
    const { ctx, events } = ctxOf("ultimo", applySuggestion(SCENARIOS.ultimo, defaultData("ultimo")));
    const last = narrate(events.at(-1)!, ctx);
    expect(last).toMatchObject({ key: "examples.say.last", params: { lot: 3, acc: 13, cap: 20, count: 13 } });
  });
  it("lastFull: si el último lote llega al tope no se dice que es «el resto»", () => {
    const { ctx, events } = ctxOf("paginas");
    expect(narrate(events.at(-1)!, ctx)).toMatchObject({ key: "examples.say.lastFull", params: { lot: 3, acc: 25, cap: 25 } });
  });
  it("adelantado: la frase `jump` se añade con count = documentos saltados", () => {
    const { ctx, events } = ctxOf("adelantar");
    const jumped = events.find((e) => e.t === "place" && e.jump)!;
    const n = narrate(jumped, ctx);
    expect(n.key).toBe("examples.say.place");
    expect(n.then).toEqual({ key: "examples.say.jump", params: { count: (jumped as { jump: number }).jump } });
    expect(narrate(events[0]!, ctx).then).toBeUndefined();
  });
  it("en MB los valores van en MB y el tope efectivo lleva la holgura", () => {
    const { ctx, events } = ctxOf("peso");
    const nofit = events.filter((e) => e.t === "seal").map((e) => narrate(e, ctx))[0]!;
    expect(nofit.params).toMatchObject({ unit: "mb", unitKey: "examples.unit.mb", name: "C", v: 5.5, cap: 12 });
    expect(nofit.params.eff).toBeCloseTo(11.4, 9);
    expect(nofit.params.acc).toBeCloseTo(10.3, 5);
  });
  it("las claves de unidad", () => {
    expect([unitKey("pages"), unitKey("mb")]).toEqual(["examples.unit.pages", "examples.unit.mb"]);
  });
  it("toda clave emitida existe en el catálogo y solo lleva parámetros primitivos", () => {
    const known = new Set(["intro", "place", "jump", "nofit", "before", "big", "last", "lastFull"].map((k) => `examples.say.${k}`));
    for (const id of ["paginas", "peso", "adelantar", "grande", "ultimo"] as const) {
      const { ctx, events } = ctxOf(id);
      for (const n of [narrate(null, ctx), ...events.map((e) => narrate(e, ctx))]) {
        expect(known.has(n.key)).toBe(true);
        expect(Object.values(n.params).every((v) => typeof v === "string" || typeof v === "number")).toBe(true);
      }
    }
  });
});
