// Tipos y reglas de cabida del port de `plan.rs` (configuración, validación, `exceeds_alone`, `overflows`). Sin React.

export interface PlanDoc {
  name: string;
  pages: number;
  size: number;
  /** Índice del documento de origen (las piezas de un partido comparten color). Lo asigna `expandSplits`. */
  src?: number;
  piece?: PlanPiece;
}

export interface PlanPiece {
  n: number;
  total: number;
  from: number;
  to: number;
  originalPages: number;
  originalSize: number;
}

export interface PlanConfig {
  maxPages: number | null;
  maxBytes: number | null;
  slackPercent: number;
  exceedsIgnoresSlack: boolean;
  splitOversized: boolean;
  fillLookahead: number;
}

export interface Advanced {
  doc: number;
  from: number;
}

export interface PlanLot {
  n: number;
  docs: number[];
  pages: number;
  estBytes: number;
  exceeds: boolean;
  advanced: Advanced[];
}

export type SealWhy = "nofit" | "before" | "big" | "last";

/** `acc`/`bytes`: lo que lleva el lote DESPUÉS de colocar (páginas y bytes estimados). `jump`: posición en la cola del adelantado. */
export interface PlaceEvent {
  t: "place";
  doc: number;
  lot: number;
  acc: number;
  bytes: number;
  jump?: number;
}

/** `acc`/`bytes`: lo que lleva el lote al sellarse; `doc`: el documento que lo provoca (no cabe / excede / es el grande). */
export interface SealEvent {
  t: "seal";
  lot: number;
  why: SealWhy;
  doc?: number;
  acc: number;
  bytes: number;
}

export type PlanEvent = PlaceEvent | SealEvent;

export interface PlanStats {
  lots: number;
  pages: number;
  fill: number;
  estBytes: number;
  low: number;
  exceeds: number;
  fillBefore: number | null;
  advanced: number;
}

export interface PlanResult {
  lots: PlanLot[];
  pending: number[];
  events: PlanEvent[];
  stats: PlanStats;
  /** Los documentos realmente planificados (con las piezas ya expandidas si se pidió partir). */
  docs: PlanDoc[];
}

export const MAX_LOOKAHEAD = 20;
export const MAX_PAGES_LIMIT = 1_000_000;
export const MAX_BYTES_LIMIT = 2 ** 50;

/** Producto y cociente enteros sin perder precisión (el equivalente a los `u128` del motor). */
export const mulDiv = (a: number, b: number, c: number): number => Number((BigInt(a) * BigInt(b)) / BigInt(c));

/** Las reglas de `PlanConfig::validate`, en el mismo orden: [se incumple, clave del motor]. */
const RULES: [(c: PlanConfig) => boolean, string][] = [
  [(c) => c.maxPages === null && c.maxBytes === null, "engine.plan.needLimit"],
  [(c) => c.maxPages === 0 || c.maxBytes === 0, "engine.plan.limitZero"],
  [(c) => c.maxPages !== null && c.maxPages > MAX_PAGES_LIMIT, "engine.plan.pagesTooBig"],
  [(c) => c.maxBytes !== null && c.maxBytes > MAX_BYTES_LIMIT, "engine.plan.bytesTooBig"],
  [(c) => c.slackPercent > 50, "engine.plan.slackTooBig"],
  [(c) => c.fillLookahead > MAX_LOOKAHEAD, "engine.plan.lookaheadTooBig"],
];

/** Valida igual que `PlanConfig::validate`; lanza con la clave del motor. */
export function validateConfig(cfg: PlanConfig): void {
  const broken = RULES.find(([fails]) => fails(cfg));
  if (broken) throw new Error(broken[1]);
}

/** Tope de peso efectivo: el límite reducido por la holgura (división entera, como `u64`). */
export function effectiveMaxBytes(cfg: PlanConfig): number | null {
  return cfg.maxBytes === null ? null : mulDiv(cfg.maxBytes, 100 - cfg.slackPercent, 100);
}

/** Páginas de un documento planificable; `null` = pendiente. */
export const plannable = (d: PlanDoc): number | null => (d.pages > 0 ? d.pages : null);

/** «Excede por sí solo»: contra el límite completo (spec §4.1) o, si se configuró, contra el reducido por la holgura. */
export function exceedsAlone(cfg: PlanConfig, pages: number, size: number): boolean {
  const exceedBytes = cfg.exceedsIgnoresSlack ? cfg.maxBytes : effectiveMaxBytes(cfg);
  return (cfg.maxPages !== null && pages > cfg.maxPages) || (exceedBytes !== null && size > exceedBytes);
}

/** No cabe en el lote en curso: usa el tope EFECTIVO (con holgura). */
export function overflows(cfg: PlanConfig, acc: { pages: number; bytes: number }, pages: number, size: number): boolean {
  const eff = effectiveMaxBytes(cfg);
  return (cfg.maxPages !== null && acc.pages + pages > cfg.maxPages) || (eff !== null && acc.bytes + size > eff);
}
