import { useEffect, useId, useState, type ReactNode } from "react";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { TextTip } from "@/components/Hint";
import { useLocale } from "../i18n/useLocale";

/** Un grupo de filas con su título (el mismo aspecto que Ajustes). */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <h2 id={id} className="border-b bg-muted/40 px-4 py-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h2>
      <div className="divide-y">{children}</div>
    </section>
  );
}

/** Una fila: nombre y explicación a la izquierda, el control a la derecha. */
export function Row({ label, help, htmlFor, children }: { label: string; help: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-64">
        {htmlFor ? (
          <Label htmlFor={htmlFor} className="text-sm font-medium">
            {label}
          </Label>
        ) : (
          <span className="text-sm font-medium">{label}</span>
        )}
        <p className="mt-0.5 text-sm text-muted-foreground">{help}</p>
      </div>
      <div className="flex max-w-full min-w-0 shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

export function SwitchRow({ label, help, checked, disabled, onChange }: { label: string; help: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <Row label={label} help={help} htmlFor={id}>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </Row>
  );
}

/** Una carpeta elegida con el selector del sistema: la ruta (recortada, completa en el consejo) y «Elegir…». */
export function FolderRow({ label, help, value, disabled, onPick }: { label: string; help: string; value: string; disabled?: boolean; onPick: () => void }) {
  const { t } = useLocale();
  return (
    <Row label={label} help={help}>
      <TextTip tip={value || undefined} className="max-w-64 truncate text-sm text-muted-foreground">
        {value || t("watch.none")}
      </TextTip>
      <Button type="button" variant="outline" size="lg" disabled={disabled} onClick={onPick} aria-label={`${t("watch.choose")} ${label}`}>
        <FolderOpen aria-hidden />
        {t("watch.choose")}
      </Button>
    </Row>
  );
}

/** Un número entero acotado: se escribe libre y se confirma (acotado) al salir del campo o con Intro. */
export function NumberRow({ label, help, value, min, max, disabled, onChange }: { label: string; help: string; value: number; min: number; max: number; disabled?: boolean; onChange: (n: number) => void }) {
  const id = useId();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(text));
    const next = Number.isFinite(n) && text.trim() !== "" ? Math.min(max, Math.max(min, n)) : value;
    setText(String(next));
    if (next !== value) onChange(next);
  };
  return (
    <Row label={label} help={help} htmlFor={id}>
      <Input id={id} type="number" inputMode="numeric" min={min} max={max} className="w-28" value={text} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
    </Row>
  );
}
