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
