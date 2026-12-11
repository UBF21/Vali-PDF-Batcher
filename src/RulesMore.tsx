import { ORDER_OPTIONS } from "./labels";
import { SwitchRule, SelectRule } from "./rulesUi";
import type { SectionProps } from "./RulesLimits";

/** «Orden y duplicados». */
export function OrderSection({ s, onChange, disabled }: SectionProps) {
  return (
    <>
      <SelectRule label="Orden" value={s.order} options={ORDER_OPTIONS} disabled={disabled} onChange={(v) => onChange({ ...s, order: v })} />
      <SwitchRule
        label="Verificar duplicados"
        checked={s.checkDuplicates}
        disabled={disabled}
        onChange={(v) => onChange({ ...s, checkDuplicates: v })}
        help={{ topic: "duplicados", text: "Marca los documentos con el mismo contenido que otro anterior. Por defecto se conservan todos." }}
      />
    </>
  );
}

const EXTRAS = [
  ["bookmarks", "Añadir marcadores por documento", "Un marcador por cada documento de origen, en su primera página del lote."],
  ["indexSheet", "Añadir hoja índice al inicio de cada lote", "Una primera página con cada documento y su página de inicio. No cuenta para el límite de páginas."],
  ["lotMetadata", "Añadir nombre del lote y fecha como metadatos del PDF", "Se guardan con las claves ValiLote y ValiFecha."],
  ["summary", "Guardar también un resumen de la corrida", "Un CSV con los totales, el tiempo y las reglas aplicadas."],
] as const;

/** «Extras»: marcadores, hoja índice, metadatos y resumen. */
export function ExtrasSection({ s, onChange, disabled }: SectionProps) {
  return (
    <>
      {EXTRAS.map(([key, label, text]) => (
        <SwitchRule key={key} label={label} checked={s[key]} disabled={disabled} onChange={(v) => onChange({ ...s, [key]: v })} help={{ topic: label.replace(/^(Añadir|Guardar también) /, ""), text }} />
      ))}
    </>
  );
}
