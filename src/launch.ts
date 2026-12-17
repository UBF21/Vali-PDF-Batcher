// Lo que llega por la línea de órdenes o desde otra ejecución de la app (spec E), y las decisiones puras sobre qué hacer con ello.
// El motor ya validó cada ruta (src-tauri/src/launch.rs); aquí solo se decide según el estado de la interfaz (spec E §3.3).
import i18next from "i18next";
import { joinList } from "./i18n/format";
import type { Phase } from "./hooks";

/** Motivo por el que el motor ignoró una ruta (`launch.reason.*`). */
export type LaunchReason = "missing" | "remote" | "relative" | "notPdf" | "link" | "tooMany" | "invalidName";

/** Aviso con código del motor (`engine.launch.*`): se traduce al idioma actual. */
export interface LaunchMsg {
  code: string;
  params: Record<string, string>;
}

/** Solicitud ya validada por el motor: solo añade documentos (y puede proponer destino y perfil); nunca inicia una unión. */
export interface LaunchRequest {
  paths: string[];
  dest: string | null;
  profile: string | null;
  ignored: { reason: LaunchReason; count: number }[];
  notices: LaunchMsg[];
}

/** Tope de documentos por entrega tras expandir carpetas (spec E §4.5). */
export const MAX_LAUNCH_DOCS = 20_000;

export const EMPTY_LAUNCH: LaunchRequest = { paths: [], dest: null, profile: null, ignored: [], notices: [] };

export const hasContent = (r: LaunchRequest): boolean =>
  r.paths.length > 0 || r.dest !== null || r.profile !== null || r.ignored.length > 0 || r.notices.length > 0;

const pathKey = (p: string): string => p.replace(/\//g, "\\").toLowerCase();

/** Junta dos solicitudes (la segunda llegó después): rutas sin duplicar, recuentos sumados, destino y perfil los más recientes. */
export function mergeLaunch(a: LaunchRequest | null, b: LaunchRequest): LaunchRequest {
  if (!a) return b;
  const seen = new Set(a.paths.map(pathKey));
  const counts = new Map(a.ignored.map((i) => [i.reason, i.count]));
  for (const i of b.ignored) counts.set(i.reason, (counts.get(i.reason) ?? 0) + i.count);
  const notices = [...a.notices, ...b.notices.filter((n) => !a.notices.some((m) => JSON.stringify(m) === JSON.stringify(n)))];
  return {
    paths: [...a.paths, ...b.paths.filter((p) => !seen.has(pathKey(p)))],
    dest: b.dest ?? a.dest,
    profile: b.profile ?? a.profile,
    ignored: [...counts].map(([reason, count]) => ({ reason, count })),
    notices,
  };
}

/** Estado de la interfaz que decide qué se aplica. */
export interface LaunchContext {
  phase: Phase;
  docCount: number;
  destination: string;
  rulesModified: boolean;
}

export type ProfileDecision = "apply" | "ignoredDocs" | "ignoredModified" | "none";

/**
 * Qué hacer con una solicitud (spec E §2 y §3.3). Con una unión en curso o un resultado a la vista, los documentos esperan a que la
 * persona pulse «Añadirlos» (y sus opciones se deciden entonces). Una solicitud sin documentos (solo `--dest`/`--profile`) se decide ya.
 */
export interface LaunchDecision {
  queue: boolean;
  dest: "apply" | "ignored" | "none";
  profile: ProfileDecision;
}

export function decideLaunch(r: LaunchRequest, ctx: LaunchContext): LaunchDecision {
  if (ctx.phase !== "idle" && r.paths.length > 0) return { queue: true, dest: "none", profile: "none" };
  const empty = ctx.docCount === 0;
  const dest = r.dest === null ? "none" : !ctx.destination || empty ? "apply" : "ignored";
  return { queue: false, dest, profile: profileDecision(r.profile, empty, ctx.rulesModified) };
}

function profileDecision(profile: string | null, empty: boolean, modified: boolean): ProfileDecision {
  if (profile === null) return "none";
  if (!empty) return "ignoredDocs";
  return modified ? "ignoredModified" : "apply";
}

/** Un único aviso con el total ignorado y sus motivos («Se ignoraron 3 rutas: no existen y son de red o dispositivos.»). */
export function ignoredMessage(r: LaunchRequest): string | null {
  const total = r.ignored.reduce((n, i) => n + i.count, 0);
  if (total === 0) return null;
  const reasons = r.ignored.map((i) => i18next.t(`launch.reason.${i.reason}`));
  return i18next.t("launch.ignored", { count: total, reason: joinList(reasons, i18next.t("engine.list.and")) });
}

/** Los avisos con código del motor, en el idioma actual. */
export const noticeMessages = (r: LaunchRequest): string[] => r.notices.map((n) => i18next.t(n.code, { ...n.params, defaultValue: n.code }));

/** Las rutas que no estaban ya en la lista (misma clave que el motor: sin distinguir mayúsculas ni el tipo de barra). */
export function newPaths(incoming: string[], current: string[]): string[] {
  const have = new Set(current.map(pathKey));
  return incoming.filter((p) => !have.has(pathKey(p)));
}

/** Cuánto sigue sumando el aviso «Se añadieron N PDFs…» las entregas que llegan detrás (un «Abrir con» lento llega en varias). */
export const ADDED_WINDOW_MS = 6_000;

/** Total del aviso de añadidos: suma a la anterior si llegó hace menos de `ADDED_WINDOW_MS`; si no, empieza de nuevo. Pura. */
export function accumulateAdded(prev: { count: number; at: number } | null, fresh: number, now: number): { count: number; at: number } {
  const recent = prev !== null && now - prev.at < ADDED_WINDOW_MS;
  return { count: (recent ? prev.count : 0) + fresh, at: now };
}
