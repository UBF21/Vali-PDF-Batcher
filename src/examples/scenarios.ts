// Los 5 escenarios del laboratorio (spec §5.1): datos por defecto, topes, atajos, unidades, rangos de edición, «Prueba esto» y el
// generador aleatorio con semilla. Todo puro; `buildLabPlan` convierte los datos en documentos y llama al modelo del motor.
import { MIB, type LabUnit } from "./events";
import { planExpanded, type PlanConfig, type PlanDoc, type PlanResult } from "./planModel";

export type ScenarioId = "paginas" | "peso" | "adelantar" | "grande" | "ultimo";

/** «Prueba esto»: qué cambia al pulsarla. */
export type Suggestion = { cap: number } | { look: false } | { doc: number; value: number };

export interface ScenarioDef {
  id: ScenarioId;
  unit: LabUnit;
  cap: number;
  vals: readonly number[];
  /** Holgura (%) del tope de peso; 0 en los escenarios por páginas. */
  slackPercent: number;
  /** Parte los documentos que exceden (solo «Documento grande»). */
  split: boolean;
  /** Tiene el interruptor «Adelantar» (k = 3). */
  lookahead: boolean;
  presets: readonly [number, number, number];
  /** Paso de un documento (±1 pág., ±0,5 MB) y de un tope (±5 pág., ±1 MB). */
  valStep: number;
  capStep: number;
  suggestion: Suggestion;
}

/** Lo editable de una pestaña durante la sesión. */
export interface ScenarioData {
  cap: number;
  vals: number[];
  /** Estado del interruptor «Adelantar» (solo cuenta en el escenario con `lookahead`). */
  look: boolean;
}

/** Un documento del laboratorio: valor en la unidad visible, color de origen (`src`) y lo que ve el motor. */
export interface LabDoc {
  name: string;
  v: number;
  src: number;
  pages: number;
  size: number;
}

export interface LabPlan {
  docs: LabDoc[];
  plan: PlanResult;
  unit: LabUnit;
  cap: number;
  /** Tope efectivo en la unidad visible (tope × (1 − holgura)). */
  eff: number;
}

export const SCENARIO_ORDER: readonly ScenarioId[] = ["paginas", "peso", "adelantar", "grande", "ultimo"];
export const MIN_DOCS = 1;
export const MAX_DOCS = 8;
export const MAX_VALUE = 999;
export const LOOKAHEAD_K = 3;
export const RANDOM_COUNT = 6;

const pages = { unit: "pages", slackPercent: 0, split: false, lookahead: false, valStep: 1, capStep: 5 } as const;

export const SCENARIOS: Record<ScenarioId, ScenarioDef> = {
  paginas: { ...pages, id: "paginas", cap: 25, vals: [10, 8, 9, 3, 20, 5], presets: [15, 25, 50], suggestion: { cap: 30 } },
  peso: { id: "peso", unit: "mb", cap: 12, vals: [6.2, 4.1, 5.5, 1.8, 9.4, 2.7], slackPercent: 5, split: false, lookahead: false, presets: [6, 12, 24], valStep: 0.5, capStep: 1, suggestion: { cap: 8 } },
  adelantar: { ...pages, id: "adelantar", cap: 50, vals: [30, 22, 18, 12, 25, 8, 15], lookahead: true, presets: [30, 50, 75], suggestion: { look: false } },
  grande: { ...pages, id: "grande", cap: 25, vals: [12, 60, 8], split: true, presets: [20, 25, 30], suggestion: { doc: 1, value: 90 } },
  ultimo: { ...pages, id: "ultimo", cap: 25, vals: [9, 7, 8, 6, 10, 3], presets: [15, 20, 25], suggestion: { cap: 20 } },
};

/** Los datos de partida de una pestaña (copias nuevas: nada se comparte con la definición). */
export const defaultData = (id: ScenarioId): ScenarioData => ({ cap: SCENARIOS[id].cap, vals: [...SCENARIOS[id].vals], look: true });

/** Nombre de documento: A…Z y luego AA, AB… (nunca se traduce). */
export const docName = (i: number): string => (i < 26 ? "" : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));

/** Redondea al paso y quita el ruido de coma flotante (6,2 + 0,5 = 6,7 y no 6,699999). */
export const roundTo = (v: number, step: number): number => Math.round(Math.round(v / step) * step * 100) / 100;

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
export const minCap = (def: ScenarioDef): number => def.capStep * 2;

/** Lo que se puede teclear: enteros en páginas y décimas en MB (6,2 + 0,5 = 6,7); el mínimo es un paso. */
const precision = (def: ScenarioDef): number => (def.unit === "pages" ? 1 : 0.1);
export const clampVal = (def: ScenarioDef, v: number): number => roundTo(clamp(v, def.valStep, MAX_VALUE), precision(def));
export const clampCap = (def: ScenarioDef, v: number): number => roundTo(clamp(v, minCap(def), MAX_VALUE), precision(def));

/** Valor generado (añadir / aleatorio): múltiplo del paso, como el boceto. */
const generated = (def: ScenarioDef, v: number): number => clampVal(def, roundTo(v, def.valStep));

