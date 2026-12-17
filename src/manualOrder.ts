/**
 * Nuevo orden de `order` tras mover `path` una posición (-1 sube, +1 baja) entre los documentos `movable` (los que van en
 * algún lote). Intercambia con el vecino movible más cercano en esa dirección: los pendientes se quedan donde están.
 * Si no hay a dónde moverlo devuelve la misma lista.
 */
export function moveInOrder(order: string[], path: string, delta: -1 | 1, movable: Set<string>): string[] {
  const from = order.indexOf(path);
  if (from < 0) return order;
  let to = from + delta;
  while (to >= 0 && to < order.length && !movable.has(order[to])) to += delta;
  if (to < 0 || to >= order.length) return order;
  const next = [...order];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/**
 * Reubica documentos junto a un lote (menú «Mover a otro lote», spec 2 §2.5). El plan es SECUENCIAL: un documento está en el lote en que
 * lo deja su posición en el orden, así que «mover a un lote» no asigna nada: lo coloca en el orden y deja que el plan se recalcule.
 * - A un lote anterior al actual: como último del lote destino. A uno posterior: como primero del lote destino.
 * - Los documentos movidos conservan su orden relativo; lo que no se mueve (también los pendientes) queda donde estaba.
 * `lots` son las rutas de cada lote en el orden actual. Si el destino no existe o es el lote actual, devuelve la misma lista.
 */
export function moveToLot(order: string[], moved: string[], toLot: number, lots: string[][]): string[] {
  const set = new Set(moved.filter((p) => order.includes(p)));
  const target = lots[toLot - 1];
  if (set.size === 0 || !target) return order;
  const current = Math.min(...lots.flatMap((l, i) => (l.some((p) => set.has(p)) ? [i + 1] : [])));
  if (current === toLot) return order;
  const base = order.filter((p) => !set.has(p));
  const inLot = target.filter((p) => !set.has(p));
  const at = insertionPoint(base, inLot, toLot < current, lots, set, toLot);
  return [...base.slice(0, at), ...order.filter((p) => set.has(p)), ...base.slice(at)];
}

/** Posición (en `base`) donde entran los movidos: tras el último del lote destino, o antes de su primero; con el destino vacío, tras el lote anterior. */
function insertionPoint(base: string[], inLot: string[], earlier: boolean, lots: string[][], moved: Set<string>, toLot: number): number {
  if (inLot.length > 0) return earlier ? base.indexOf(inLot[inLot.length - 1] as string) + 1 : base.indexOf(inLot[0] as string);
  for (let k = toLot - 2; k >= 0; k--) {
    const prev = (lots[k] ?? []).filter((p) => !moved.has(p));
    if (prev.length > 0) return base.indexOf(prev[prev.length - 1] as string) + 1;
  }
  return 0;
}

/**
 * Mueve un bloque de documentos a una posición cualquiera (arrastre de filas, spec I §3.1). `paths` son los documentos a mover (una
 * fila o la selección); `toIndex` es el lugar de `order` ANTES del cual se insertan (0 = al principio, `order.length` = al final).
 * - Solo se mueven los que están en `order` y son `movable`; entre sí conservan su orden relativo en `order`, vayan donde vayan.
 * - Los demás (también los pendientes) no cambian su orden relativo.
 * - Si el resultado es idéntico (soltar sobre sí mismo), devuelve la MISMA lista, para no recalcular nada.
 */
export function moveBlock(order: string[], paths: string[], toIndex: number, movable: Set<string>): string[] {
  const asked = new Set(paths);
  const moved = order.filter((p) => asked.has(p) && movable.has(p));
  if (moved.length === 0) return order;
  const at = Math.max(0, Math.min(order.length, Math.trunc(toIndex)));
  const out = new Set(moved);
  const before = order.slice(0, at).filter((p) => !out.has(p));
  const after = order.slice(at).filter((p) => !out.has(p));
  const next = [...before, ...moved, ...after];
  return next.every((p, i) => p === order[i]) ? order : next;
}

/** Clave de una ruta en la memoria del orden: sin distinguir mayúsculas ni el tipo de barra (Windows no las distingue). */
export const rankKey = (path: string): string => path.replace(/\\/g, "/").toLowerCase();

/**
 * Coloca `paths` según el orden recordado: los conocidos por su `rank` (los empates y los desconocidos conservan el orden en que
 * llegaron) y los nuevos al final. `ranks` va por `rankKey`. Si no se conoce ninguno devuelve la misma lista.
 */
export function rankOrder(paths: string[], ranks: Readonly<Record<string, number>>): string[] {
  const known: { path: string; rank: number; at: number }[] = [];
  const fresh: string[] = [];
  paths.forEach((path, at) => {
    const rank = ranks[rankKey(path)];
    if (typeof rank === "number") known.push({ path, rank, at });
    else fresh.push(path);
  });
  if (known.length === 0) return paths;
  known.sort((a, b) => a.rank - b.rank || a.at - b.at);
  return [...known.map((k) => k.path), ...fresh.sort(NATURAL.compare)];
}

/** Orden natural (n2 antes que n10) para los archivos que la memoria no conoce. */
const NATURAL = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
