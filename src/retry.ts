import type { EncryptSecret } from "./lots";
import type { AutoReports, Finished, LotResult, MergeRequest, PostProcess } from "./types";

/** Reintentos manuales de lotes fallidos que se permiten por corrida (spec I §3.4). El motor rechaza el sexto. */
export const MAX_RETRIES = 5;

/**
 * Lo que hace falta para repetir una corrida: su petición SIN claves de cifrado (si el lote iba cifrado, la clave se vuelve a pedir),
 * su identidad y el reloj con el que el motor nombró los lotes. Solo vive en memoria: nunca se guarda en disco.
 */
export interface LastRun {
  request: MergeRequest;
  runId: string;
  /** Reloj de la corrida original (RFC 3339), tal como lo informó el motor; vacío si aún no terminó. */
  stamp: string;
}

/** La misma petición sin ninguna clave de cifrado de salida: se quedan los permisos, no `user` ni `owner`. */
export function withoutSecrets(request: MergeRequest): MergeRequest {
  const enc = request.post?.encrypt;
  if (!enc) return request;
  const { user: _user, owner: _owner, ...flags } = enc;
  return { ...request, post: { ...request.post, encrypt: flags } };
}

/** ¿Hay que volver a pedir la clave para repetir esta corrida? */
export const needsSecret = (last: LastRun): boolean => last.request.post?.encrypt !== undefined;

/** ¿Trae la clave que el cifrado necesita (al menos una)? */
export const hasSecret = (secret?: EncryptSecret): boolean => !!(secret?.user || secret?.owner);

/**
 * Lotes (por número) que se pueden reintentar: todos sus resultados fallaron y traen documentos. Uno cuyo re-corte por peso ya selló
 * alguna parte no se reintenta entero (duplicaría lo sellado), y los omitidos o sellados, tampoco.
 */
export function retryableLots(results: LotResult[]): number[] {
  const byLot = new Map<number, LotResult[]>();
  for (const r of results) byLot.set(r.n, [...(byLot.get(r.n) ?? []), r]);
  return [...byLot].filter(([, rs]) => rs.every((r) => r.status === "failed" && (r.docs?.length ?? 0) > 0)).map(([n]) => n).sort((a, b) => a - b);
}

/** Pasos de la petición original con las claves de ahora (si las había): jamás se leen de otro sitio. */
function postWith(post: PostProcess | undefined, secret?: EncryptSecret): PostProcess | undefined {
  if (!post?.encrypt) return post;
  const encrypt = { ...post.encrypt, ...(secret?.user ? { user: secret.user } : {}), ...(secret?.owner ? { owner: secret.owner } : {}) };
  return { ...post, encrypt };
}

/**
 * La petición del intento `attempt`: solo los lotes `lots`, con su misma identidad (número y total del plan original), las mismas
 * reglas y documentos que la corrida original (no la lista actual) y, como pendientes, ninguno (ya constan en el reporte original).
 */
export function buildRetryRequest(last: LastRun, lots: number[], attempt: number, runId: string, secret?: EncryptSecret): MergeRequest {
  const keep = new Set(lots);
  const { request } = last;
  const post = postWith(request.post, secret);
  const { post: _post, ...rest } = request;
  return {
    ...rest,
    lots: request.lots.filter((l) => keep.has(l.n)),
    runId,
    ...(post ? { post } : {}),
    extras: {
      ...request.extras,
      leftOut: [],
      exceeds: request.extras.exceeds.filter((n) => keep.has(n)),
      retry: { of: last.runId, attempt, totalLots: request.lots.length, stamp: last.stamp },
    },
  };
}

function mergeReports(a?: AutoReports | null, b?: AutoReports | null): AutoReports | null {
  if (!a || !b) return a ?? b ?? null;
  return { dir: a.dir, files: [...a.files, ...b.files], errors: [...a.errors, ...b.errors] };
}

const bylot = (a: LotResult, b: LotResult) => a.n - b.n || (a.part ?? 1) - (b.part ?? 1);

/**
 * Funde el resultado de un reintento en el de la corrida: cada lote reintentado sustituye al suyo (y queda marcado «reintentado»),
 * los demás no se tocan y los reportes se suman (el original no se reescribe). Los lotes que el reintento no alcanzó (cancelado)
 * siguen como estaban. `requested` es cuántos lotes se mandaron a reintentar.
 */
export function mergeFinished(prev: Finished, next: Finished, attempt: number, requested: number): Finished {
  const redone = new Set(next.results.map((r) => r.n));
  const results = [...prev.results.filter((r) => !redone.has(r.n)), ...next.results.map((r) => ({ ...r, retried: true }))].sort(bylot);
  const sealed = [...redone].filter((n) => next.results.filter((r) => r.n === n).every((r) => r.status === "sealed")).length;
  const startedAt = prev.startedAt ?? next.startedAt;
  return {
    ...next,
    results,
    reports: mergeReports(prev.reports, next.reports),
    originals: next.originals ?? prev.originals ?? null,
    ...(next.runId ?? prev.runId ? { runId: next.runId ?? prev.runId } : {}),
    ...(startedAt ? { startedAt } : {}),
    retry: { attempts: attempt, requested, sealed },
  };
}
