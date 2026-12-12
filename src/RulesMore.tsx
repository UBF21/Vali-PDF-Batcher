import { useLocale } from "./i18n/useLocale";
import { orderOptions } from "./labels";
import { SwitchRule, SelectRule } from "./rulesUi";
import type { SectionProps } from "./RulesLimits";

/** «Orden y duplicados». */
export function OrderSection({ s, onChange, disabled }: SectionProps) {
  const { t } = useLocale();
  return (
    <>
      <SelectRule label={t("rules.order.label")} value={s.order} options={orderOptions()} disabled={disabled} onChange={(v) => onChange({ ...s, order: v })} />
      <SwitchRule
        label={t("rules.order.dupes")}
        checked={s.checkDuplicates}
        disabled={disabled}
        onChange={(v) => onChange({ ...s, checkDuplicates: v })}
        help={{ topic: t("rules.order.dupesTopic"), text: t("rules.order.dupesHelp") }}
      />
    </>
  );
}

const EXTRAS = ["bookmarks", "indexSheet", "lotMetadata", "summary"] as const;

/** «Extras»: marcadores, hoja índice, metadatos y resumen. */
export function ExtrasSection({ s, onChange, disabled }: SectionProps) {
  const { t } = useLocale();
  return (
    <>
      {EXTRAS.map((key) => (
        <SwitchRule key={key} label={t(`rules.extras.${key}.label`)} checked={s[key]} disabled={disabled} onChange={(v) => onChange({ ...s, [key]: v })} help={{ topic: t(`rules.extras.${key}.topic`), text: t(`rules.extras.${key}.help`) }} />
      ))}
    </>
  );
}
