import { CONFLICT_OPTIONS, LAYOUT_OPTIONS, ORDER_OPTIONS, ORIGINALS_OPTIONS } from "./labels";
import type { ProfileRules } from "./profiles";

const yesNo = (v: boolean): string => (v ? "Sí" : "No");
const labelOf = <T extends string>(list: readonly (readonly [T, string])[], v: T): string => list.find(([k]) => k === v)?.[1] ?? v;
const megabytes = (bytes: number): string => String(Math.round((bytes / 1048576) * 10) / 10).replace(".", ",");

/** Las reglas de un perfil como pares «etiqueta, valor» para mostrarlas, con los mismos nombres que el panel de reglas. */
export function summarizeRules(r: ProfileRules): { label: string; value: string }[] {
  const order = labelOf(ORDER_OPTIONS, r.order).replace(/ \(.*\)$/, "");
  const recut = r.recutByWeight === false ? [{ label: "Re-cortar por peso real", value: "No" }] : [];
  return [
    { label: "Páginas por lote", value: r.maxPages == null ? "Sin límite" : String(r.maxPages) },
    { label: "Peso por lote", value: r.maxBytes == null ? "Sin límite" : `${megabytes(r.maxBytes)} MB (holgura ${r.slackPercent} %)` },
    { label: "Orden", value: `${order}${r.descending ? ", descendente" : ""}` },
    { label: "Salida", value: labelOf(LAYOUT_OPTIONS, r.layout) },
    { label: "Nombre del lote", value: r.template },
    { label: "Si el archivo ya existe", value: labelOf(CONFLICT_OPTIONS, r.conflict) },
    { label: "Originales", value: labelOf(ORIGINALS_OPTIONS, r.originals) },
    { label: "Marcadores por documento", value: yesNo(r.bookmarks) },
    { label: "Hoja índice", value: yesNo(r.indexSheet) },
    { label: "Metadatos del lote", value: yesNo(r.lotMetadata) },
    { label: "Resumen de la corrida", value: yesNo(r.summary) },
    { label: "Verificar duplicados", value: yesNo(r.checkDuplicates) },
    ...recut,
  ];
}
