import { useEffect, useMemo, useState } from "react";
import { mergeableDocs, pageSizesOf, sizesKey, withoutOmitted, type PageSize } from "./pageSizes";
import type { DocInfo } from "./types";

/** Estado del cálculo de tamaños: sin documentos (o apagado), calculando, listo o con un fallo (la cifra se oculta). */
export type SizesState = { status: "idle" | "loading" | "error" } | { status: "ready"; sizes: PageSize[][] };

/** Cuántas lecturas van a la vez: cada una abre un PDF en el motor, así que no se lanzan cientos de golpe. */
const CONCURRENCY = 4;

/** Reparte `jobs` entre `CONCURRENCY` trabajadores y devuelve los resultados en el orden original. Se detiene si `alive()` es falso. */
async function pool<T>(jobs: (() => Promise<T>)[], alive: () => boolean): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (alive() && next < jobs.length) {
      const i = next++;
      out[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
  return out;
}

/**
 * Tamaños de todas las páginas de los documentos que se unirán, bajo demanda (`enabled`). Respuestas viejas se ignoran si cambió la
 * lista mientras tanto (carrera), y cada documento se pide una sola vez mientras no cambie su peso o fecha. No depende de las opciones
 * de normalización: cambiar tamaño o modo recalcula el recuento sin volver a leer nada.
 */
export function usePageSizes(docs: readonly DocInfo[], passwords: Record<string, string> | undefined, enabled: boolean): SizesState {
  const list = useMemo(() => (enabled ? mergeableDocs(docs) : []), [docs, enabled]);
  const key = list.map((d) => `${sizesKey(d)}|${(d.omitPages ?? []).join(",")}`).join("\n");
  const [done, setDone] = useState<{ key: string; state: SizesState } | null>(null);
  useEffect(() => {
    if (list.length === 0) return;
    let alive = true;
    const jobs = list.map((d) => async () => withoutOmitted(await pageSizesOf(d, passwords?.[d.path]), d.omitPages));
    pool(jobs, () => alive)
      .then((sizes) => alive && setDone({ key, state: { status: "ready", sizes } }))
      .catch(() => alive && setDone({ key, state: { status: "error" } }));
    return () => {
      alive = false;
    };
    // `passwords` solo se usa para abrir documentos ya desbloqueados: cambiarlas no cambia los tamaños.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (list.length === 0) return { status: "idle" };
  return done?.key === key ? done.state : { status: "loading" };
}
