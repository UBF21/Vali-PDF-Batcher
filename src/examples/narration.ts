// Narración: cada evento -> `{key, params}` para i18next. Sin texto traducido: solo claves y parámetros (los números van crudos;
// el formateo regional —coma decimal en es para MB— lo hace la interpolación `{{v, number}}`). Puro, sin React.
import { eventAcc, type LabUnit } from "./events";
import type { PlanEvent } from "./planModel";
import type { LabDoc } from "./scenarios";

export type NarrationKey =
  | "examples.say.intro"
  | "examples.say.place"
  | "examples.say.jump"
  | "examples.say.nofit"
  | "examples.say.before"
  | "examples.say.big"
  | "examples.say.last"
  | "examples.say.lastFull";

export type NarrationParams = Record<string, string | number>;

export interface Narration {
  key: NarrationKey;
  params: NarrationParams;
  /** Frase añadida a continuación (el adelantado de un `place`). */
  then?: Narration;
}

export interface NarrationCtx {
  docs: LabDoc[];
  unit: LabUnit;
  /** Tope visible y efectivo (con holgura), en la unidad del laboratorio. */
  cap: number;
  eff: number;
}

/** Clave de la unidad para `t(unitKey, {count})`: «pág.» / «MB». */
export const unitKey = (unit: LabUnit): "examples.unit.pages" | "examples.unit.mb" => (unit === "pages" ? "examples.unit.pages" : "examples.unit.mb");

const base = (ctx: NarrationCtx, e: PlanEvent): NarrationParams => ({
  lot: e.lot,
  unit: ctx.unit,
  unitKey: unitKey(ctx.unit),
  cap: ctx.cap,
  acc: eventAcc(e, ctx.unit),
});

function placeSay(ctx: NarrationCtx, e: Extract<PlanEvent, { t: "place" }>): Narration {
  const d = ctx.docs[e.doc]!;
  const say: Narration = { key: "examples.say.place", params: { ...base(ctx, e), name: d.name, v: d.v, count: d.v } };
  return e.jump ? { ...say, then: { key: "examples.say.jump", params: { count: e.jump } } } : say;
}

/** Con `nofit` el lote lleva `acc` y el documento que no cabe suma `v`: «18 + 9 > 25». */
function sealSay(ctx: NarrationCtx, e: Extract<PlanEvent, { t: "seal" }>): Narration {
  const d = e.doc === undefined ? undefined : ctx.docs[e.doc];
  const params: NarrationParams = { ...base(ctx, e), count: eventAcc(e, ctx.unit), eff: ctx.eff, ...(d ? { name: d.name, v: d.v } : {}) };
  const keys = { nofit: "examples.say.nofit", before: "examples.say.before", big: "examples.say.big", last: "examples.say.last" } as const;
  // El último lote solo es «el resto» si no llega al tope (efectivo); si lo llena, la frase es otra.
  const full = e.why === "last" && eventAcc(e, ctx.unit) >= ctx.eff;
  return { key: full ? "examples.say.lastFull" : keys[e.why], params: e.why === "big" && d ? { ...params, count: d.v } : params };
}

/** El texto del paso: `null` es el paso 0 (invitación); el resto se deriva SOLO del evento. */
export function narrate(e: PlanEvent | null, ctx: NarrationCtx): Narration {
  if (e === null) return { key: "examples.say.intro", params: {} };
  return e.t === "place" ? placeSay(ctx, e) : sealSay(ctx, e);
}
