import i18next from "i18next";
import type { Conflict, DocStatus, Layout, OrderKey, OriginalsMode } from "./types";

/** "1 lote" / "3 lotes". */
export const lotsLabel = (n: number): string => `${n} ${n === 1 ? "lote" : "lotes"}`;
export const pendingLabel = (n: number): string => `${n} ${n === 1 ? "pendiente" : "pendientes"}`;

/** Etiqueta del botón de inicio; neutra si no hay lotes. */
export const startLabel = (n: number): string => (n > 0 ? `Unir ${lotsLabel(n)}` : "Unir");

export const selectedLabel = (n: number): string => `${n} ${n === 1 ? "seleccionado" : "seleccionados"}`;

const LEFT_OUT_KEY = {
  ok: "engine.report.reason.pending",
  needsPassword: "engine.report.reason.protected",
  wrongPassword: "engine.report.reason.protected",
  corrupt: "engine.report.reason.corrupt",
  unreadable: "engine.report.reason.unreadable",
  zeroPages: "engine.report.reason.zeroPages",
  cloudOnly: "engine.report.reason.cloudOnly",
} as const satisfies Record<DocStatus, string>;
/** Motivo por el que un pendiente quedó fuera de la unión. */
export const leftOutReason = (s: DocStatus): string => i18next.t(LEFT_OUT_KEY[s]);

/** Opciones de los desplegables del panel de reglas (y los nombres con que un perfil las resume). */
export const ORDER_OPTIONS = [
  ["natural", "Natural (doc2 antes que doc10)"],
  ["name", "Alfabético"],
  ["modified", "Fecha de modificación"],
  ["created", "Fecha de creación"],
  ["size", "Tamaño"],
  ["pages", "Páginas"],
  ["manual", "Manual (subir y bajar cada fila)"],
] as const satisfies readonly (readonly [OrderKey, string])[];

export const ORIGINALS_OPTIONS = [
  ["keep", "Dejarlos donde están"],
  ["copy", "Copiarlos a una carpeta"],
  ["move", "Moverlos a una carpeta"],
] as const satisfies readonly (readonly [OriginalsMode, string])[];

export const LAYOUT_OPTIONS = [
  ["flat", "Todos en una carpeta"],
  ["subfolder", "Subcarpeta por lote"],
] as const satisfies readonly (readonly [Layout, string])[];

export const CONFLICT_OPTIONS = [
  ["rename", "Renombrar con sufijo"],
  ["skip", "Omitir"],
  ["overwrite", "Sobrescribir"],
] as const satisfies readonly (readonly [Conflict, string])[];
