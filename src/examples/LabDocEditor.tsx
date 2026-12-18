// Editor del documento seleccionado (nombre, − valor +, quitar) o, sin selección, la pista para elegir uno (spec §5.1).
import NumberFlow from "@number-flow/react";
import { Minus, MousePointerClick, Plus, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/Hint";
import { unitKey } from "./narration";
import { useLocale } from "@/i18n/useLocale";
import { MAX_VALUE, MIN_DOCS, docName, type ScenarioDef } from "./scenarios";

export interface LabDocEditorProps {
  def: ScenarioDef;
  /** Valores de todos los documentos (en la unidad del escenario). */
  vals: readonly number[];
  /** Índice del documento seleccionado; `null` muestra la pista. */
  index: number | null;
  onStep: (i: number, dir: 1 | -1) => void;
  onRemove: (i: number) => void;
}

const FORMAT = { maximumFractionDigits: 1 } as const;

/** Botón de icono de 40 px con su consejo y su nombre accesible. */
function IconBtn({ label, disabled, ghost, onClick, children }: { label: string; disabled: boolean; ghost?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Hint label={label}>
      <Button variant={ghost ? "ghost" : "outline"} size="icon" aria-label={label} disabled={disabled} onClick={onClick} className={ghost ? "rounded-xl text-muted-foreground" : "rounded-xl"}>
        {children}
      </Button>
    </Hint>
  );
}

function Selected({ def, vals, index, onStep, onRemove }: LabDocEditorProps & { index: number }) {
  const { t, locale } = useLocale();
  const name = docName(index);
  const value = vals[index] ?? 0;
  return (
    <div role="group" aria-label={t("examples.doc.group", { name })} className="flex items-center gap-2 rounded-xl border bg-surface-2 py-1 pr-1 pl-3">
      <span className="font-semibold">{name}</span>
      <IconBtn label={t("examples.doc.less", { name })} disabled={value <= def.valStep} onClick={() => onStep(index, -1)}><Minus aria-hidden /></IconBtn>
      <span className="flex min-w-16 items-baseline justify-center gap-1 font-semibold tabular-nums">
        <NumberFlow value={value} locales={locale} format={FORMAT} />
        <span className="text-xs font-normal text-muted-foreground">{t(unitKey(def.unit), { count: value })}</span>
      </span>
      <IconBtn label={t("examples.doc.more", { name })} disabled={value >= MAX_VALUE} onClick={() => onStep(index, 1)}><Plus aria-hidden /></IconBtn>
      <IconBtn ghost label={t("examples.doc.remove", { name })} disabled={vals.length <= MIN_DOCS} onClick={() => onRemove(index)}><Trash2 aria-hidden /></IconBtn>
    </div>
  );
}

export function LabDocEditor(props: LabDocEditorProps) {
  const { t } = useLocale();
  const { index, vals } = props;
  if (index !== null && index < vals.length) return <Selected {...props} index={index} />;
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-muted-foreground">
      <MousePointerClick aria-hidden className="size-4 shrink-0" />
      {t("examples.doc.hint")}
    </span>
  );
}
