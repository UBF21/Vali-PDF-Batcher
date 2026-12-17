import { Check, Loader, Merge, Save, Scissors, Search, type LucideIcon } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { cn } from "@/lib/utils";

const STEPS = [
  { key: "run.phase.analyze", Icon: Search },
  { key: "run.phase.group", Icon: Scissors },
  { key: "run.phase.merge", Icon: Merge },
  { key: "run.phase.save", Icon: Save },
] as const;

type StepState = "done" | "active" | "pending";

/** Icono de la insignia: comprobado al terminar (entra con `popi`), girando la actual y el propio de la fase si espera o está en pausa. */
function StepIcon({ state, paused, Icon }: { state: StepState; paused: boolean; Icon: LucideIcon }) {
  if (state === "done") return <Check className="run-popi size-4" aria-hidden />;
  if (state === "active" && !paused) return <Loader className="size-4 motion-safe:animate-spin" aria-hidden />;
  return <Icon className="size-4" aria-hidden />;
}

/** Conector de 32 × 2 px entre fases que se llena (400 ms) al llegar a la siguiente. */
function Link({ filled }: { filled: boolean }) {
  return (
    <span aria-hidden data-slot="phase-link" className="h-0.5 w-8 overflow-hidden rounded-full bg-border max-[900px]:w-2">
      <span className={cn("block h-full origin-left bg-primary transition-transform duration-[400ms] ease-[cubic-bezier(.16,1,.3,1)] motion-reduce:transition-none", filled ? "scale-x-100" : "scale-x-0")} />
    </span>
  );
}

function Step({ k, current, paused }: { k: number; current: number; paused: boolean }) {
  const { t } = useLocale();
  const { key, Icon } = STEPS[k];
  const state: StepState = k < current ? "done" : k === current ? "active" : "pending";
  const lit = state !== "pending";
  return (
    <li data-state={state} aria-current={state === "active" ? "step" : undefined} className="flex items-center gap-2">
      {k > 0 && <Link filled={k <= current} />}
      <span
        data-slot="phase-badge"
        className={cn("grid size-8 place-items-center rounded-full transition-colors duration-200", lit ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground", state === "active" && "shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_25%,transparent)]")}
      >
        <StepIcon state={state} paused={paused} Icon={Icon} />
      </span>
      <span className={cn("text-sm font-medium max-[720px]:sr-only", state === "active" ? "text-foreground" : "text-muted-foreground")}>{t(key)}</span>
    </li>
  );
}

/**
 * Indicador de fases del proceso (referencia 02, `.phs`: insignias de 32 px, conectores de 32 × 2 px y marca que aparece con
 * `popi`). Refleja lo que el motor anuncia de verdad: sin noticias todo espera (-1); las fases pasadas quedan marcadas, la actual
 * gira y las siguientes esperan; con 4 (cierre) todas están hechas.
 */
export function RunPhases({ current, paused }: { current: number; paused: boolean }) {
  const { t } = useLocale();
  return (
    <ol aria-label={t("run.phasesAria")} className="inline-flex max-w-full items-center gap-2 self-start overflow-hidden rounded-full border bg-card py-1.5 pr-4 pl-1.5 shadow-xs">
      {STEPS.map(({ key }, k) => (
        <Step key={key} k={k} current={current} paused={paused} />
      ))}
    </ol>
  );
}
