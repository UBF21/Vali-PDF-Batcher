import NumberFlow from "@number-flow/react";
import { Check } from "lucide-react";
import i18next from "i18next";
import { useLocale } from "./i18n/useLocale";
import { cn } from "@/lib/utils";
import { formatPages } from "./format";
import type { RunLotView, RunModel } from "./runModel";
import "./run-motion.css";

const CIRC = 251.3;
const MAX_SHEETS = 6;

/**
 * Altura de cada hoja del montón sobre el fondo (referencia 02: `bottom = 6 + off`, y `off` crece `max(4, páginas / 6)` por hoja
 * hasta 24 px): un documento gordo levanta más el montón. Sin páginas conocidas, 4 px por hoja.
 */
export function sheetOffsets(pages: (number | undefined)[]): number[] {
  let off = 0;
  return pages.map((p) => {
    const at = 6 + off;
    off = Math.min(off + Math.max(4, Math.round((p ?? 0) / 6)), 24);
    return at;
  });
}

/** Una hoja del montón (72×90, como `.ly` de la referencia): cada PDF que entra al lote cae sobre las anteriores, con el pie de sus páginas. */
function Sheet({ i, fresh, pages, bottom }: { i: number; fresh: boolean; pages?: number; bottom: number }) {
  return (
    <span
      data-testid="run-sheet"
      className={cn("absolute h-[90px] w-[72px] overflow-hidden rounded-md border bg-card shadow-xs", fresh && "run-sheet-in")}
      style={{ left: i % 2 ? 18 : 12, bottom, zIndex: i + 1 }}
    >
      <span className="absolute top-3 left-2.5 h-1.5 w-[30px] rounded-sm bg-foreground/30" />
      <span className="absolute inset-x-2.5 top-7 bottom-[34px] bg-[repeating-linear-gradient(to_bottom,var(--border)_0_3px,transparent_3px_8px)]" />
      {pages ? <span className="absolute right-[5px] bottom-[5px] rounded-md bg-foreground px-1.5 text-xs leading-[18px] text-card tabular-nums">{pages}</span> : null}
    </span>
  );
}

/** Hoja pendiente: marca el sitio de un PDF del lote que aún no se ha unido, para que el montón no parezca vacío. */
function GhostSheet({ i, bottom }: { i: number; bottom: number }) {
  return (
    <span
      data-testid="run-sheet-pending"
      aria-hidden
      className="absolute h-[90px] w-[72px] rounded-md border border-dashed border-muted-foreground/40 bg-muted/30"
      style={{ left: i % 2 ? 18 : 12, bottom, zIndex: 0 }}
    />
  );
}

/** Cuadernillo del lote ya sellado: lomo, cinta de atado y marca de comprobado. */
function Booklet({ lot }: { lot: RunLotView }) {
  const { t } = useLocale();
  return (
    <span
      data-testid="run-booklet"
      className="run-pop-in absolute bottom-1.5 left-5 grid h-24 w-[72px] place-content-center rounded-l-sm rounded-r-xl bg-primary text-center text-primary-foreground shadow-md"
    >
      <span className="absolute inset-y-0 left-0 w-2.5 rounded-l-sm bg-black/25" />
      <span className="run-band-in absolute inset-x-0 top-[44%] h-2.5 bg-success/90" />
      <b className="relative pl-2 text-lg leading-tight">{t("run.booklet", { n: lot.n })}</b>
      <small className="relative pl-2 text-[11px] opacity-90">{formatPages(lot.pages)}</small>
    </span>
  );
}

/** Anillo con las páginas de TODA la unión (unidas / total): avanza con cada lote, aunque cada lote sea de una sola página. */
function PageRing({ done, total, sealing, working }: { done: number; total: number; sealing: boolean; working: boolean }) {
  const { t } = useLocale();
  const frac = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <div className="relative size-[104px] shrink-0" data-testid="run-ring" data-done={done} data-total={total}>
      <svg viewBox="0 0 104 104" className="size-full -rotate-90">
        <circle cx="52" cy="52" r="40" fill="none" strokeWidth="8" className="stroke-muted" />
        {working && (
          <circle data-testid="run-ring-work" cx="52" cy="52" r="40" fill="none" strokeWidth="8" strokeLinecap="round" strokeDasharray="52 200" className="run-ring-work stroke-primary/50" />
        )}
        <circle
          cx="52"
          cy="52"
          r="40"
          fill="none"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={CIRC}
          strokeDashoffset={CIRC * (1 - frac)}
          className={cn("transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none", sealing ? "stroke-success" : "stroke-primary")}
        />
      </svg>
      <span className="absolute inset-0 grid place-content-center gap-1.5 text-center">
        <NumberFlow value={done} className="text-xl leading-none font-semibold tabular-nums" />
        <small className="text-[10px] leading-none whitespace-nowrap text-muted-foreground">{t("run.ringTotal", { total })}</small>
      </span>
    </div>
  );
}

