import { useState, type ReactNode } from "react";
import { ChevronRight, Info } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { limitsFromText, parseSlack } from "./settings";
import { DEFAULT_SETTINGS, type Settings } from "./types";
import type { ProfileRules } from "./profiles";
import { LimitPresets } from "./LimitPresets";
import { FIELD, Field, SelectRule, SwitchRule } from "./rulesUi";
import { ConfirmDialog } from "./ConfirmDialog";
import type { DocInfo, PlanStats } from "./types";

/** Selector rápido de perfil (spec §7.5): lo que ofrece, cuál está activo y si las reglas ya no coinciden con él. */
export interface PanelProfiles {
  options: { id: string; name: string }[];
  activeId: string;
  modified: boolean;
  /** Reglas del perfil activo, para señalar qué secciones se apartan de él. */
  baseRules?: ProfileRules;
  onApply: (id: string) => void;
}

/** Props comunes de las secciones del panel. */
export interface SectionProps {
  s: Settings;
  onChange: (n: Settings) => void;
  disabled: boolean;
  /** Estadísticas del plan vigente: «optimizar relleno» las usa para decir que el orden ya era el más compacto. */
  stats?: PlanStats | null;
  /** Documentos cargados y sus contraseñas de sesión: «Tamaño de página» cuenta con ellos cuántas páginas cambiarían. */
  docs?: DocInfo[];
  passwords?: Record<string, string>;
}

/**
 * «Dividir los documentos que exceden»: la única función que corta un documento. La primera vez que se enciende pide confirmación
 * (el aviso se recuerda con `splitAck`); apagarlo no pregunta nada.
 */
function SplitRule({ s, onChange, disabled }: SectionProps) {
  const { t } = useLocale();
  const [asking, setAsking] = useState(false);
  const change = (on: boolean) => {
    if (on && !s.splitAck) setAsking(true);
    else onChange({ ...s, splitOversized: on });
  };
  return (
    <>
      <SwitchRule
        label={t("rules.split.label")}
        checked={s.splitOversized}
        disabled={disabled}
        onChange={change}
        help={{ topic: t("rules.split.topic"), text: t("rules.split.help") }}
      />
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("rules.split.ack.title")}
        description={t("rules.split.ack.body")}
        keep={t("rules.split.ack.keep")}
        confirm={t("rules.split.ack.confirm")}
        destructive={false}
        onConfirm={() => onChange({ ...s, splitOversized: true, splitAck: true })}
      />
    </>
  );
}

export function ProfilePicker({
  profiles,
  disabled,
}: {
  profiles: PanelProfiles;
  disabled: boolean;
}) {
  const { t } = useLocale();
  const options = profiles.options.map(
    (o) =>
      [
        o.id,
        o.id === profiles.activeId && profiles.modified
          ? t("rules.profile.modified", { name: o.name })
          : o.name,
      ] as const,
  );
  return (
    <SelectRule
      label={t("rules.profile.label")}
      value={profiles.activeId}
      options={options}
      disabled={disabled}
      onChange={profiles.onApply}
    />
  );
}

const mbOf = (bytes: number | null) =>
  bytes ? String(Math.round(bytes / 1048576)) : "";

/**
 * Textos de los campos de límites y holgura. Parten de los ajustes y vuelven a ellos cuando estos cambian desde fuera
 * (p. ej. al aplicar un perfil); mientras el usuario escribe algo que aún no cambia los ajustes, no se pisa.
 */
function useLimitDrafts(s: Settings) {
  const [pagesText, setPagesText] = useState(s.maxPages?.toString() ?? "");
  const [mbText, setMbText] = useState(mbOf(s.maxBytes));
  const [slackText, setSlackText] = useState(String(s.slackPercent));
  const [seen, setSeen] = useState({
    pages: s.maxPages,
    bytes: s.maxBytes,
    slack: s.slackPercent,
  });
  if (
    seen.pages !== s.maxPages ||
    seen.bytes !== s.maxBytes ||
    seen.slack !== s.slackPercent
  ) {
    setSeen({ pages: s.maxPages, bytes: s.maxBytes, slack: s.slackPercent });
    const typed = limitsFromText(pagesText, mbText);
    if (
      !typed ||
      typed.maxPages !== s.maxPages ||
      typed.maxBytes !== s.maxBytes
    ) {
      setPagesText(s.maxPages?.toString() ?? "");
      setMbText(mbOf(s.maxBytes));
    }
    if (parseSlack(slackText) !== s.slackPercent)
      setSlackText(String(s.slackPercent));
  }
  return {
    pagesText,
    setPagesText,
    mbText,
    setMbText,
    slackText,
    setSlackText,
  };
}

