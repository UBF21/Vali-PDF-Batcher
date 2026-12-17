/** Carpeta que contiene un archivo (sin la barra final), o null si la ruta no trae carpeta. */
function parentOf(file: string): { dir: string; sep: string } | null {
  const cut = Math.max(file.lastIndexOf("\\"), file.lastIndexOf("/"));
  if (cut < 0) return null;
  const dir = file.slice(0, cut);
  // «C:» sin barra no es una carpeta usable: la raíz de la unidad es «C:\».
  return { dir: /^[A-Za-z]:$/.test(dir) ? `${dir}${file[cut]}` : dir, sep: file[cut] };
}

/**
 * Destino por defecto (spec §5.4): una carpeta «Unidos» junto a los PDFs de origen. Solo si todos están en la misma
 * carpeta; con varios orígenes no se decide (queda la última carpeta usada o la que se elija en «Guardar en»).
 */
export function defaultDestination(paths: string[]): string | null {
  const parents = paths.map(parentOf);
  const first = parents[0];
  if (!first || parents.some((p) => !p || p.dir.toLowerCase() !== first.dir.toLowerCase())) return null;
  return first.dir.endsWith(first.sep) ? `${first.dir}Unidos` : `${first.dir}${first.sep}Unidos`;
}

/** Por qué se sugiere ese destino: `near` junto a los archivos, `common` en el ancestro común de varios orígenes, `last` la última carpeta usada. */
export type DestinationReason = "near" | "last" | "common" | "none";
export interface ResolvedDestination {
  dir: string;
  reason: DestinationReason;
}

const isRemote = (p: string) => /^[\\/]{2}/.test(p);
const sepOf = (p: string) => (p.includes("\\") ? "\\" : "/");
const norm = (p: string) => p.replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
const driveOf = (p: string) => /^([A-Za-z]):[\\/]/.exec(p)?.[1].toLowerCase() ?? null;
/** Carpetas del sistema bajo las que no se sugiere guardar. */
const SYSTEM_FOLDERS = ["\\windows", "\\program files", "\\program files (x86)", "\\programdata"];

/** ¿Es la raíz de una unidad (`C:\`) o una carpeta del sistema? Ahí no se propone nada por sí solo. */
function isUnsafeAncestor(dir: string): boolean {
  const n = norm(dir);
  if (/^[a-z]:$/.test(n)) return true;
  const rest = n.replace(/^[a-z]:/, "");
  return SYSTEM_FOLDERS.some((s) => rest === s || rest.startsWith(`${s}\\`));
}

/**
 * Carpeta común más profunda de los orígenes (sin distinguir mayúsculas), con la ortografía del primero. `null` si no hay ninguna:
 * unidades distintas, rutas de red o archivos sueltos sin carpeta.
 */
export function commonAncestor(paths: string[]): string | null {
  const dirs = paths.map(parentOf);
  const first = dirs[0];
  if (!first || dirs.some((d) => !d) || paths.some(isRemote)) return null;
  const drive = driveOf(`${first.dir}${first.sep}`);
  if (drive === null || dirs.some((d) => driveOf(`${d?.dir}${d?.sep}`) !== drive)) return null;
  const split = (d: string) => d.split(/[\\/]+/).filter((s) => s !== "");
  const lists = dirs.map((d) => split(d?.dir ?? ""));
  const keep = split(first.dir).findIndex((seg, i) => lists.some((l) => l[i]?.toLowerCase() !== seg.toLowerCase()));
  const parts = split(first.dir).slice(0, keep < 0 ? undefined : keep);
  return parts.length === 1 ? `${parts[0]}${first.sep}` : parts.join(first.sep);
}

const unidos = (dir: string) => (/[\\/]$/.test(dir) ? `${dir}Unidos` : `${dir}${sepOf(dir)}Unidos`);

/**
 * Destino por defecto cuando la persona aún no eligió ninguno (spec I §3.2). Pura: `usable(dir)` ya viene resuelta (la carpeta existe y
 * se puede escribir). 1) un solo origen, `«carpeta»\Unidos`; 2) varios, la última carpeta usada si sigue siendo utilizable;
 * 3) el ancestro común de los orígenes + `\Unidos`, salvo que sea la raíz de una unidad o del sistema (entonces `none`).
 */
export function resolveDefaultDestination(paths: string[], last: string, usable: (dir: string) => boolean): ResolvedDestination {
  const near = defaultDestination(paths);
  if (near) return { dir: near, reason: "near" };
  if (paths.length === 0) return { dir: "", reason: "none" };
  if (last && !isRemote(last) && usable(last)) return { dir: last, reason: "last" };
  const common = commonAncestor(paths);
  return common && !isUnsafeAncestor(common) ? { dir: unidos(common), reason: "common" } : { dir: "", reason: "none" };
}