function caption(model: RunModel): string {
  const { current, docsInLot, sealing, stage } = model;
  const t = i18next.t.bind(i18next);
  if (sealing) return t("run.card.sealed");
  if (current?.status === "failed") return t("run.detail.failed");
  if (current?.status === "skipped") return t("run.detail.skipped");
  if (!current) return stage === "analyze" ? t("run.card.analyze") : stage === "group" ? t("run.card.group") : stage === "save" ? t("run.card.save") : t("run.card.preparing");
  if (model.phase === "index") return t("run.card.index");
  // Un lote de un solo documento solo podría decir «0 de 1» o «1 de 1»: ahí se da la posición en toda la unión, que sí avanza.
  if (current.docs === 1) return t("run.card.docPosition", { n: Math.min(model.totalDocs, model.docsDone + 1), total: model.totalDocs });
  return t("run.card.docsOf", { count: current.docs, done: docsInLot });
}

/** Tarjeta del lote en curso: nombre y avance, anillo de páginas y montón de hojas (o cuadernillo sellado). */
export function RunLotCard({ model }: { model: RunModel }) {
  const { t } = useLocale();
  const { current, docsInLot, sealing } = model;
  const docPages = current?.docPages ?? [];
  const shownFrom = Math.max(0, docsInLot - MAX_SHEETS);
  const shown = Math.min(docsInLot, MAX_SHEETS);
  // Los PDFs del lote que aún esperan, hasta completar el montón visible (solo con el lote en marcha).
  const pending = current?.status === "active" || current?.status === "paused" ? Math.max(0, Math.min((current?.docs ?? 0) - docsInLot, MAX_SHEETS - shown)) : 0;
  const bottoms = sheetOffsets(Array.from({ length: shown + pending }, (_, i) => docPages[shownFrom + i]));
  // Medidas de `.lotcard` de la referencia: 360 px de ancho, radio 16, relleno 12/16/16 y sombra 0 8px 24px.
  return (
    <div
      data-testid="run-card"
      data-sealed={sealing || undefined}
      className={cn(
        "relative z-[1] mx-auto mt-2 mb-3 flex w-[min(360px,calc(100%-24px))] shrink-0 flex-col gap-2 rounded-[16px] border bg-card px-4 pt-3 pb-4 shadow-[0_8px_24px_rgb(16_24_40/0.08)] transition-colors duration-200 @min-[860px]:m-auto @min-[860px]:mr-4",
        sealing && "border-success/50",
      )}
    >
      <p className="flex items-baseline gap-2 text-sm">
        <b>{current ? t("run.card.lotN", { n: current.n }) : model.stage === "save" ? t("run.card.saving") : model.stage === "waiting" ? t("run.card.waiting") : t("run.card.preparingRun")}</b>
        {/* Sellado, el sello sustituye al texto de avance: no se repite lo mismo en la misma fila. */}
        {!sealing && <span className="truncate text-xs text-muted-foreground tabular-nums">{caption(model)}</span>}
        {/* El sello va junto al título (a la izquierda), lejos del cuadernillo, y es el único check de la tarjeta sellada. */}
        {sealing && (
          <span className="run-stamp flex shrink-0 items-center gap-1 self-center rounded-full bg-success/15 py-0.5 pr-2 pl-1 text-xs font-semibold text-success">
            <Check className="size-3" aria-hidden />
            {t("run.status.sealed")}
          </span>
        )}
      </p>
      <div className="flex items-center justify-between gap-4">
        <PageRing done={model.pagesJoined} total={model.totalPages} sealing={sealing} working={current?.status === "active" && !sealing} />
        <div className="relative size-28 shrink-0" data-testid="run-stack">
          {!sealing &&
            Array.from({ length: pending }, (_, i) => <GhostSheet key={`${current?.n}-p${shown + i}`} i={shown + i} bottom={bottoms[shown + i]} />)}
          {!sealing &&
            Array.from({ length: shown }, (_, i) => {
              const g = shownFrom + i;
              return <Sheet key={`${current?.n}-${g}`} i={i} fresh={g === docsInLot - 1} pages={docPages[g]} bottom={bottoms[i]} />;
            })}
          {sealing && current && <Booklet lot={current} />}
        </div>
      </div>
    </div>
  );
}
