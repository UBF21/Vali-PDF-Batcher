// Lógica pura de la revisión de duplicados (spec 4 §4.4): qué documento de cada grupo se conserva según un criterio, qué se quita y el
// resumen. Sin DOM ni estado: todo se prueba con tablas y propiedades.
import { fold } from "../versioned";
import type { DocInfo } from "../types";

export type Criterion = { kind: "first" | "oldest" | "newest" | "keepAll" } | { kind: "folder"; folder: string };

/** Carpeta que contiene un archivo, con `/` como separador y sin la barra final. */
export function folderOf(path: string): string {
  const p = path.replace(/\\/g, "/");
  const at = p.lastIndexOf("/");
  return at <= 0 ? p.slice(0, Math.max(at, 0)) : p.slice(0, at);
}

/** Menor índice entre los que más puntúan (desempate: el primero de la lista). */
function argBest(group: DocInfo[], score: (d: DocInfo) => number): string {
  let best = 0;
  group.forEach((d, i) => {
    if (score(d) > score(group[best] as DocInfo)) best = i;
  });
  return (group[best] as DocInfo).path;
}

/**
 * Ruta del grupo que se conserva con un criterio, o null con «conservar todos». «Más antiguo» ignora las fechas desconocidas (0) si
 * hay alguna conocida; con «carpeta», si ningún miembro está en ella, se cae al primero.
 */
export function pickKeeper(group: DocInfo[], c: Criterion): string | null {
  if (group.length === 0 || c.kind === "keepAll") return null;
  const first = (group[0] as DocInfo).path;
  switch (c.kind) {
    case "first":
      return first;
    case "newest":
      return argBest(group, (d) => d.modified);
    case "oldest":
      return argBest(group, (d) => (d.modified > 0 ? -d.modified : Number.NEGATIVE_INFINITY));
    case "folder":
      return group.find((d) => fold(folderOf(d.path)) === fold(c.folder))?.path ?? first;
  }
}

/** Clave estable de un grupo: su ruta más temprana en la lista (sobrevive a que se quiten otros miembros). */
export const groupKey = (group: { path: string }[]): string => (group[0] as { path: string }).path;

/** La ruta conservada de cada grupo (por su clave): el ajuste manual manda sobre el criterio. Con «conservar todos» no hay entradas. */
export function buildSelection(groups: DocInfo[][], c: Criterion, overrides: ReadonlyMap<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const g of groups) {
    if (g.length === 0) continue;
    const manual = overrides.get(groupKey(g));
    const keeper = manual && g.some((d) => d.path === manual) ? manual : pickKeeper(g, c);
    if (keeper) out.set(groupKey(g), keeper);
  }
  return out;
}

/** Rutas que se quitan: todo miembro de un grupo con elegido salvo el elegido. */
export function toRemove(groups: DocInfo[][], keepers: ReadonlyMap<string, string>): string[] {
  return groups.flatMap((g) => {
    const keeper = g.length > 0 ? keepers.get(groupKey(g)) : undefined;
    return keeper ? g.filter((d) => d.path !== keeper).map((d) => d.path) : [];
  });
}

export interface Summary {
  groups: number;
  docs: number;
  remove: number;
  /** Carpetas distintas que aparecen en los grupos, en orden alfabético. */
  folders: string[];
}

export function summarize(groups: DocInfo[][], keepers: ReadonlyMap<string, string>): Summary {
  const folders = new Map<string, string>();
  for (const g of groups) for (const d of g) folders.set(fold(folderOf(d.path)), folderOf(d.path));
  return {
    groups: groups.length,
    docs: groups.reduce((n, g) => n + g.length, 0),
    remove: toRemove(groups, keepers).length,
    folders: [...folders.values()].sort((a, b) => a.localeCompare(b)),
  };
}

/** Fechas extremas de un grupo: quién es el más antiguo y quién el más reciente (null si todas son iguales o desconocidas). */
export function extremes(group: DocInfo[]): { oldest: string | null; newest: string | null } {
  const known = group.filter((d) => d.modified > 0);
  const lo = Math.min(...known.map((d) => d.modified));
  const hi = Math.max(...known.map((d) => d.modified));
  if (known.length < 2 || lo === hi) return { oldest: null, newest: null };
  return { oldest: known.find((d) => d.modified === lo)?.path ?? null, newest: known.find((d) => d.modified === hi)?.path ?? null };
}
