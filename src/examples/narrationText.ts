// Texto de la narración: `Narration` (clave + parámetros crudos) -> frase traducida. La unidad («pág.» / «MB») se traduce aquí con el
// plural que le toca a cada cifra y los números salen en la configuración regional con `{{v, number}}` en el catálogo.
import type { TFunction } from "i18next";
import type { Narration } from "./narration";

function unitText(t: TFunction, unit: unknown, count: unknown): string {
  const n = typeof count === "number" ? count : 0;
  return unit === "mb" ? t("examples.unit.mb", { count: n }) : t("examples.unit.pages", { count: n });
}

/**
 * Parámetros de la frase más las unidades ya traducidas: `u` (junto a `acc`/`count`) y `vu` (junto a `v`). Se quitan `unit` y
 * `unitKey` crudos: i18next pasa las opciones de `t` al formateador `number` y un `unit` suelto le cambia el idioma de los números.
 */
function withUnits(t: TFunction, n: Narration): Record<string, string | number> {
  const { unit, unitKey: _key, ...p } = n.params;
  if (unit === undefined) return p;
  return { ...p, u: unitText(t, unit, p.acc ?? p.count), vu: unitText(t, unit, p.v) };
}

/** La frase del paso; si lleva `then` (el adelantado de un `place`) se añade a continuación. */
export function narrationText(t: TFunction, n: Narration): string {
  const text = t(n.key, withUnits(t, n));
  return n.then ? `${text} ${narrationText(t, n.then)}` : text;
}
