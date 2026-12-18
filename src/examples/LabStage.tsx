// Escenario del laboratorio (spec §3, §5.5 y §7): cola arriba, cinta de flujo y lotes abajo, sobre una cuadrícula de puntos. Las tarjetas
// son hermanas de los lotes (posicionadas por `layoutCards`) para que la MISMA tarjeta vuele de la cola al lote. Con más de 5 lotes el
// contenido hace scroll horizontal y, al abrirse uno, se desplaza para mostrarlo. Presentacional: todo llega por props.
import { memo, useEffect, useMemo, useRef, type RefObject } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useReducedMotion } from "@/useReducedMotion";
import type { ReplayState } from "./events";
import { LabBelt } from "./LabBelt";
import { LabCard } from "./LabCard";
import { useLocale } from "@/i18n/useLocale";
import { LabLot } from "./LabLot";
import { VISIBLE_LOTS, contentWidth, layoutCards } from "./labLayout";
import type { LabPlan } from "./scenarios";
import "./lab-motion.css";

export interface StageProps {
  plan: LabPlan;
  replay: ReplayState;
  /** Reproduciendo: la cinta solo se mueve entonces. */
  playing: boolean;
  /** Documento de ORIGEN seleccionado (`LabDoc.src`) o `null`. */
  selected: number | null;
  /** Debe ser estable (useCallback): las tarjetas memoizadas no se repintan si no cambia. */
  onSelect: (src: number) => void;
}

const EYEBROW = "absolute left-5 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase";

/** Al abrirse un lote nuevo con scroll horizontal, lo trae a la vista (instantáneo con reducir movimiento). */
function useRevealLot(root: RefObject<HTMLDivElement | null>, opened: number, scrolls: boolean): void {
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!scrolls || opened === 0) return;
    const lot = root.current?.querySelector<HTMLElement>(`[data-lot="${opened}"]`);
    lot?.scrollIntoView?.({ inline: "nearest", block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [root, opened, scrolls, reduced]);
}

function LabStageBase({ plan, replay, playing, selected, onSelect }: StageProps) {
  const { t } = useLocale();
  const root = useRef<HTMLDivElement>(null);
  const totalLots = plan.plan.lots.length;
  const rects = useMemo(() => layoutCards(plan.docs, replay, plan.cap), [plan.docs, replay, plan.cap]);
  useRevealLot(root, replay.lots.length, totalLots > VISIBLE_LOTS);
  return (
    <div
      role="group"
      aria-label={t("examples.stage.aria")}
      className="relative h-[480px] overflow-hidden rounded-xl border bg-surface-2 bg-[radial-gradient(circle_at_1px_1px,var(--border)_1px,transparent_0)] bg-size-[22px_22px]"
    >
      <ScrollArea horizontal type="auto" className="size-full">
        <div ref={root} className="relative h-[478px] min-w-full" style={{ width: contentWidth(totalLots, plan.docs.length) }}>
          <span className={`${EYEBROW} top-2.5`}>{t("examples.stage.queue")}</span>
          <LabBelt playing={playing} />
          <span className={`${EYEBROW} top-[108px]`}>{t("examples.stage.lots")}</span>
          {replay.lots.map((lot) => (
            <LabLot key={lot.n} lot={lot} unit={plan.unit} cap={plan.cap} eff={plan.eff} />
          ))}
          {plan.docs.map((d, i) => (
            <LabCard key={d.name} {...cardProps(plan, replay, rects[i]!, i)} selected={!rects[i]!.inLot && selected === d.src} onSelect={onSelect} />
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

/** Todo lo de una tarjeta menos `selected` y `onSelect`: valores primitivos para que `memo` compare por valor. */
function cardProps(plan: LabPlan, replay: ReplayState, r: ReturnType<typeof layoutCards>[number], i: number) {
  const d = plan.docs[i]!;
  return {
    name: d.name,
    value: d.v,
    unit: plan.unit,
    src: d.src,
    x: r.x,
    y: r.y, // i18n-ignore
    w: r.w,
    h: r.h,
    inLot: r.inLot,
    exceeds: r.inLot && d.v > plan.cap,
    shake: replay.nofitDoc === i,
    advanced: replay.jumped[i] !== undefined,
  };
}

export const LabStage = memo(LabStageBase);
