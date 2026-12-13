import { useId, type ReactNode } from "react";
import { CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useLocale } from "./i18n/useLocale";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Piezas compartidas del panel de reglas, hechas con los componentes de shadcn (Label, Select, Switch, Tooltip). */
export const LABEL = "text-xs font-medium text-muted-foreground";
/** Campo compacto: más bajo que el predeterminado de shadcn para que el panel quepa. */
export const FIELD = "h-10 px-2 text-sm md:text-sm";

interface Help {
  /** Nombre corto del tema, para el nombre accesible del «?». */
  topic: string;
  text: ReactNode;
}

/** «?» con la explicación completa en un tooltip: se abre con el foco del teclado y con el puntero. */
function HelpHint({ help }: { help: Help }) {
  const { t } = useLocale();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={t("rules.helpAria", { topic: help.topic })} className="size-5 shrink-0 rounded-full text-muted-foreground hover:text-foreground">
          <CircleHelp className="size-3.5" aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="left" className="max-w-56">
        {help.text}
      </TooltipContent>
    </Tooltip>
  );
}

/** Campo con etiqueta arriba (`Label`, o un texto suelto si `plain`) y, si hay, «?» con la explicación completa. */
export function Field({ label, help, plain, className = "", children }: { label: string; help?: Help; plain?: boolean; className?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 ${className}`}>
      <div className="flex min-h-5 items-center justify-between gap-1">
        {plain ? <span className={LABEL}>{label}</span> : <Label htmlFor={id} className={LABEL}>{label}</Label>}
        {help && <HelpHint help={help} />}
      </div>
      {children(id)}
    </div>
  );
}

/** Opción activada o no: un interruptor con su etiqueta corta y, si hay, «?» con el detalle. */
export function SwitchRule({ label, checked, disabled, onChange, help }: { label: string; checked: boolean; disabled: boolean; onChange: (v: boolean) => void; help?: Help }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-2">
      <Label htmlFor={id} className="min-w-0 flex-1 text-xs leading-snug font-normal text-muted-foreground">
        {label}
      </Label>
      {help && <HelpHint help={help} />}
      <Switch id={id} size="sm" checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

/** Desplegable de una regla a partir de pares [valor, etiqueta]. */
export function SelectRule<V extends string>({ label, value, options, disabled, onChange }: { label: string; value: V; options: readonly (readonly [V, string])[]; disabled: boolean; onChange: (v: V) => void }) {
  return (
    <Field label={label}>
      {(id) => (
        <Select value={value} disabled={disabled} onValueChange={(v) => onChange(v as V)}>
          <SelectTrigger id={id} size="sm" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {options.map(([v, l]) => (
              <SelectItem key={v} value={v}>
                {l}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}
