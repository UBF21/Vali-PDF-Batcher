// Port puro (sin React) de `src-tauri/src/plan.rs` para el laboratorio de ejemplos: secuencial, «optimizar relleno» (lookahead),
// `fill_before` y planificación con `expand_splits`. Además de los lotes produce los EVENTOS que alimentan la animación y la
// narración (`place` / `seal`). La prueba de paridad exige las mismas decisiones que el motor.
// Sin omisión de páginas ni estados de documento: en el laboratorio todo documento es `Ok` y las páginas efectivas son las suyas
// (una página 0 equivale a «pendiente» y queda fuera de los lotes).
import { expandSplits } from "./planSplit";
import {
  exceedsAlone,
  overflows,
  plannable,
  validateConfig,
  type PlanConfig,
  type PlanDoc,
  type PlanLot,
  type PlanResult,
  type PlanStats,
  type SealWhy,
  type Advanced,
} from "./planTypes";

export * from "./planTypes";
export { expandSplits };

interface Run {
  lots: PlanLot[];
  events: PlanResult["events"];
  acc: { docs: number[]; pages: number; bytes: number };
  advanced: Advanced[];
}

/** Lo constante de una pasada: documentos, configuración, `k` y la posición original (desde 1) de cada documento. */
interface Ctx {
  docs: PlanDoc[];
  cfg: PlanConfig;
  k: number;
  pos: number[];
}

type Partial3 = Pick<PlanResult, "lots" | "pending" | "events">;

const newRun = (): Run => ({ lots: [], events: [], acc: { docs: [], pages: 0, bytes: 0 }, advanced: [] });

/** Sella el lote en curso (si tiene algo) y anota el evento `seal`; `doc` es el documento que lo provoca. */
function seal(run: Run, why: SealWhy, doc?: number): void {
  const { acc } = run;
  if (acc.docs.length === 0) return;
  const lot = run.lots.length + 1;
  run.events.push({ t: "seal", lot, why, ...(doc === undefined ? {} : { doc }), acc: acc.pages, bytes: acc.bytes });
  run.lots.push({ n: lot, docs: acc.docs, pages: acc.pages, estBytes: acc.bytes, exceeds: why === "big", advanced: run.advanced });
  run.acc = { docs: [], pages: 0, bytes: 0 };
  run.advanced = [];
}

/** Coloca el documento `i` en el lote en curso y anota el evento `place`. */
function place(run: Run, docs: PlanDoc[], i: number, jump?: number): void {
  const d = docs[i]!;
  const { acc } = run;
  acc.docs.push(i);
  acc.pages += d.pages;
  acc.bytes += d.size;
  run.events.push({ t: "place", doc: i, lot: run.lots.length + 1, acc: acc.pages, bytes: acc.bytes, ...(jump ? { jump } : {}) });
}

/** Un documento que excede por sí solo: cierra el lote en curso (`before`) y va solo en el suyo (`big`). */
function placeAlone(run: Run, docs: PlanDoc[], i: number): void {
  seal(run, "before", i);
  place(run, docs, i);
  seal(run, "big", i);
}

/** La regla secuencial de la spec §4.1: si no cabe, se cierra el lote y el documento abre el siguiente. */
export function planSequential(docs: PlanDoc[], cfg: PlanConfig): Partial3 {
  const run = newRun();
  const pending: number[] = [];
  docs.forEach((d, i) => {
    if (plannable(d) === null) {
      pending.push(i);
    } else if (exceedsAlone(cfg, d.pages, d.size)) {
      placeAlone(run, docs, i);
    } else {
      if (overflows(cfg, run.acc, d.pages, d.size)) seal(run, "nofit", i);
      place(run, docs, i);
    }
  });
  seal(run, "last");
  return { lots: run.lots, pending, events: run.events };
}

/** Entre los `k` siguientes al frente, el primero que quepa (nunca uno que exceda por sí solo); `-1` si ninguno. */
function findAhead(ctx: Ctx, run: Run, queue: number[]): number {
  const top = Math.min(ctx.k, Math.max(queue.length - 1, 0));
  for (let j = 1; j <= top; j++) {
    const c = ctx.docs[queue[j]!]!;
    if (!exceedsAlone(ctx.cfg, c.pages, c.size) && !overflows(ctx.cfg, run.acc, c.pages, c.size)) return j;
  }
  return -1;
}

