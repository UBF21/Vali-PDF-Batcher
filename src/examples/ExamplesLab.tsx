// Raíz del laboratorio de ejemplos de la Ayuda: compone el diseño de la spec §3 sobre `useLab` y atiende el teclado local (§5.3).
import { useCallback, useMemo } from "react";
import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { finalLots, summarize, type Summary } from "./events";
import { LabNarration } from "./LabNarration";
import { LabPlayer } from "./LabPlayer";
import { LabResult } from "./LabResult";
import { LabRule } from "./LabRule";
import { LabStage } from "./LabStage";
import { LabStats } from "./LabStats";
import { LabTabs } from "./LabTabs";
import { LabToolbar } from "./LabToolbar";
import { labKeyAction, type LabKeyAction } from "./labKeys";
import { narrate } from "./narration";
import { narrationText } from "./narrationText";
import { buildLabPlan } from "./scenarios";
import { useLab, type UseLab } from "./useLab";

/** Resumen final del plan; en «Adelantar» con el interruptor encendido lleva el relleno del mismo plan sin adelantar. */
function useSummary({ tab, def, data, labPlan }: UseLab): Summary {
  const { events } = labPlan.plan;
  return useMemo(() => {
    const before = def.lookahead && data.look ? summarize(buildLabPlan(tab, { ...data, look: false }).plan.events, def.unit, data.cap).fill : null;
    return summarize(events, labPlan.unit, labPlan.cap, before);
  }, [tab, def, data, events, labPlan.unit, labPlan.cap]);
}

const KEY_RUN: Record<LabKeyAction, (lab: UseLab) => void> = {
  toggle: (l) => l.togglePlay(),
  prev: (l) => l.prev(),
  next: (l) => l.next(),
  start: (l) => l.restart(),
  end: (l) => l.end(),
};

/** Lo que se calcula a partir del plan: resumen por evento (nombre accesible de los segmentos), resumen final y narración del paso. */
function useDerived(lab: UseLab) {
  const { t } = useTranslation();
  const { labPlan, replay } = lab;
  const { events } = labPlan.plan;
  const ctx = useMemo(() => ({ docs: labPlan.docs, unit: labPlan.unit, cap: labPlan.cap, eff: labPlan.eff }), [labPlan]);
  const summaries = useMemo(() => events.map((e) => narrationText(t, narrate(e, ctx))), [events, ctx, t]);
  const lots = useMemo(() => finalLots(events, labPlan.unit), [events, labPlan.unit]);
  return { events, summaries, lots, summary: useSummary(lab), narration: narrate(replay.last, ctx) };
}

/** Teclado SOLO del contenedor: se detiene aquí para no disparar los atajos globales de la app. */
function keyHandler(lab: UseLab) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const action = labKeyAction(e);
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    KEY_RUN[action](lab);
  };
}

function Toolbar({ lab }: { lab: UseLab }) {
  return (
    <LabToolbar
      def={lab.def} data={lab.data} selected={lab.selected} seed={lab.seed}
      onStepCap={lab.stepCap} onSetCap={lab.setCap} onLook={lab.setLook} onStepDoc={lab.stepDoc}
      onRemoveDoc={lab.removeDoc} onAdd={lab.addDoc} onRandom={lab.random} onReset={lab.reset}
    />
  );
}

export function ExamplesLab() {
  const { t } = useTranslation();
  const lab = useLab();
  const d = useDerived(lab);
  const { select } = lab;
  const onSelect = useCallback((src: number) => select(src), [select]);
  const { labPlan, step } = lab;
  return (
    <section aria-label={t("examples.lab.aria")} tabIndex={0} onKeyDown={keyHandler(lab)} className="flex flex-col gap-4 rounded-xl border bg-card p-4">
      <LabTabs tab={lab.tab} onTab={lab.setTab} onSuggest={lab.suggest} />
      <LabRule tab={lab.tab} />
      <Toolbar lab={lab} />
      <LabStage plan={labPlan} replay={lab.replay} playing={lab.playing} selected={lab.selected} onSelect={onSelect} />
      <LabPlayer
        events={d.events} step={step} playing={lab.playing} speed={lab.speed} summaries={d.summaries}
        onRestart={lab.restart} onBack={lab.prev} onTogglePlay={lab.togglePlay} onForward={lab.next} onGo={lab.goTo} onSpeed={lab.setSpeed}
      />
      <LabNarration step={step} total={d.events.length} narration={d.narration} />
      <LabResult done={d.events.length > 0 && step >= d.events.length} lots={d.lots} unit={labPlan.unit} />
      <LabStats summary={d.summary} unit={labPlan.unit} docCount={labPlan.docs.length} lookahead={lab.def.lookahead} lookOn={lab.data.look} />
    </section>
  );
}
