import { Ban, CircleCheck, CircleX, Inbox, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPages } from "./format";
import { pendingLabel } from "./labels";
import i18next from "i18next";
import { recutCount } from "./recut";
import { Stat, splitBytes } from "./ResultStats";
import type { BannerState } from "./report";
import type { Finished } from "./types";

export const TITLE = {
  error: "La unión no se pudo completar",
  cancelled: "Unión cancelada",
  warnings: "Unión terminada con avisos",
  empty: "No se creó ningún lote",
  success: "Todo unido correctamente",
} as const;

const LOOK: Record<BannerState, { icon: LucideIcon; band: string; circle: string }> = {
  success: { icon: CircleCheck, band: "bg-success/10", circle: "bg-success/15 text-success" },
  warnings: { icon: TriangleAlert, band: "bg-warning/10", circle: "bg-warning/15 text-warning" },
  error: { icon: CircleX, band: "bg-destructive/10", circle: "bg-destructive/15 text-destructive" },
  cancelled: { icon: Ban, band: "bg-muted/60", circle: "bg-muted text-muted-foreground" },
  empty: { icon: Inbox, band: "bg-muted/60", circle: "bg-muted text-muted-foreground" },
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

interface Props {
  state: BannerState;
  finished: Finished;
  leftOutCount: number;
}

/** Subtítulo corto bajo el título: depende de la variante. */
function Subtitle({ state, finished, leftOutCount }: Props) {
  const sealed = finished.results.filter((r) => r.status === "sealed");
  const failed = finished.results.length - sealed.length;
  const pages = sealed.reduce((a, r) => a + r.pages, 0);
  const err = state === "error" && finished.error != null;
  const recuts = recutCount(finished.results);
  if (state === "empty") {
    return leftOutCount > 0 ? (
      <p className="text-sm text-muted-foreground tabular-nums">{leftOutCount === 1 ? "1 pendiente quedó fuera" : `${leftOutCount} pendientes quedaron fuera`}</p>
    ) : null;
  }
  return (
    <>
      {err ? (
        <p className="text-sm text-muted-foreground break-words">{finished.error}</p>
      ) : (
      <p className="text-sm text-muted-foreground tabular-nums">
        {sealed.length} {sealed.length === 1 ? "lote sellado" : "lotes sellados"} · {formatPages(pages)}
        {failed > 0 && ` · ${failed} ${failed === 1 ? "falló" : "fallaron"}`}
        {leftOutCount > 0 && ` · ${pendingLabel(leftOutCount)} ${leftOutCount === 1 ? "quedó" : "quedaron"} fuera`}
        {recuts > 0 && ` · ${i18next.t("result.recut.summary", { count: recuts })}`}
      </p>
      )}
      {state === "error" && sealed.length > 0 && (
        <p className="text-sm text-muted-foreground tabular-nums">
          Antes del fallo se sellaron {sealed.length} {sealed.length === 1 ? "lote" : "lotes"}.
        </p>
      )}
    </>
  );
}

function Stats({ finished, leftOutCount }: { finished: Finished; leftOutCount: number }) {
  const sealed = finished.results.filter((r) => r.status === "sealed");
  if (sealed.length === 0) return null;
  const failed = finished.results.length - sealed.length;
  const pages = sealed.reduce((a, r) => a + r.pages, 0);
  const docs = sealed.reduce((a, r) => a + (r.docs?.length ?? 0), 0);
  const weight = splitBytes(sealed.reduce((a, r) => a + r.bytes, 0));
  const count = 3 + Number(docs > 0) + Number(failed > 0) + Number(leftOutCount > 0);
  // Ventana estrecha: una sola fila (hasta 4 cifras) o tres columnas, para que la cabecera no se coma el alto.
  return (
    <div className={cn("grid w-full gap-2 min-[1100px]:w-auto min-[1100px]:auto-cols-fr min-[1100px]:grid-flow-col min-[1100px]:gap-3", count <= 4 ? "auto-cols-fr grid-flow-col" : "grid-cols-3")}>
      <Stat value={sealed.length} label={plural(sealed.length, "Lote sellado", "Lotes sellados")} />
      {docs > 0 && <Stat value={docs} label={plural(docs, "Documento unido", "Documentos unidos")} />}
      <Stat value={pages} label={plural(pages, "Página", "Páginas")} />
      <Stat value={weight.value} suffix={weight.unit} decimals label="Peso total" />
      {failed > 0 && <Stat value={failed} tone="destructive" label={plural(failed, "Falló", "Fallaron")} />}
      {leftOutCount > 0 && <Stat value={leftOutCount} tone="warning" label={plural(leftOutCount, "Pendiente", "Pendientes")} />}
    </div>
  );
}

/** Cabecera del resultado: icono grande con pop, título, subtítulo y estadísticas animadas. */
export function ResultHeader(props: Props) {
  const look = LOOK[props.state];
  const Icon = look.icon;
  return (
    <header className={cn("flex flex-wrap items-center gap-4 px-6 py-5 max-[900px]:px-4", look.band)}>
      <span className={cn("grid size-14 shrink-0 animate-pop place-items-center rounded-full", look.circle)}>
        <Icon className="size-8" aria-hidden />
      </span>
      <div className="min-w-[14rem] flex-1">
        <h2 className="text-xl font-semibold tracking-tight">{TITLE[props.state]}</h2>
        <Subtitle {...props} />
      </div>
      <Stats finished={props.finished} leftOutCount={props.leftOutCount} />
    </header>
  );
}
