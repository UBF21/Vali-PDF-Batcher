// Barra de controles del laboratorio (spec §3.4): tope (− valor + y atajos), interruptor «Adelantar» (solo en esa pestaña),
// editor del documento seleccionado y, a la derecha, «+ Añadir», «Aleatorio» (con su semilla) y «Restablecer».
import NumberFlow from "@number-flow/react";
import { Dices, Minus, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/Hint";
import { LabDocEditor } from "./LabDocEditor";
import { unitKey } from "./narration";
import { useLocale } from "@/i18n/useLocale";

type LabT = ReturnType<typeof useLocale>["t"];
import { LOOKAHEAD_K, MAX_DOCS, MAX_VALUE, minCap, type ScenarioData, type ScenarioDef } from "./scenarios";

export interface LabToolbarProps {
  def: ScenarioDef;
  data: ScenarioData;
  /** Documento seleccionado en la cola (índice de origen) o `null`. */
  selected: number | null;
  /** La semilla de la próxima pulsación de «Aleatorio». */
  seed: number;
  onStepCap: (dir: 1 | -1) => void;
  onSetCap: (cap: number) => void;
  onLook: (on: boolean) => void;
  onStepDoc: (i: number, dir: 1 | -1) => void;
  onRemoveDoc: (i: number) => void;
  onAdd: () => void;
  onRandom: () => void;
  onReset: () => void;
}

const FORMAT = { maximumFractionDigits: 1 } as const;
const PRESET = "h-10 min-w-12 rounded-xl px-3 text-[13px] font-semibold text-muted-foreground";
const PRESET_ON = "border-primary bg-primary/10 text-primary hover:bg-primary/10";
const GHOST = "rounded-xl text-muted-foreground hover:text-foreground";

type StepperProps = Pick<LabToolbarProps, "def" | "data" | "onStepCap" | "onSetCap"> & { t: LabT; locale: string };

function CapStepper({ def, data, onStepCap, onSetCap, t, locale }: StepperProps) {
  const less = t("examples.cap.less");
  const more = t("examples.cap.more");
  const title = t(`examples.cap.${def.unit}`);
  return (
    <div role="group" aria-label={title} className="flex flex-wrap items-center gap-2">
      <span className="mr-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</span>
      <Hint label={less}>
        <Button variant="outline" size="icon" aria-label={less} disabled={data.cap <= minCap(def)} onClick={() => onStepCap(-1)} className="rounded-xl"><Minus aria-hidden /></Button>
      </Hint>
      <span className="flex min-w-21 items-baseline justify-center gap-1 text-xl font-semibold tabular-nums">
        <NumberFlow value={data.cap} locales={locale} format={FORMAT} />
        <span className="text-xs font-normal text-muted-foreground">{t(unitKey(def.unit), { count: data.cap })}</span>
      </span>
      <Hint label={more}>
        <Button variant="outline" size="icon" aria-label={more} disabled={data.cap >= MAX_VALUE} onClick={() => onStepCap(1)} className="rounded-xl"><Plus aria-hidden /></Button>
      </Hint>
      {def.presets.map((p) => (
        <Button key={p} variant="outline" aria-pressed={data.cap === p} onClick={() => onSetCap(p)} className={`${PRESET} ${data.cap === p ? PRESET_ON : ""}`}>
          {t(`examples.preset.${def.unit}`, { count: p })}
        </Button>
      ))}
    </div>
  );
}

function LookSwitch({ on, onLook, t }: { on: boolean; onLook: (on: boolean) => void; t: LabT }) {
  return (
    <div className="flex items-center gap-3 border-l pl-4 max-[900px]:border-l-0 max-[900px]:pl-0">
      <Switch id="lab-look" checked={on} onCheckedChange={onLook} aria-label={t("examples.look.aria")} />
      <Label htmlFor="lab-look" className="font-medium">
        {t("examples.look.label")}
        <span className="font-normal text-muted-foreground"> · {t("examples.look.k", { count: LOOKAHEAD_K })}</span>
      </Label>
    </div>
  );
}

export function LabToolbar(p: LabToolbarProps) {
  const { t, locale } = useLocale();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <CapStepper def={p.def} data={p.data} onStepCap={p.onStepCap} onSetCap={p.onSetCap} t={t} locale={locale} />
      {p.def.lookahead && <LookSwitch on={p.data.look} onLook={p.onLook} t={t} />}
      <span className="flex-1" />
      <LabDocEditor def={p.def} vals={p.data.vals} index={p.selected} onStep={p.onStepDoc} onRemove={p.onRemoveDoc} />
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="ghost" disabled={p.data.vals.length >= MAX_DOCS} onClick={p.onAdd} className={GHOST}><Plus aria-hidden />{t("examples.add")}</Button>
        <Button variant="ghost" onClick={p.onRandom} className={GHOST}>
          <Dices aria-hidden />{t("examples.random")}
          <span className="text-xs tabular-nums opacity-70">{t("examples.seed", { seed: p.seed })}</span>
        </Button>
        <Button variant="ghost" onClick={p.onReset} className={GHOST}><RotateCcw aria-hidden />{t("examples.reset")}</Button>
      </div>
    </div>
  );
}
