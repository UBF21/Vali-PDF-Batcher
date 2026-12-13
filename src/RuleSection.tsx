import { useEffect, useRef, type ComponentType, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useLocale } from "./i18n/useLocale";
import { COLLAPSE_MS } from "./motion";

interface RuleSectionProps {
  title: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  /** Resumen de una línea que se ve solo con la sección plegada. */
  summary: string;
  open: boolean;
  /** Alguna regla de la sección difiere del perfil activo. */
  changed?: boolean;
  onToggle: () => void;
  children: ReactNode;
}

/** Tras abrir, lleva a la vista solo lo que haga falta (sin saltos): espera a que termine de crecer y desplaza suave. */
function useRevealWhenOpened(open: boolean) {
  const ref = useRef<HTMLElement>(null);
  const was = useRef(open);
  useEffect(() => {
    const opened = open && !was.current;
    was.current = open;
    if (!opened) return;
    const reduced = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const t = setTimeout(() => ref.current?.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" }), reduced ? 0 : COLLAPSE_MS);
    return () => clearTimeout(t);
  }, [open]);
  return ref;
}

/**
 * Sección plegable del panel de reglas con el Collapsible de shadcn: cabecera-botón (aria-expanded y aria-controls
 * los pone Radix; Intro y Espacio la accionan) y contenido que se anima en altura y solo existe mientras está abierto.
 * El resumen va en una segunda línea bajo el título.
 */
export function RuleSection({ title, icon: Icon, summary, open, changed, onToggle, children }: RuleSectionProps) {
  const ref = useRevealWhenOpened(open);
  const { t } = useLocale();
  return (
    <Collapsible open={open} onOpenChange={onToggle} asChild>
      <section ref={ref} className={`border-t first:border-t-0 ${open ? "bg-muted/30" : ""}`}>
        <h3 className="m-0">
          <CollapsibleTrigger className="flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 focus-visible:outline-none">
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-[13px] font-semibold">
                {title}
                {changed && (
                  <>
                    <span className="size-1.5 rounded-full bg-brand" aria-hidden />
                    <span className="sr-only">{t("rules.srModified")}</span>
                  </>
                )}
              </span>
              {!open && <span className="block truncate text-xs font-normal text-muted-foreground">{summary}</span>}
            </span>
            <ChevronRight className={`size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} aria-hidden />
          </CollapsibleTrigger>
        </h3>
        <CollapsibleContent role="region" aria-label={title} className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 px-3 pb-3 pt-1 motion-safe:in-data-[state=closed]:animate-out motion-safe:in-data-[state=closed]:fade-out motion-safe:in-data-[state=closed]:fill-mode-forwards motion-safe:in-data-[state=open]:animate-in motion-safe:in-data-[state=open]:fade-in">{children}</div>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
