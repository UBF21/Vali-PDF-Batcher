// Del elemento sobre el que se hizo clic derecho al objetivo del menú (spec 2 §2.1). La lista (o la rejilla) marca cada cosa con un
// atributo: `data-row` + `data-path` (documento), `data-lot-cut` (lote) y `data-pending-header` (encabezado de pendientes).
import type { MenuCtx, MenuDoc, MenuTarget } from "./menuModel";
import { docKey } from "../lots";
import type { DocInfo, Plan } from "../types";

export const ROW_SELECTOR = "[data-row],[data-lot-cut],[data-pending-header]";

/** Dónde está cada documento del plan: su número de lote, o null si está pendiente. */
export function lotIndex(docs: DocInfo[], plan: Plan): Map<string, number | null> {
  const m = new Map<string, number | null>();
  for (const lot of plan.lots) for (const i of lot.docs) if (docs[i]) m.set(docs[i].path, lot.n);
  for (const i of plan.pending) if (docs[i]) m.set(docs[i].path, null);
  return m;
}

const toMenuDoc = (d: DocInfo, lot: number | null): MenuDoc => ({ path: d.path, name: d.name, status: d.status, lot, ...(d.piece ? { piece: true } : {}) });

/** Primero y último documento de todos los lotes (para deshabilitar Subir y Bajar en los extremos). */
export function edgeOf(path: string, docs: DocInfo[], plan: Plan): MenuCtx["edge"] {
  // Las piezas de un documento son contiguas: para subir y bajar cuenta el documento, no cada pieza.
  const order = plan.lots.flatMap((l) => l.docs.map((i) => docs[i]?.path)).filter((p, k, all) => p !== all[k - 1]);
  const at = order.indexOf(path);
  if (at < 0) return null;
  if (order.length === 1) return "only";
  return at === 0 ? "first" : at === order.length - 1 ? "last" : null;
}

type DocOf = (path: string) => MenuDoc | null;

function docTarget(el: HTMLElement, docOf: DocOf, selected: ReadonlySet<string>): MenuTarget | null {
  const doc = docOf(el.dataset.path ?? "");
  if (!doc) return null;
  const many = selected.has(doc.path) && selected.size > 1 ? [...selected].flatMap((p) => docOf(p) ?? []) : [];
  return { kind: doc.lot === null ? "pending" : "doc", doc, many };
}

function lotTarget(n: number, docs: DocInfo[], plan: Plan): MenuTarget | null {
  const lot = plan.lots.find((l) => l.n === n);
  // Un documento dividido con varias piezas en el lote cuenta una vez (la selección y «quitar» son por documento).
  const seen = new Set<string>();
  const unique = (d: DocInfo) => !seen.has(d.path) && (seen.add(d.path), true);
  return lot ? { kind: "lot", lot: n, docs: lot.docs.flatMap((i) => (docs[i] && unique(docs[i]) ? [toMenuDoc(docs[i], n)] : [])) } : null;
}

/**
 * El objetivo del menú para un clic en `from`. Un documento marcado dentro de una selección de varios abre el menú del CONJUNTO; uno
 * no marcado abre el suyo (la selección no se toca). Devuelve null si el clic no cae en nada con menú.
 */
export function resolveTarget(from: EventTarget | null, docs: DocInfo[], plan: Plan, selected: ReadonlySet<string>): MenuTarget | null {
  const el = from instanceof Element ? from.closest<HTMLElement>(ROW_SELECTOR) : null;
  if (!el) return null;
  const where = lotIndex(docs, plan);
  // La fila clicada se identifica por su clave (una pieza no es otra pieza del mismo original); la selección, por ruta.
  const byKey = new Map(docs.map((d) => [docKey(d), d]));
  const byPath = new Map(docs.map((d) => [d.path, d]));
  const docOf: DocOf = (p) => {
    const d = byKey.get(p) ?? byPath.get(p);
    return d ? toMenuDoc(d, where.get(d.path) ?? null) : null;
  };
  if (el.dataset.row !== undefined) return docTarget(el, docOf, selected);
  if (el.dataset.lotCut !== undefined) return lotTarget(Number(el.dataset.lotCut), docs, plan);
  return { kind: "pendingHeader", docs: plan.pending.flatMap((i) => (docs[i] ? [toMenuDoc(docs[i], null)] : [])) };
}
