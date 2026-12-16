import { useMemo } from "react";
import { ArrowRight, Info, Loader2 } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { countChanges } from "./pageSizes";
import { usePageSizes } from "./usePageSizes";
import type { DocInfo, NormalizeMode } from "./types";

/** Páginas de ejemplo del dibujo «Antes»: vertical estrecha, apaisada y cuadrada-ish; (x, y, ancho, alto) en un lienzo de 96 × 56. */
const BEFORE: readonly (readonly [number, number, number, number])[] = [
  [4, 12, 22, 32],
  [32, 18, 32, 22],
  [70, 8, 22, 40],
];
/** «Después»: las tres hojas con el mismo tamaño; el contenido (rectángulo interior) cabe entero o cubre la hoja según el modo. */
const PAGE_W = 24;
const PAGE_H = 34;
const MID_Y = 28;

/**
 * Hojas del dibujo «Después» (x, y, ancho, alto). La del medio era apaisada: respetando la orientación sigue apaisada (la hoja gira,
 * no se encoge); forzando vertical sale vertical como las demás.
 */
export function afterPages(keepOrientation: boolean): readonly (readonly [number, number, number, number])[] {
  const mid: readonly [number, number, number, number] = keepOrientation ? [32, MID_Y - PAGE_W / 2, PAGE_H, PAGE_W] : [36, MID_Y - PAGE_H / 2, PAGE_W, PAGE_H];
  return [[4, MID_Y - PAGE_H / 2, PAGE_W, PAGE_H], mid, [keepOrientation ? 70 : 68, MID_Y - PAGE_H / 2, PAGE_W, PAGE_H]];
}

/** Dibujo esquemático de datos (no un icono de acción): hojas de distinto tamaño o todas iguales. */
function Sketch({ after, mode, keepOrientation }: { after: boolean; mode: NormalizeMode; keepOrientation: boolean }) {
  const fill = mode === "fill";
  return (
    <svg viewBox="0 0 96 56" className="h-14 w-full" aria-hidden focusable="false">
      {after
        ? afterPages(keepOrientation).map(([x, y, w, h], i) => (
            <g key={x} data-testid="after-page" data-landscape={w > h}>
              <rect x={x} y={y} width={w} height={h} rx={1.5} className="fill-background stroke-border" />
              {/* En «rellenar» el contenido cubre la hoja entera; en «ajustar» queda con márgenes. */}
              <rect x={x + (fill ? 0 : 3)} y={y + (fill ? 0 : 4)} width={w - (fill ? 0 : 6)} height={h - (fill ? 0 : 8)} rx={1} className="fill-primary/25" opacity={i === 1 ? 0.8 : 1} />
            </g>
          ))
        : BEFORE.map(([x, y, w, h]) => (
            <g key={x}>
              <rect x={x} y={y} width={w} height={h} rx={1.5} className="fill-background stroke-border" />
              <rect x={x + 3} y={y + 4} width={w - 6} height={h - 8} rx={1} className="fill-primary/25" />
            </g>
          ))}
    </svg>
  );
}

function Card({ label, after, mode, keepOrientation }: { label: string; after: boolean; mode: NormalizeMode; keepOrientation: boolean }) {
  return (
    <div role="group" aria-label={label} className="grid min-w-0 flex-1 gap-1 rounded-md border bg-muted/40 p-2">
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <Sketch after={after} mode={mode} keepOrientation={keepOrientation} />
    </div>
  );
}

interface Props {
  docs: readonly DocInfo[];
  passwords?: Record<string, string>;
  target: "a4" | "letter" | "first";
  mode: NormalizeMode;
  keepOrientation: boolean;
}

/**
 * Vista previa del «Tamaño de página»: dos tarjetas «Antes» y «Después», y cuántas páginas cambiarían. El recuento se calcula bajo
 * demanda (solo existe con la opción encendida) y es informativo: la normalización real no depende de él. Si el cálculo falla, la
 * cifra se oculta y el resto del panel sigue igual.
 */
export function SizePreview({ docs, passwords, target, mode, keepOrientation }: Props) {
  const { t } = useLocale();
  const state = usePageSizes(docs, passwords, true);
  const counts = useMemo(() => (state.status === "ready" ? countChanges(state.sizes, target, mode, keepOrientation) : null), [state, target, mode, keepOrientation]);
  return (
    <div data-testid="size-preview" className="grid gap-2">
      <div className="flex items-center gap-1.5">
        <Card label={t("rules.size.before")} after={false} mode={mode} keepOrientation={keepOrientation} />
        <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <Card label={t("rules.size.after")} after mode={mode} keepOrientation={keepOrientation} />
      </div>
      {state.status === "loading" && (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          {t("rules.size.calculating")}
        </p>
      )}
      {counts && (
        <p role="status" data-testid="size-count" className="text-xs text-muted-foreground">
          {counts.count === 0 && counts.total > 0 ? t("rules.size.noChange") : t("rules.size.preview", { count: counts.count, total: counts.total })}
        </p>
      )}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t("rules.size.indexNote")}
      </p>
    </div>
  );
}
