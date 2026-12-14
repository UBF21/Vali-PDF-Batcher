import { useLocale } from "./i18n/useLocale";
import { SelectRule, SwitchRule } from "./rulesUi";
import type { SectionProps } from "./RulesLimits";
import type { BlankAction, BlankSensitivity } from "./types";

/**
 * «Páginas en blanco» (spec C): qué hacer con ellas (nada, marcarlas u omitirlas de la unión), con qué sensibilidad se buscan y si se
 * omiten sin abrir la hoja de revisión. Apagada por defecto: sin acción no se lee ninguna página.
 */
export function BlankRule({ s, onChange, disabled }: SectionProps) {
  const { t } = useLocale();
  const actions: readonly (readonly [BlankAction, string])[] = [
    ["none", t("rules.blank.action.none")],
    ["mark", t("rules.blank.action.mark")],
    ["omit", t("rules.blank.action.omit")],
  ];
  const sensitivities: readonly (readonly [BlankSensitivity, string])[] = [
    ["strict", t("rules.blank.sens.strict")],
    ["normal", t("rules.blank.sens.normal")],
    ["loose", t("rules.blank.sens.loose")],
  ];
  return (
    <div className="grid gap-2" data-testid="blank-rule">
      <SelectRule label={`${t("rules.blank.label")} · ${t("rules.blank.actionLabel")}`} value={s.blankAction} options={actions} disabled={disabled} onChange={(v) => onChange({ ...s, blankAction: v })} />
      <p className="text-xs leading-snug text-muted-foreground">{t("rules.blank.help")}</p>
      {s.blankAction !== "none" && (
        <SelectRule label={t("rules.blank.sensitivity")} value={s.blankSensitivity} options={sensitivities} disabled={disabled} onChange={(v) => onChange({ ...s, blankSensitivity: v })} />
      )}
      {s.blankAction === "omit" && (
        <SwitchRule label={t("rules.blank.noReview")} checked={s.blankAutoOmit} disabled={disabled} onChange={(v) => onChange({ ...s, blankAutoOmit: v })} help={{ topic: t("rules.blank.topic"), text: t("rules.blank.noReviewHelp") }} />
      )}
    </div>
  );
}
