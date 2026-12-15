import { useLocale } from "./i18n/useLocale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hint } from "@/components/Hint";
import { pickFolder } from "./api";
import { conflictOptions, layoutOptions, originalsOptions, verifyOptions } from "./labels";
import { FIELD, Field, SelectRule, SwitchRule } from "./rulesUi";
import type { SectionProps } from "./RulesLimits";

/** Carpeta de originales (solo al copiar o mover) con la garantía de seguridad como ayuda breve. */
function OriginalsFolder({ s, onChange, disabled }: SectionProps) {
  const { t } = useLocale();
  const dir = s.originalsDir;
  const safe = `${t("rules.out.safe")}${s.originals === "move" ? ` ${t("rules.out.safeMove")}` : ""}`;
  return (
    <div className="grid gap-1">
      <Field label={t("rules.out.originalsDir")} plain help={{ topic: t("rules.out.originalsTopic"), text: safe }}>
        {() => (
          <Hint label={dir || undefined}>
            <Button type="button" variant="outline" disabled={disabled} aria-label={t("rules.out.originalsDirAria", { dir: dir || t("rules.out.defaultDirAria") })} className={`${FIELD} w-full justify-start truncate text-left font-normal`}
              onClick={async () => {
                const f = await pickFolder();
                if (f) onChange({ ...s, originalsDir: f });
              }}
            >
              {dir || t("rules.out.defaultDir")}
            </Button>
          </Hint>
        )}
      </Field>
      {dir && (
        <Button type="button" variant="link" size="xs" disabled={disabled} aria-label={t("rules.out.useDefaultAria")} className="h-auto justify-self-start p-0 text-xs"
          onClick={() => onChange({ ...s, originalsDir: "" })}
        >
          {t("rules.out.useDefault")}
        </Button>
      )}
    </div>
  );
}

/** «Salida»: cómo se ordenan los lotes, nombre del lote (el destino vive en la barra superior), si el archivo existe y qué hacer con los originales. */
export function OutputSection(p: SectionProps) {
  const { s, onChange, disabled } = p;
  const { t } = useLocale();
  return (
    <>
      <SelectRule label={t("rules.out.layout")} value={s.layout} options={layoutOptions()} disabled={disabled} onChange={(v) => onChange({ ...s, layout: v })} />
      <Field label={t("rules.out.template")} help={{ topic: t("rules.out.templateTopic"), text: t("rules.out.templateHelp") }}>
        {(id) => <Input id={id} className={FIELD} disabled={disabled} value={s.template} onChange={(e) => onChange({ ...s, template: e.target.value })} />}
      </Field>
      <SelectRule label={t("rules.out.conflict")} value={s.conflict} options={conflictOptions()} disabled={disabled} onChange={(v) => onChange({ ...s, conflict: v })} />
      <SelectRule label={t("rules.out.originals")} value={s.originals} options={originalsOptions()} disabled={disabled} onChange={(v) => onChange({ ...s, originals: v })} />
      {s.originals !== "keep" && <OriginalsFolder {...p} />}
      <SelectRule label={t("rules.verify.label")} value={s.verifyLevel} options={verifyOptions()} disabled={disabled} onChange={(v) => onChange({ ...s, verifyLevel: v })} />
      <p className="text-xs text-muted-foreground">{t("rules.verify.help")}</p>
      {s.verifyLevel !== "fast" && (
        <SwitchRule label={t("rules.verify.exhaustive")} checked={s.verifyExhaustive} disabled={disabled} onChange={(v) => onChange({ ...s, verifyExhaustive: v })} help={{ topic: t("rules.verify.topic"), text: t("rules.verify.cost", { secs: s.verifyLevel === "full" ? 8 : 2 }) }} />
      )}
    </>
  );
}