/** Cambia el tope un paso (±5 pág. / ±1 MB, mínimo 2 pasos). */
export const stepCap = (def: ScenarioDef, d: ScenarioData, dir: 1 | -1): ScenarioData => ({ ...d, cap: clampCap(def, d.cap + dir * def.capStep) });

/** Fija el tope a un valor (atajos), acotado a los límites. */
export const setCap = (def: ScenarioDef, d: ScenarioData, cap: number): ScenarioData => ({ ...d, cap: clampCap(def, cap) });

/** Fija el valor del documento `i` (acotado y redondeado al paso). */
export function setVal(def: ScenarioDef, d: ScenarioData, i: number, v: number): ScenarioData {
  if (i < 0 || i >= d.vals.length) return d;
  return { ...d, vals: d.vals.map((x, j) => (j === i ? clampVal(def, v) : x)) };
}

/** Cambia el valor del documento `i` un paso (±1 pág. / ±0,5 MB). */
export const stepVal = (def: ScenarioDef, d: ScenarioData, i: number, dir: 1 | -1): ScenarioData => setVal(def, d, i, (d.vals[i] ?? 0) + dir * def.valStep);

/** «+ Añadir»: un documento de ≈ 30 % del tope; sin efecto con 8. */
export function addDoc(def: ScenarioDef, d: ScenarioData): ScenarioData {
  if (d.vals.length >= MAX_DOCS) return d;
  return { ...d, vals: [...d.vals, generated(def, d.cap * 0.3)] };
}

/** «Quitar»: elimina el documento `i`; sin efecto si solo queda 1. */
export function removeDoc(d: ScenarioData, i: number): ScenarioData {
  if (d.vals.length <= MIN_DOCS || i < 0 || i >= d.vals.length) return d;
  return { ...d, vals: d.vals.filter((_, j) => j !== i) };
}

/** El mismo generador congruencial del boceto: determinista a partir de la semilla (la semilla visible sube de 1 en 1). */
export function seededRandom(seed: number): () => number {
  let s = 7 + seed * 13;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

/** «Aleatorio»: 6 documentos entre el 10 % y el 80 % del tope, siempre los mismos para la misma semilla y tope. */
export function randomDocs(def: ScenarioDef, d: ScenarioData, seed: number): ScenarioData {
  const rnd = seededRandom(seed);
  return { ...d, vals: Array.from({ length: RANDOM_COUNT }, () => generated(def, d.cap * (0.1 + rnd() * 0.7))) };
}

/** «Prueba esto»: aplica la sugerencia de la pestaña sobre los datos actuales. */
export function applySuggestion(def: ScenarioDef, d: ScenarioData): ScenarioData {
  const s = def.suggestion;
  if ("cap" in s) return setCap(def, d, s.cap);
  if ("look" in s) return { ...d, look: s.look };
  return setVal(def, d, s.doc, s.value);
}

/** Bytes de un tamaño en MB del laboratorio: `floor(MB × 10 × 1 048 576 / 10)` (la misma conversión que el archivo de paridad). */
export const toBytes = (mb: number): number => Math.floor((Math.round(mb * 10) * MIB) / 10);

/** Valor visible de un documento del motor en la unidad del laboratorio. */
export const labValue = (d: { pages: number; size: number }, unit: LabUnit): number => (unit === "pages" ? d.pages : d.size / MIB);

const toPlanDoc = (def: ScenarioDef, v: number, i: number): PlanDoc =>
  def.unit === "pages" ? { name: docName(i), pages: v, size: 0 } : { name: docName(i), pages: 1, size: toBytes(v) };

/** La configuración del motor equivalente a un escenario: tope de páginas o de peso, holgura, partir y `k`. */
export function labConfig(def: ScenarioDef, d: ScenarioData): PlanConfig {
  const pagesMode = def.unit === "pages";
  return {
    maxPages: pagesMode ? d.cap : null,
    maxBytes: pagesMode ? null : toBytes(d.cap),
    slackPercent: def.slackPercent,
    exceedsIgnoresSlack: true,
    splitOversized: def.split,
    fillLookahead: def.lookahead && d.look ? LOOKAHEAD_K : 0,
  };
}

/** Datos -> documentos (con las piezas ya partidas) -> eventos del motor. */
export function buildLabPlan(id: ScenarioId, d: ScenarioData): LabPlan {
  const def = SCENARIOS[id];
  const plan = planExpanded(d.vals.map((v, i) => toPlanDoc(def, v, i)), labConfig(def, d));
  // Un documento sin partir conserva el valor exacto que tecleó la persona (sin el ruido de pasar por bytes).
  const docs = plan.docs.map((p) => ({ name: p.name, v: p.piece ? labValue(p, def.unit) : (d.vals[p.src ?? 0] ?? 0), src: p.src ?? 0, pages: p.pages, size: p.size }));
  return { docs, plan, unit: def.unit, cap: d.cap, eff: (d.cap * (100 - def.slackPercent)) / 100 };
}
