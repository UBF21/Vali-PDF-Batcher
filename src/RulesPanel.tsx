import type { ReactNode } from "react";
import { ArrowUpDown, FolderOutput, SlidersHorizontal, Sparkles } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type DocInfo, type PlanStats, type RuleSection as SectionId, type Settings } from "./types";
import { LimitsSection, ProfilePicker, type PanelProfiles } from "./RulesLimits";
import { ExtrasSection, OrderSection } from "./RulesMore";
import { OutputSection } from "./RulesOutput";
import { RuleSection } from "./RuleSection";
import { changedSections } from "./rulesDirty";
import { summaryOf } from "./rulesSummary";
import { fadeMask, useScrollEdges } from "./useScrollEdges";

export type { PanelProfiles } from "./RulesLimits";

interface RulesPanelProps {
  s: Settings;
  onChange: (n: Settings) => void;
  disabled: boolean;
  profiles?: PanelProfiles;
  /** Estadísticas del plan vigente (para el aviso de «optimizar relleno»). */
  stats?: PlanStats | null;
  /** Documentos cargados y contraseñas de sesión (para contar cuántas páginas cambiaría «Tamaño de página»). */
  docs?: DocInfo[];
  passwords?: Record<string, string>;
}

const TITLE_KEY = { limits: "rules.section.limits", order: "rules.section.order", output: "rules.section.output", extras: "rules.section.extras" } as const satisfies Record<SectionId, string>;
const ICONS = { limits: SlidersHorizontal, order: ArrowUpDown, output: FolderOutput, extras: Sparkles } as const;

/**
 * Abrir una sección cierra las demás (acordeón exclusivo: el panel no crece sin medida); cerrar una la quita de la lista.
 * Ajustes guardados con varias abiertas se respetan hasta que se toque una cabecera.
 */
const nextOpen = (open: SectionId[], id: SectionId): SectionId[] => (open.includes(id) ? open.filter((x) => x !== id) : [id]);

/**
 * Panel de reglas: cabecera «Reglas» fija y, debajo, el acordeón con scroll interno oculto y bordes difuminados.
 * Que el panel se vea o no (y su ancho) lo decide BatchView con el botón «Reglas» de la barra de destino y el
 * ResizablePanelGroup: aquí no hay lógica de ventana, y la altura nunca hace crecer la página.
 */
export function RulesPanel({ s, onChange, disabled, profiles, stats, docs, passwords }: RulesPanelProps) {
  const { t } = useLocale();
  const scroller = useScrollEdges<HTMLDivElement>();
  const toggle = (id: SectionId) => onChange({ ...s, rulesOpen: nextOpen(s.rulesOpen, id) });
  const changed = changedSections(s, profiles?.baseRules);
  const common = { s, onChange, disabled, stats, docs, passwords };
  const section = (id: SectionId, body: ReactNode) => (
    <RuleSection key={id} title={t(TITLE_KEY[id])} icon={ICONS[id]} changed={changed.includes(id)} summary={summaryOf(id, s)} open={s.rulesOpen.includes(id)} onToggle={() => toggle(id)}>
      {body}
    </RuleSection>
  );
  return (
    <TooltipProvider delayDuration={300}>
      <aside className="flex h-full min-h-0 flex-col bg-card" aria-label={t("rules.title")}>
        <div className="grid shrink-0 gap-2 px-3 pt-2 pb-2.5">
          <h2 className="text-sm font-semibold">{t("rules.title")}</h2>
          {profiles && <ProfilePicker profiles={profiles} disabled={disabled} />}
        </div>
        {/* Scroll nativo justificado: máscara de desvanecimiento en los bordes + overflowAnchor/overscroll propios; ScrollArea no admite ese comportamiento. */}
        <div
          id="reglas-cuerpo"
          ref={scroller.ref}
          onScroll={scroller.onScroll}
          style={{ overflowAnchor: "none", scrollbarWidth: "none", ...fadeMask(scroller.edges.top, scroller.edges.bottom) }}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t [&::-webkit-scrollbar]:hidden"
        >
          {section("limits", <LimitsSection {...common} />)}
          {section("order", <OrderSection {...common} />)}
          {section("output", <OutputSection {...common} />)}
          {section("extras", <ExtrasSection {...common} />)}
        </div>
      </aside>
    </TooltipProvider>
  );
}
