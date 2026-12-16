import { useState } from "react";
import { useLocale } from "./i18n/useLocale";
import { ConfirmDialog } from "./ConfirmDialog";
import { SelectRule, SwitchRule } from "./rulesUi";
import { SizePreview } from "./SizePreview";
import type { SectionProps } from "./RulesLimits";
import type { NormalizeMode, NormalizeTarget } from "./types";

type Orientation = "keep" | "portrait";

/** Los tres desplegables del bloque. «Rellenar» no se aplica aquí: pasa antes por el aviso de `SizeRule`. */
function SizeFields({ s, onChange, disabled, onFill }: SectionProps & { onFill: () => void }) {
  const { t } = useLocale();
  const targets: readonly (readonly [NormalizeTarget, string])[] = [
    ["a4", t("rules.size.target.a4")],
    ["letter", t("rules.size.target.letter")],
    ["first", t("rules.size.target.first")],
  ];
  const modes: readonly (readonly [NormalizeMode, string])[] = [
    ["fit", t("rules.size.mode.fit")],
    ["fill", t("rules.size.mode.fill")],
  ];
  const orientations: readonly (readonly [Orientation, string])[] = [
    ["keep", t("rules.size.orientation.keep")],
    ["portrait", t("rules.size.orientation.portrait")],
  ];
  return (
    <>
      <SelectRule label={t("rules.size.targetLabel")} value={s.normalizeTarget} options={targets} disabled={disabled} onChange={(v) => onChange({ ...s, normalizeTarget: v })} />
      <SelectRule label={t("rules.size.modeLabel")} value={s.normalizeMode} options={modes} disabled={disabled} onChange={(v) => (v === "fill" ? onFill() : onChange({ ...s, normalizeMode: v }))} />
      <SelectRule
        label={t("rules.size.orientationLabel")}
        value={s.normalizeKeepOrientation ? "keep" : "portrait"}
        options={orientations}
        disabled={disabled}
        onChange={(v) => onChange({ ...s, normalizeKeepOrientation: v === "keep" })}
      />
    </>
  );
}

/**
 * «Tamaño de página» (spec F): escala y centra todas las páginas de cada lote al mismo tamaño. Apagado por defecto. «Rellenar» puede
 * recortar los bordes, así que la primera vez pide confirmación (se recuerda con `fillAck`); si se cancela queda el modo anterior.
 */
export function SizeRule({ s, onChange, disabled, docs, passwords }: SectionProps) {
  const { t } = useLocale();
  const [asking, setAsking] = useState(false);
  const pickFill = () => (s.fillAck ? onChange({ ...s, normalizeMode: "fill" }) : setAsking(true));
  return (
    <>
      <SwitchRule label={t("rules.size.label")} checked={s.normalizeSize} disabled={disabled} onChange={(v) => onChange({ ...s, normalizeSize: v })} help={{ topic: t("rules.size.topic"), text: t("rules.size.help") }} />
      {s.normalizeSize && (
        <div data-testid="size-options" role="group" aria-label={t("rules.size.label")} className="grid gap-2 border-l-2 pl-3">
          <SizeFields s={s} onChange={onChange} disabled={disabled} onFill={pickFill} />
          <SizePreview docs={docs ?? []} passwords={passwords} target={s.normalizeTarget} mode={s.normalizeMode} keepOrientation={s.normalizeKeepOrientation} />
        </div>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("rules.size.fillAck.title")}
        description={t("rules.size.fillAck.body")}
        keep={t("rules.size.fillAck.keep")}
        confirm={t("rules.size.fillAck.confirm")}
        destructive={false}
        onConfirm={() => onChange({ ...s, normalizeMode: "fill", fillAck: true })}
      />
    </>
  );
}
