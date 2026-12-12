import { Check, Loader, Merge, Save, Scissors, Search } from "lucide-react";
import { cn } from "@/lib/utils";

const STEPS = [
  { label: "Analizar", Icon: Search },
  { label: "Agrupar", Icon: Scissors },
  { label: "Unir", Icon: Merge },
  { label: "Guardar", Icon: Save },
];

/**
 * Indicador de fases del proceso (referencia 02). Refleja lo que el motor anuncia de verdad: sin noticias todo espera (-1);
 * las fases pasadas quedan marcadas, la actual gira y las siguientes esperan.
 */
export function RunPhases({ current, paused }: { current: number; paused: boolean }) {
  return (
    <ol aria-label="Fases de la unión" className="inline-flex max-w-full items-center gap-2 self-start overflow-hidden rounded-full border bg-card py-1 pr-4 pl-1 shadow-xs">
      {STEPS.map(({ label, Icon }, k) => {
        const done = k < current;
        const cur = k === current;
        return (
          <li key={label} data-state={done ? "done" : cur ? "active" : "pending"} aria-current={cur ? "step" : undefined} className="flex items-center gap-2">
            {k > 0 && (
              <span aria-hidden className="h-0.5 w-5 overflow-hidden rounded-full bg-border max-[900px]:w-2">
                <span className={cn("block h-full origin-left bg-primary transition-transform duration-300 ease-out motion-reduce:transition-none", k <= current ? "scale-x-100" : "scale-x-0")} />
              </span>
            )}
            <span
              className={cn(
                "grid size-7 place-items-center rounded-full transition-colors duration-200",
                done || cur ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                cur && "shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_25%,transparent)]",
              )}
            >
              {done ? <Check className="size-4" aria-hidden /> : cur && !paused ? <Loader className="size-4 motion-safe:animate-spin" aria-hidden /> : <Icon className="size-4" aria-hidden />}
            </span>
            <span className={cn("text-sm font-medium max-[720px]:sr-only", cur ? "text-foreground" : done ? "text-muted-foreground" : "text-muted-foreground")}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}
