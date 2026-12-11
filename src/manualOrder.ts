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
