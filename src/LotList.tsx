import { Lock } from "lucide-react";
import { useCallback, useRef, type KeyboardEvent } from "react";
import { DocRow, slotAttrs, slotBorder, type Slot } from "./DocRow";
import { useTranslation } from "react-i18next";
import { cutText } from "./lotText";
import { buildRows, docKey, type Row } from "./lots";
import { useAnchorScroll, type Anchor } from "./anchor";
import { jumpToEnd } from "./virtualJump";
import { useVirtualRows, VIRTUALIZE_AFTER } from "./virtualRows";
import type { DocInfo, DocStatus, Lot, Plan } from "./types";

/** Alto aproximado de una fila (el real se mide al pintarla): las de documento son más altas que los chips. */
const estimateRow = (rows: Row[]) => (i: number) => (rows[i]?.kind === "doc" || rows[i]?.kind === "pending" ? 52 : 36);

function PendingHeaderRow({ count, slot }: { count: number; slot?: Slot }) {
  const { t } = useTranslation();
  return (
    <li {...slotAttrs(slot)} data-pending-header className={`flex items-center gap-2 bg-muted/50 px-4 py-2 text-xs font-medium text-warn ${slotBorder(slot)}`}>
      <Lock className="size-3.5" aria-hidden />
      <span>{t("lots.pendingHeader", { count })}</span>
    </li>
  );
}

/** Chip de corte de un lote: sus páginas y peso estimado; destella 1 s si el lote acaba de cambiar (spec §4.5). */
function CutRow({ lot, maxPages, flashing, slot }: { lot: Lot; maxPages: number | null; flashing: boolean; slot?: Slot }) {
  const { t } = useTranslation();
  return (
    <li
      {...slotAttrs(slot)}
      data-lot-cut={lot.n}
      data-flash={flashing ? "" : undefined}
      className={`flex items-center gap-3 bg-muted/50 px-4 py-2 text-xs font-medium text-brand tabular-nums ${slotBorder(slot)} ${flashing ? "animate-lot-flash motion-reduce:animate-none" : ""}`}
    >
      <span className="h-px flex-1 border-t border-dashed border-brand/40" />
      <span>{cutText(t, lot, maxPages)}</span>
      <span className="h-px flex-1 border-t border-dashed border-brand/40" />
    </li>
  );
}

export interface LotListProps {
  docs: DocInfo[];
  plan: Plan;
  maxPages: number | null;
  onRemove: (path: string) => void;
  /** Rutas que son copia de otro documento anterior de la lista (por contenido). */
  duplicates?: Set<string>;
  /** Si se da, las filas protegidas muestran su campo de contraseña. Devuelve el estado resultante. */
  onTryPassword?: (path: string, password: string) => Promise<DocStatus>;
  /** Rutas marcadas. Con `onToggle`, cada fila muestra su casilla de selección. */
  selected?: Set<string>;
  onToggle?: (path: string) => void;
  /** Si se da, cada fila ofrece «Abrir ubicación» (el Explorador con el archivo seleccionado). */
  onReveal?: (path: string) => void;
  /** Si se da, cada fila ofrece ampliar su miniatura y «Detalles» (spec §5.15). `details`: abrir con el panel desplegado. */
  onPreview?: (path: string, details: boolean) => void;
  /** Contraseña de sesión de un documento desbloqueado (solo en memoria), para pedir su miniatura. */
  passwordFor?: (path: string) => string | undefined;
  /** Con el orden manual: subir (-1) o bajar (+1) un documento de un lote. */
  onMove?: (path: string, delta: -1 | 1) => void;
  /** Abre la revisión de duplicados en el grupo del documento. */
  onShowDuplicates?: (path: string) => void;
  /** Lotes que acaban de cambiar al recalcularse el plan: su chip destella 1 s (spec §4.5). */
  flash?: ReadonlySet<number>;
  /** Documento al que volver al llegar de la otra vista (se desplaza a él una vez). */
  anchor?: Anchor | null;
}