/** «Más opciones»: lo avanzado de los límites, plegado dentro de la sección. */
function MoreOptions({ children, startOpen }: { children: ReactNode; startOpen: boolean }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(startOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="grid gap-1">
      <CollapsibleTrigger className="relative hit-40 flex items-center gap-1 justify-self-start rounded text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
        <ChevronRight className={`size-3.5 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} aria-hidden />
        {t("rules.limits.more")}
      </CollapsibleTrigger>
      <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down">
        <div className="grid gap-2.5 pt-1">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** «Límites»: límites rápidos, páginas, peso (en dos columnas), holgura y cuándo «excede». */
export function LimitsSection({
  s,
  onChange,
  disabled,
}: SectionProps) {
  const { t } = useLocale();
  const {
    pagesText,
    setPagesText,
    mbText,
    setMbText,
    slackText,
    setSlackText,
  } = useLimitDrafts(s);
  const editLimits = (pages: string, mb: string) => {
    setPagesText(pages);
    setMbText(mb);
    const limits = limitsFromText(pages, mb);
    // Sin ningún límite no se cambia nada: App conserva los últimos límites válidos.
    if (limits) onChange({ ...s, ...limits });
  };
  return (
    <>
      <LimitPresets
        pages={pagesText}
        mb={mbText}
        disabled={disabled}
        onPick={editLimits}
      />
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
        <Field label={t("rules.limits.pages")}>
          {(id) => (
            <Input id={id}
              aria-label={t("rules.limits.pagesAria")}
              className={`${FIELD} tabular-nums`}
              inputMode="numeric"
              disabled={disabled}
              value={pagesText}
              placeholder={t("rules.limits.noLimit")}
              onChange={(e) => editLimits(e.target.value, mbText)}
            />
          )}
        </Field>
        <Field label={t("rules.limits.weight")}>
          {(id) => (
            <InputGroup className="h-10">
              <InputGroupInput id={id}
                aria-label={t("rules.limits.weightAria")}
                className="px-2 text-sm tabular-nums"
                inputMode="numeric"
                disabled={disabled}
                value={mbText}
                placeholder={t("rules.limits.noLimit")}
                onChange={(e) => editLimits(pagesText, e.target.value)}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>MB</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
          )}
        </Field>
      </div>
      <MoreOptions startOpen={s.slackPercent !== DEFAULT_SETTINGS.slackPercent || s.exceedsIgnoresSlack !== DEFAULT_SETTINGS.exceedsIgnoresSlack || !s.recutByWeight}>
        <Field label={t("rules.limits.slack")} help={{ topic: t("rules.limits.slackTopic"), text: t("rules.limits.slackHelp") }}>
          {(id) => (
            <InputGroup className="h-10">
              <InputGroupInput id={id}
                className="px-2 text-sm tabular-nums"
                inputMode="numeric"
                disabled={disabled || mbText.trim() === ""}
                value={slackText}
                onChange={(e) => {
                  setSlackText(e.target.value);
                  const v = parseSlack(e.target.value);
                  if (v !== null) onChange({ ...s, slackPercent: v });
                }}
                onBlur={() => setSlackText(String(s.slackPercent))}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>%</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
          )}
        </Field>
        <SwitchRule
          label={t("rules.limits.exceeds")}
          checked={s.exceedsIgnoresSlack}
          disabled={disabled}
          onChange={(v) => onChange({ ...s, exceedsIgnoresSlack: v })}
          help={{ topic: t("rules.limits.exceedsTopic"), text: t("rules.limits.exceedsHelp") }}
        />
        <SwitchRule
          label={t("rules.recut.label")}
          checked={s.recutByWeight}
          disabled={disabled || mbText.trim() === ""}
          onChange={(v) => onChange({ ...s, recutByWeight: v })}
          help={{ topic: t("rules.recut.topic"), text: mbText.trim() === "" ? `${t("rules.recut.help")} ${t("rules.recut.needsLimit")}` : t("rules.recut.help") }}
        />
      </MoreOptions>
      <SplitRule s={s} onChange={onChange} disabled={disabled} />
      {limitsFromText(pagesText, mbText) === null && (
        <p
          role="status"
          className="flex items-start gap-2 text-xs text-muted-foreground"
        >
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("rules.limits.needOne")}
        </p>
      )}
    </>
  );
}
