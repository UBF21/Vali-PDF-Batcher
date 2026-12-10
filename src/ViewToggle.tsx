import { useRef } from "react";
import type { KeyboardEvent } from "react";
import { LayoutGrid, List } from "lucide-react";
import type { ViewMode } from "./types";

const OPTIONS: { value: ViewMode; label: string; icon: typeof List }[] = [
  { value: "list", label: "Lista", icon: List },
  { value: "thumbs", label: "Miniaturas", icon: LayoutGrid },
];

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

function ViewOption({
  option: { label, icon: Icon },
  checked,
  onSelect,
  onKeyDown,
  refCb,
}: {
  option: (typeof OPTIONS)[number];
  checked: boolean;
  onSelect: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
  refCb: (el: HTMLButtonElement | null) => void;
}) {
  return (
    <button
      ref={refCb}
      type="button"
      role="radio"
      aria-checked={checked}
      tabIndex={checked ? 0 : -1}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className="inline-flex min-h-8 items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none aria-checked:bg-card aria-checked:text-foreground aria-checked:shadow-[0_0_0_1px_var(--border)] motion-reduce:transition-none"
    >
      <Icon className="size-4" aria-hidden />
      {label}
    </button>
  );
}

/**
 * Conmutador «Lista / Miniaturas» (spec §5.15): un grupo de opciones excluyentes (patrón radiogroup del WAI-ARIA) con
 * flechas del teclado y un solo tabulador (la opción activa). Pulsar la vista ya activa no hace nada: siempre hay una vista.
 */
export function ViewToggle({ value, onChange }: { value: ViewMode; onChange: (v: ViewMode) => void }) {
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const choose = (v: ViewMode) => v !== value && onChange(v);
  const onKeyDown = (e: KeyboardEvent, index: number) => {
    const step = STEP[e.key];
    if (!step) return;
    e.preventDefault();
    const next = (index + step + OPTIONS.length) % OPTIONS.length;
    items.current[next]?.focus();
    choose(OPTIONS[next].value);
  };
  return (
    <div role="radiogroup" aria-label="Vista" className="inline-flex gap-1 rounded-xl bg-muted p-1">
      {OPTIONS.map((o, i) => (
        <ViewOption key={o.value} option={o} checked={o.value === value} onSelect={() => choose(o.value)} onKeyDown={(e) => onKeyDown(e, i)} refCb={(el) => {
            items.current[i] = el;
          }} />
      ))}
    </div>
  );
}
