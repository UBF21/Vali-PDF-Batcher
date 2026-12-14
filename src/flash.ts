import { useEffect, useRef, useState } from "react";
import { docKey } from "./lots";
import type { DocInfo, Plan } from "./types";

/** Cuánto dura el destello de un lote que cambió (spec §4.5). */
export const FLASH_MS = 1000;

/** Firma de cada lote: sus documentos, en orden. */
export function lotSignatures(docs: DocInfo[], plan: Plan): Map<number, string> {
  return new Map(plan.lots.map((l) => [l.n, l.docs.map((i) => docs[i] ? docKey(docs[i]) : "").join("\n")]));
}

/** Lotes de `next` nuevos o con otros documentos (o en otro orden) que en `prev`. Sin plan anterior no hay destello. */
export function changedLots(prev: Map<number, string> | null, next: Map<number, string>): number[] {
  if (!prev || prev.size === 0) return [];
  return [...next].filter(([n, sig]) => prev.get(n) !== sig).map(([n]) => n);
}

const NONE: ReadonlySet<number> = new Set();

/**
 * Números de los lotes que acaban de cambiar al recalcularse el plan: se mantienen 1 s y se vacían (spec §4.5).
 * El primer plan tras cargar documentos no destella; un recálculo que deja todo igual, tampoco.
 */
export function useLotFlash(docs: DocInfo[], plan: Plan | null): ReadonlySet<number> {
  const prev = useRef<Map<number, string> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [flash, setFlash] = useState<ReadonlySet<number>>(NONE);
  useEffect(() => {
    if (!plan) {
      prev.current = null;
      clearTimeout(timer.current);
      setFlash(NONE);
      return;
    }
    const next = lotSignatures(docs, plan);
    const changed = changedLots(prev.current, next);
    prev.current = next;
    if (changed.length === 0) return;
    clearTimeout(timer.current);
    setFlash(new Set(changed));
    timer.current = setTimeout(() => setFlash(NONE), FLASH_MS);
  }, [docs, plan]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return flash;
}
