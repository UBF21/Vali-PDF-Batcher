import { useLocale } from "./i18n/useLocale";
import NumberFlow from "@number-flow/react";

const UNITS = ["B", "KB", "MB", "GB"];

/** Peso en la unidad que le toca, para animarlo como número con su sufijo. */
export function splitBytes(n: number): { value: number; unit: string } {
  let v = n;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return { value: i === 0 ? Math.round(v) : Math.round(v * 10) / 10, unit: UNITS[i] };
}

interface StatProps {
  value: number;
  label: string;
  suffix?: string;
  tone?: "default" | "warning" | "destructive";
  decimals?: boolean;
}

const TONE = { default: "text-foreground", warning: "text-warning", destructive: "text-destructive" } as const;

export function Stat({ value, label, suffix, tone = "default", decimals }: StatProps) {
  const { locale } = useLocale();
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl border bg-background/60 px-4 py-3 max-[1100px]:px-3 max-[1100px]:py-2">
      <strong className={`flex items-baseline gap-1 text-3xl leading-none max-[1100px]:text-2xl font-semibold tabular-nums ${TONE[tone]}`}>
        <NumberFlow value={value} locales={locale} format={decimals ? { maximumFractionDigits: 1 } : undefined} />
        {suffix && <span className="text-sm font-medium text-muted-foreground">{suffix}</span>}
      </strong>
      <span className="truncate text-xs text-muted-foreground">{label}</span>
    </div>
  );
}
