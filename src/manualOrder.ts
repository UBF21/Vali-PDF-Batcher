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