/** Una fila cualquiera de la lista (encabezado de pendientes, chip de lote o documento), con su lugar si está virtualizada. */
function ListRow({ row, index, slot, props, onJump }: { row: Row; index: number; slot?: Slot; props: LotListProps; onJump?: (e: KeyboardEvent<HTMLElement>) => boolean }) {
  if (row.kind === "pendingHeader") return <PendingHeaderRow count={row.count} slot={slot} />;
  if (row.kind === "cut") return <CutRow lot={row.lot} maxPages={props.maxPages} flashing={props.flash?.has(row.lot.n) ?? false} slot={slot} />;
  const d = row.doc;
  return (
    <DocRow
      key={`${docKey(d)}${index}`}
      doc={d}
      advancedFrom={row.kind === "doc" ? row.advancedFrom : undefined}
      pending={row.kind === "pending"}
      duplicate={props.duplicates?.has(d.path) ?? false}
      checked={props.selected?.has(d.path) ?? false}
      password={props.passwordFor?.(d.path)}
      slot={slot}
      onRemove={props.onRemove}
      onTryPassword={props.onTryPassword}
      onToggle={props.onToggle}
      onReveal={props.onReveal}
      onPreview={props.onPreview}
      onMove={props.onMove}
      onShowDuplicates={props.onShowDuplicates}
      onJump={onJump}
    />
  );
}

/** Clave estable de una fila: su tipo y lo que la identifica. */
const rowKey = (r: Row, i: number): string => (r.kind === "pendingHeader" ? "pendientes" : r.kind === "cut" ? `c${r.lot.n}` : `${docKey(r.doc)}${i}`);

type Virtual = ReturnType<typeof useVirtualRows>;

/** Lista virtualizada: una caja de la altura total con solo las filas visibles, cada una en su sitio. */
function VirtualUl({ rows, props, v, onJump }: { rows: Row[]; props: LotListProps; v: Virtual; onJump: (e: KeyboardEvent<HTMLElement>) => boolean }) {
  const { t } = useTranslation();
  const { listRef, virtualizer, margin } = v;
  return (
    <ul
      ref={listRef}
      data-row-list
      data-virtual=""
      aria-label={t("grid.list")}
      style={{ height: virtualizer.getTotalSize(), position: "relative" }}
      className="overflow-hidden rounded-xl border bg-card shadow-xs"
    >
      {virtualizer.getVirtualItems().map((item) => {
        const slot: Slot = { index: item.index, top: item.start - margin, setSize: rows.length, measure: virtualizer.measureElement, last: item.index === rows.length - 1 };
        return <ListRow key={rowKey(rows[item.index], item.index)} row={rows[item.index]} index={item.index} slot={slot} props={props} onJump={onJump} />;
      })}
    </ul>
  );
}

/**
 * La lista de documentos por lote. Con muchas filas (más de `VIRTUALIZE_AFTER`) solo se pintan las visibles, dentro del
 * `ScrollArea` que la contiene (spec §12.8); con pocas se pintan todas.
 */
export function LotList(props: LotListProps) {
  const { t } = useTranslation();
  const rows = buildRows(props.docs, props.plan);
  const v = useVirtualRows(rows.length, estimateRow(rows));
  // Las filas reciben siempre la misma función (para que `memo` las respete) que lee las últimas filas.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const { virtualizer } = v;
  useAnchorScroll(props.anchor, v.virtual || rows.length <= VIRTUALIZE_AFTER, (path) => {
    const index = rowsRef.current.findIndex((r) => (r.kind === "doc" || r.kind === "pending") && docKey(r.doc) === path);
    if (v.virtual && index >= 0) virtualizer.scrollToIndex(index, { align: "start" });
    else v.listRef.current?.querySelector<HTMLElement>(`[data-row][data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: "start" });
  });
  const onJump = useCallback((e: KeyboardEvent<HTMLElement>) => jumpToEnd(e, rowsRef.current, virtualizer), [virtualizer]);
  if (v.virtual) return <VirtualUl rows={rows} props={props} v={v} onJump={onJump} />;
  return (
    <ul ref={v.listRef} data-row-list className="divide-y overflow-hidden rounded-xl border bg-card shadow-xs" aria-label={t("grid.list")}>
      {rows.map((r, i) => (
        <ListRow key={rowKey(r, i)} row={r} index={i} props={props} />
      ))}
    </ul>
  );
}
