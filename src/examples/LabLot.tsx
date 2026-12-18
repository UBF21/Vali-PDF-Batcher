// Lote del laboratorio (spec §4.4 y §7): 160 px de ancho, cabecera con anillo de progreso, carril con rayas, línea de holgura en el
// tope efectivo, insignia de estado y, al cerrarse, el sello y las partículas (no en «Excede»). Las tarjetas NO son hijas: vuelan
// desde la cola como hermanas dentro del escenario. Se monta al abrirse el lote (y ahí hace su entrada); cambiar de abierto a
// cerrado cambia la clase del cuerpo y reinicia el pulso, así que volver atrás y avanzar lo repite.
import NumberFlow from "@number-flow/react";
import { Check } from "lucide-react";
import { memo, type CSSProperties } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { LabUnit, LotStatus, LotView } from "./events";
import { useLocale } from "@/i18n/useLocale";
import { LOT_H, LOT_TOP, LOT_W, TRACK_H, TRACK_TOP, formatLabNumber, lotX } from "./labLayout";
import { unitKey } from "./narration";
import "./lab-motion.css";

export interface LabLotProps {
  lot: LotView;
  unit: LabUnit;
  /** Tope visible y efectivo (tope × (1 − holgura)) en la unidad del laboratorio. */
  cap: number;
  eff: number;
}

const RING = 88;
const SPARK_COLORS = ["bg-success", "bg-warning", "bg-primary", "bg-muted-foreground"];
/** 12 partículas: ángulo repartido, 54–102 px de recorrido y retrasos de 0 a 135 ms (spec §7). */
const SPARKS = Array.from({ length: 12 }, (_, q) => {
  const a = (q / 12) * Math.PI * 2 + 0.2;
  const r = 54 + (q % 3) * 26;
  return { id: q, dx: Math.round(Math.cos(a) * r), dy: Math.round(Math.sin(a) * r), delay: 100 + (q % 4) * 45, color: SPARK_COLORS[q % 4]! };
});

const BODY: Record<LotStatus, string> = {
  open: "border-dashed border-input bg-card",
  sealed:
    "lab-lot-seal border-solid border-success/45 bg-[color-mix(in_srgb,var(--success)_7%,var(--card))] shadow-[0_0_0_5px_color-mix(in_srgb,var(--success)_10%,transparent),0_14px_30px_-14px_color-mix(in_srgb,var(--success)_70%,transparent)]",
  excess:
    "lab-lot-seal border-solid border-destructive/45 bg-[color-mix(in_srgb,var(--destructive)_6%,var(--card))] shadow-[0_0_0_5px_color-mix(in_srgb,var(--destructive)_9%,transparent)]",
};
const RING_STROKE: Record<LotStatus, string> = { open: "stroke-primary", sealed: "stroke-success", excess: "stroke-destructive" };
const BADGE: Record<LotStatus, { key: "examples.lot.open" | "examples.lot.sealed" | "examples.lot.excess"; cls: string; variant: "secondary" | "destructive" }> = {
  open: { key: "examples.lot.open", cls: "bg-accent text-muted-foreground", variant: "secondary" },
  sealed: { key: "examples.lot.sealed", cls: "bg-success/15 text-success", variant: "secondary" },
  excess: { key: "examples.lot.excess", cls: "", variant: "destructive" },
};

function Ring({ fill, status }: { fill: number; status: LotStatus }) {
  const offset = RING * (1 - Math.min(1, Math.max(0, fill)));
  return (
    <svg aria-hidden width="36" height="36" viewBox="0 0 36 36" className="-rotate-90 flex-none">
      <circle cx="18" cy="18" r="14" className="fill-none stroke-accent" strokeWidth="3.5" />
      <circle
        cx="18"
        cy="18"
        r="14"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeDasharray={RING}
        style={{ strokeDashoffset: offset }}
        className={cn("fill-none transition-[stroke-dashoffset,stroke] duration-900 ease-out-expo", RING_STROKE[status])}
      />
    </svg>
  );
}

function Stamp({ status }: { status: LotStatus }) {
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "lab-seal absolute right-2.5 bottom-2.5 grid size-[30px] place-items-center rounded-full text-background",
          status === "excess" ? "bg-destructive shadow-[0_6px_14px_-4px_var(--destructive)]" : "bg-success shadow-[0_6px_14px_-4px_var(--success)]",
        )}
      >
        <Check className="size-4" strokeWidth={3} />
      </span>
      {status === "sealed" && SPARKS.map((s) => <Spark key={s.id} s={s} />)}
    </>
  );
}

function Spark({ s }: { s: (typeof SPARKS)[number] }) {
  const vars = { "--dx": `${s.dx}px`, "--dy": `${s.dy}px`, "--delay": `${s.delay}ms` } as CSSProperties;
  return <span aria-hidden style={vars} className={cn("lab-spark pointer-events-none absolute right-[25px] bottom-[25px] size-1.5 rounded-full", s.color)} />;
}

function Header({ lot, unit, cap }: Pick<LabLotProps, "lot" | "unit" | "cap">) {
  const { t, locale } = useLocale();
  const digits = unit === "mb" ? 1 : 0;
  const of = t("examples.lot.of", { cap: formatLabNumber(locale, cap, unit), unit: t(unitKey(unit), { count: cap }) });
  return (
    <div className="absolute inset-x-3 top-2.5 flex items-center gap-2.5">
      <Ring fill={lot.acc / cap} status={lot.status} />
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="text-[13px] font-semibold">{t("examples.lot.title", { n: lot.n })}</span>
        <span className="text-[11.5px] whitespace-nowrap text-muted-foreground tabular-nums">
          <NumberFlow value={lot.acc} locales={locale} format={{ minimumFractionDigits: digits, maximumFractionDigits: digits }} /> {of}
        </span>
      </div>
    </div>
  );
}

function LabLotBase({ lot, unit, cap, eff }: LabLotProps) {
  const { t } = useLocale();
  const badge = BADGE[lot.status];
  return (
    <div
      role="group"
      aria-label={t("examples.lot.title", { n: lot.n })}
      data-lot={lot.n}
      data-status={lot.status}
      className="lab-lot-in pointer-events-none absolute"
      style={{ left: lotX(lot.n), top: LOT_TOP, width: LOT_W, height: LOT_H }}
    >
      <div className={cn("absolute inset-0 rounded-2xl border-[1.5px] shadow-xs transition-[border-color,background-color,box-shadow] duration-500 ease-out-expo", BODY[lot.status])}>
        <Header lot={lot} unit={unit} cap={cap} />
        <div className="absolute inset-x-2 rounded-lg bg-[repeating-linear-gradient(180deg,var(--muted)_0_11px,var(--accent)_11px_22px)] shadow-[inset_0_0_0_1px_var(--border)]" style={{ top: TRACK_TOP, height: TRACK_H }} />
        {eff < cap && <div aria-hidden className="absolute inset-x-2 border-t-2 border-dashed border-warning" style={{ top: TRACK_TOP + TRACK_H * (eff / cap) }} />}
        <Badge variant={badge.variant} className={cn("absolute bottom-3 left-3", badge.cls)}>
          {t(badge.key)}
        </Badge>
        {lot.status !== "open" && <Stamp status={lot.status} />}
      </div>
    </div>
  );
}

export const LabLot = memo(LabLotBase);