/** Un paso del lookahead sobre el frente de la cola. */
function stepFront(ctx: Ctx, run: Run, queue: number[]): void {
  const front = queue[0]!;
  const d = ctx.docs[front]!;
  if (exceedsAlone(ctx.cfg, d.pages, d.size)) {
    queue.shift();
    placeAlone(run, ctx.docs, front);
  } else if (run.acc.docs.length === 0 || !overflows(ctx.cfg, run.acc, d.pages, d.size)) {
    queue.shift();
    place(run, ctx.docs, front);
  } else {
    const j = findAhead(ctx, run, queue);
    if (j < 0) return seal(run, "nofit", front);
    const c = queue.splice(j, 1)[0]!;
    run.advanced.push({ doc: c, from: ctx.pos[c]! });
    place(run, ctx.docs, c, j);
  }
}

/** «Optimizar relleno» (spec A §2.2): se mira hasta `k` documentos más adelante y se adelanta el PRIMERO que quepa. */
export function planLookahead(docs: PlanDoc[], cfg: PlanConfig, k: number): Partial3 {
  const run = newRun();
  const pending: number[] = [];
  const queue: number[] = [];
  const pos: number[] = new Array<number>(docs.length).fill(0);
  docs.forEach((d, i) => {
    if (plannable(d) === null) return void pending.push(i);
    queue.push(i);
    pos[i] = queue.length;
  });
  const ctx: Ctx = { docs, cfg, k, pos };
  while (queue.length > 0) stepFront(ctx, run, queue);
  seal(run, "last");
  return { lots: run.lots, pending, events: run.events };
}

/** Aprovechamiento: páginas totales / (lotes × tope de páginas); 0 sin tope de páginas o sin lotes. */
export function fillOf(lots: PlanLot[], maxPages: number | null): number {
  const pages = lots.reduce((a, l) => a + l.pages, 0);
  return maxPages !== null && lots.length > 0 ? pages / (lots.length * maxPages) : 0;
}

/** Aprovechamiento del plan sin optimizar (la «mejora»): solo existe con lookahead y tope de páginas. */
export function fillBefore(docs: PlanDoc[], cfg: PlanConfig): number | null {
  if (cfg.fillLookahead === 0 || cfg.maxPages === null) return null;
  return fillOf(planSequential(docs, cfg).lots, cfg.maxPages);
}

function statsOf(docs: PlanDoc[], cfg: PlanConfig, lots: PlanLot[]): PlanStats {
  const max = cfg.maxPages;
  return {
    lots: lots.length,
    pages: lots.reduce((a, l) => a + l.pages, 0),
    fill: fillOf(lots, max),
    estBytes: lots.reduce((a, l) => a + l.estBytes, 0),
    low: lots.filter((l) => !l.exceeds && max !== null && l.pages * 100 < 60 * max).length,
    exceeds: lots.filter((l) => l.exceeds).length,
    fillBefore: fillBefore(docs, cfg),
    advanced: lots.reduce((a, l) => a + l.advanced.length, 0),
  };
}

/** Planifica SIN partir documentos (como `plan_lots`): lotes, pendientes, eventos y estadísticas. */
export function planLots(docs: PlanDoc[], cfg: PlanConfig): PlanResult {
  validateConfig(cfg);
  const part = cfg.fillLookahead > 0 ? planLookahead(docs, cfg, cfg.fillLookahead) : planSequential(docs, cfg);
  return { ...part, stats: statsOf(docs, cfg, part.lots), docs };
}

/** Lo que el motor hace al planificar con «dividir» activo: `expand_splits` y luego `plan_lots`. */
export function planExpanded(docs: PlanDoc[], cfg: PlanConfig): PlanResult {
  validateConfig(cfg);
  // Sin partir, `expandSplits` solo anota el origen (`src`) de cada documento: con partir, además, sustituye los que exceden.
  return planLots(cfg.splitOversized ? expandSplits(docs, cfg) : docs.map((d, i) => ({ ...d, src: d.src ?? i })), cfg);
}
