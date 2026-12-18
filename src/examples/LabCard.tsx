// Tarjeta PDF del laboratorio (spec §4.3): hoja con esquina doblada y 3 líneas, nombre y tamaño sobre un degradado del color del
// documento. Es la MISMA tarjeta en la cola (botón) y en el lote (div): al pasar de uno a otro solo cambian left/top/width/height y
// la transición las mueve (900 ms), no se desmonta. Memoizada: un paso solo re-renderiza las tarjetas cuyo rectángulo o estado cambió.
import { ArrowUp } from "lucide-react";
import { memo, type CSSProperties, type ReactNode } from "react";
import { Toggle } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";
import { docColor } from "./docColors";
import type { LabUnit } from "./events";
import { useLocale } from "@/i18n/useLocale";
import { COMPACT_BELOW, formatLabNumber } from "./labLayout";
import { unitKey } from "./narration";
import "./lab-motion.css";

export interface LabCardProps {
  /** Nombre visible («A», «B_parte1»). Nunca se traduce. */
  name: string;
  /** Tamaño en la unidad del laboratorio. */
  value: number;
  unit: LabUnit;
  /** Documento de origen: da el color (las piezas de un partido lo comparten) y es lo que selecciona la cola. */
  src: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** En un lote (div, sin interacción) o en la cola (botón). */
  inLot: boolean;
  selected: boolean;
  /** Excede el tope por sí solo: anillo y chip `destructive`. */
  exceeds: boolean;
  /** Acaba de «no caber»: sacudida. */
  shake: boolean;
  /** Se adelantó a otros documentos (chip «Adelantado»). */
  advanced: boolean;
  onSelect: (src: number) => void;
}

const SHADOW =
  "shadow-[inset_0_1px_0_rgb(255_255_255/.28),inset_0_-10px_18px_-14px_rgb(0_0_0/.4),0_0_0_1px_rgb(0_0_0/.08),0_1px_2px_rgb(16_24_40/.18),0_8px_16px_-8px_rgb(16_24_40/.45)]";
const SHADOW_SELECTED = "shadow-[0_0_0_2px_var(--card),0_0_0_4px_var(--foreground),0_10px_20px_-8px_rgb(16_24_40/.5)]";
const SHADOW_EXCESS =
  "shadow-[inset_0_0_0_2px_rgb(255_255_255/.55),0_0_0_2px_var(--destructive),0_8px_18px_-8px_color-mix(in_srgb,var(--destructive)_60%,transparent)]";
/** Posición y tamaño 900 ms; sombra y elevación al pasar el puntero 150 ms. */
const MOTION =
  "[transition-property:left,top,width,height,opacity,box-shadow,translate] [transition-duration:900ms,900ms,900ms,900ms,900ms,150ms,150ms] [transition-timing-function:var(--ease-out-expo)]";

function Paper({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      style={{ color }}
      className="relative flex h-[26px] w-5 flex-none flex-col justify-center gap-[3px] rounded-[3px_7px_3px_3px] bg-linear-[160deg] from-white to-white/85 px-1 shadow-[0_1px_2px_rgb(0_0_0/.28)] after:absolute after:top-0 after:right-0 after:size-[7px] after:rounded-bl-[3px] after:bg-[linear-gradient(225deg,transparent_50%,rgb(0_0_0/.16)_50%)] after:content-['']"
    >
      <b className="block h-0.5 rounded-[1px] bg-current opacity-55" />
      <b className="block h-0.5 rounded-[1px] bg-current opacity-55" />
      <b className="block h-0.5 rounded-[1px] bg-current opacity-55" />
    </span>
  );
}

/** `iconOnly`: la tarjeta del lote mide 144 px y el texto del chip dejaba el nombre en 0 px (o tapaba el tamaño en la compacta): queda el icono y el texto solo para lectores. */
function Chip({ children, icon, iconOnly }: { children: ReactNode; icon?: boolean; iconOnly?: boolean }) {
  return (
    <span className="inline-flex flex-none items-center gap-0.5 rounded-full bg-white/28 px-1.5 py-px text-[9.5px] font-bold tracking-wide uppercase">
      {icon && <ArrowUp aria-hidden className="size-2.5" />}
      {iconOnly ? <span className="sr-only">{children}</span> : children}
    </span>
  );
}

function cardClass(p: LabCardProps, compact: boolean): string {
  return cn(
    "absolute box-border flex items-center justify-start gap-2.5 overflow-hidden rounded-lg border-0 text-left text-white hover:text-white",
    SHADOW,
    MOTION,
    compact ? "px-3 py-1" : "px-2.5 py-2",
    p.inLot ? "pointer-events-none z-[3]" : "z-[2] cursor-pointer hover:-translate-y-0.5",
    p.selected && SHADOW_SELECTED,
    p.exceeds && SHADOW_EXCESS,
    p.shake && "lab-shake",
  );
}

function cardStyle(p: LabCardProps, color: string): CSSProperties {
  const bg = `linear-gradient(160deg, ${color}, color-mix(in srgb, ${color} 78%, black))`;
  return { left: p.x, top: p.y, width: p.w, height: p.h, background: bg };
}

function Chips({ p }: { p: LabCardProps }) {
  const { t } = useLocale();
  return (
    <>
      {p.advanced && <Chip icon iconOnly>{t("examples.card.advanced")}</Chip>}
      {p.exceeds && <Chip>{t("examples.lot.excess")}</Chip>}
    </>
  );
}

function Body({ p, compact, size }: { p: LabCardProps; compact: boolean; size: string }) {
  const row = "w-full flex-row items-baseline justify-between gap-2.5";
  return (
    <>
      {!compact && <Paper color={docColor(p.src)} />}
      <span className={cn("flex min-w-0 flex-col gap-px", compact && row)}>
        <span className={cn("flex items-center gap-1.5 text-[12.5px] font-semibold [text-shadow:0_1px_1px_rgb(0_0_0/.2)]", compact && "min-w-0 flex-1")}>
          <span className="truncate">{p.name}</span>
          <Chips p={p} />
        </span>
        <span className="flex-none text-[11px] whitespace-nowrap opacity-90">{size}</span>
      </span>
    </>
  );
}

function LabCardBase(p: LabCardProps) {
  const { t, locale } = useLocale();
  const compact = p.inLot && p.h < COMPACT_BELOW;
  const size = `${formatLabNumber(locale, p.value, p.unit)} ${t(unitKey(p.unit), { count: p.value })}`;
  const body = <Body p={p} compact={compact} size={size} />;
  const props = { className: cardClass(p, compact), style: cardStyle(p, docColor(p.src)) };
  if (p.inLot) return <div {...props}>{body}</div>;
  const long = p.unit === "pages" ? t("examples.card.pagesLong", { count: p.value }) : size;
  const aria = t("examples.card.aria", { name: p.name, size: long });
  return (
    <Toggle pressed={p.selected} {...props} aria-label={aria} onClick={() => p.onSelect(p.src)}>
      {body}
    </Toggle>
  );
}

export const LabCard = memo(LabCardBase);
