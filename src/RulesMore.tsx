import { useState } from "react";
import { Info } from "lucide-react";
import { InputGroup, InputGroupInput } from "@/components/ui/input-group";
import { useLocale } from "./i18n/useLocale";
import { orderOptions } from "./labels";
import { Field, SwitchRule, SelectRule } from "./rulesUi";
import type { SectionProps } from "./RulesLimits";
import { parseLookahead } from "./settings";
import { BlankRule } from "./RulesBlank";

/**
 * «Optimizar relleno»: si un documento no cabe, se busca entre los siguientes uno que sí. Con el orden manual no actúa (la persona ya
 * decidió el orden), así que el interruptor queda deshabilitado y su ayuda lo explica.
 */
function FillRule({ s, onChange, disabled, stats }: SectionProps) {
  const { t } = useLocale();
  const manual = s.order === "manual";
  const [text, setText] = useState(String(s.fillLookahead));
  const [seen, setSeen] = useState(s.fillLookahead);
  // Cambios desde fuera (aplicar un perfil): el campo vuelve a mostrar lo guardado.
  if (seen !== s.fillLookahead) {
    setSeen(s.fillLookahead);
    if (parseLookahead(text) !== s.fillLookahead) setText(String(s.fillLookahead));
  }
  const noChange = s.fillOptimize && !manual && stats != null && (stats.advanced ?? 0) === 0 && stats.lots > 0;
  return (
    <>
      <SwitchRule
        label={t("rules.fill.label")}
        checked={s.fillOptimize}
        disabled={disabled || manual}
        onChange={(v) => onChange({ ...s, fillOptimize: v })}
        help={{ topic: t("rules.fill.topic"), text: manual ? `${t("rules.fill.help")} ${t("rules.fill.manualOff")}` : t("rules.fill.help") }}
      />
      {s.fillOptimize && !manual && (
        <Field label={t("rules.fill.lookahead", { n: s.fillLookahead })} help={{ topic: t("rules.fill.topic"), text: t("rules.fill.lookaheadHelp") }}>
          {(id) => (
            <InputGroup className="h-10">
              <InputGroupInput
                id={id}
                aria-label={t("rules.fill.lookaheadAria")}
                className="px-2 text-sm tabular-nums"
                inputMode="numeric"
                disabled={disabled}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  const v = parseLookahead(e.target.value);
                  if (v !== null) onChange({ ...s, fillLookahead: v });
                }}
                onBlur={() => setText(String(s.fillLookahead))}
              />
            </InputGroup>
          )}
        </Field>
      )}
      {noChange && (
        <p role="status" data-testid="fill-no-change" className="flex items-start gap-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("rules.fill.noChange")}
        </p>
      )}
    </>
  );
}

/** «Orden y duplicados». */
export function OrderSection({ s, onChange, disabled, stats }: SectionProps) {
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
      <FillRule s={s} onChange={onChange} disabled={disabled} stats={stats} />
    </>
  );
}

const EXTRAS = ["bookmarks", "indexSheet", "lotMetadata", "summary"] as const;

/** «Extras»: marcadores, hoja índice, metadatos y resumen. */
export function ExtrasSection({ s, onChange, disabled, stats }: SectionProps) {
  const { t } = useLocale();
  return (
    <>
      {EXTRAS.map((key) => (
        <SwitchRule key={key} label={t(`rules.extras.${key}.label`)} checked={s[key]} disabled={disabled} onChange={(v) => onChange({ ...s, [key]: v })} help={{ topic: t(`rules.extras.${key}.topic`), text: t(`rules.extras.${key}.help`) }} />
      ))}
      <BlankRule s={s} onChange={onChange} disabled={disabled} stats={stats} />
    </>
  );
}
