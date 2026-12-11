import { Check, Lock } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { DetailsButton, DocFlags, isProtected, MoveButtons, PendingStatus, PreviewTrigger, RemoveButton, RevealButton } from "./DocActions";
import { DocThumb } from "./DocThumb";
import { formatBytes, formatPages } from "./format";
import { buildRows, type Row } from "./lots";
import { PasswordField } from "./PendingPasswords";
import { onRowKeyDown } from "./rowKeys";
import type { DocInfo, DocStatus, Lot, Plan } from "./types";

export interface LotGridProps {
  docs: DocInfo[];
  plan: Plan;
  maxPages: number | null;
  onRemove: (path: string) => void;
  duplicates?: Set<string>;
  onTryPassword?: (path: string, password: string) => Promise<DocStatus>;
  selected?: Set<string>;
  onToggle?: (path: string) => void;
  onReveal?: (path: string) => void;
  onPreview?: (path: string, details: boolean) => void;
  passwordFor?: (path: string) => string | undefined;
  /** Con el orden manual: subir (-1) o bajar (+1) un documento de un lote. */
  onMove?: (path: string, delta: -1 | 1) => void;
  /** Lotes que acaban de cambiar al recalcularse el plan: su encabezado destella 1 s (spec §4.5). */
  flash?: ReadonlySet<number>;
}

type Header = { kind: "pending"; count: number } | { kind: "lot"; lot: Lot };
interface Item {
  doc: DocInfo;
  order: number | null;
  range: string | null;
}
interface Section {
  header: Header;
  items: Item[];
}

/** Rango de páginas que ocupa un documento dentro de su lote: «Pág 3» o «Págs 4–9». */
const rangeText = (from: number, pages: number) => (pages <= 1 ? `Pág ${from}` : `Págs ${from}–${from + pages - 1}`);

/** Las mismas filas que la lista, agrupadas: los pendientes y cada lote con su chip de corte. */
function sectionsOf(rows: Row[]): Section[] {
  const out: Section[] = [];
  let offset = 1;
  for (const r of rows) {
    if (r.kind === "pendingHeader") out.push({ header: { kind: "pending", count: r.count }, items: [] });
    else if (r.kind === "cut") {
      out.push({ header: { kind: "lot", lot: r.lot }, items: [] });
      offset = 1;
    } else if (r.kind === "pending") out.at(-1)?.items.push({ doc: r.doc, order: null, range: null });
    else {
      const section = out.at(-1);
      section?.items.push({ doc: r.doc, order: (section.items.length ?? 0) + 1, range: rangeText(offset, r.doc.pages ?? 0) });
      offset += r.doc.pages ?? 0;
    }
  }
  return out;
}

/** Cuántas hojas se apilan detrás de la tarjeta según las páginas del documento (como en el diseño). */
const stackOf = (pages: number | null) => ((pages ?? 0) >= 16 ? 3 : (pages ?? 0) >= 7 ? 2 : 1);

/** Número de orden dentro del lote y sello de estado (✓ listo para unir, candado si está protegido). */
function CardBadges({ order, locked }: { order: number | null; locked: boolean }) {
  const stamp = "absolute top-2 right-6 z-[4] grid size-6 place-items-center rounded-full";
  return (
    <>
      {order !== null && (
        <span className="absolute top-2 left-2 z-[4] grid size-6 place-items-center rounded-full bg-card text-xs font-semibold tabular-nums shadow-[0_0_0_1px_var(--border)]">{order}</span>
      )}
      {order !== null && (
        <span aria-hidden className={`${stamp} bg-success/15 text-success`}>
          <Check className="size-3.5" />
        </span>
      )}
      {locked && (
        <span aria-hidden className={`${stamp} bg-warn/15 text-warn`}>
          <Lock className="size-3.5" />
        </span>
      )}
    </>
  );
}

/** Pie de la hoja: páginas y peso, sobre la miniatura. */
function SheetFooter({ doc }: { doc: DocInfo }) {
  if (!doc.pages) return null;
  return (
    <div className="pointer-events-none absolute right-2 bottom-2 left-2 flex items-center justify-between text-xs">
      <b className="rounded-md bg-foreground px-2 leading-6 font-medium text-background">{formatPages(doc.pages)}</b>
      <span className="rounded-md bg-card/90 px-1 leading-6 text-muted-foreground tabular-nums">{formatBytes(doc.size)}</span>
    </div>
  );
}

function CardSheet({ doc, order, props }: { doc: DocInfo; order: number | null; props: LotGridProps }) {
  const stack = stackOf(doc.pages);
  return (
    <div data-slot="card-sheet" data-stack={stack} className="relative mr-2 mb-2 aspect-[1/1.3] transition-transform duration-200 ease-out group-hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-y-0">
      {stack >= 2 && <span aria-hidden className="absolute inset-0 translate-x-1 translate-y-1 rounded-lg border bg-card" />}
      {stack >= 3 && <span aria-hidden className="absolute inset-0 translate-x-2 translate-y-2 rounded-lg border bg-card" />}
      <div className="absolute inset-0 z-[3] overflow-hidden rounded-lg shadow-sm">
        <PreviewTrigger doc={doc} onPreview={props.onPreview} className="absolute inset-0 block size-full">
          <DocThumb doc={doc} variant="card" password={props.passwordFor?.(doc.path)} />
        </PreviewTrigger>
        {/* Esquina plegada de la hoja. */}
        <span aria-hidden className="pointer-events-none absolute top-0 right-0 size-4 bg-[linear-gradient(225deg,var(--background)_50%,var(--border)_50%)] shadow-[-1px_1px_1px_rgba(16,24,40,.12)]" />
        <SheetFooter doc={doc} />
      </div>
      <CardBadges order={order} locked={isProtected(doc)} />
    </div>
  );
}

/**
 * Acciones del documento en su propia fila, debajo del pie: nunca tapan la miniatura. La fila ocupa siempre su alto (40 px, el
 * mínimo táctil) y solo se hace visible al pasar el ratón o con el foco del teclado, así la tarjeta no cambia de tamaño.
 */
function CardActions({ doc, order, props }: { doc: DocInfo; order: number | null; props: LotGridProps }) {
  return (
    <div
      data-slot="card-actions"
      className="-mt-1 flex h-10 items-center gap-1 opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 motion-reduce:transition-none"
    >
      {props.onMove && order !== null && <MoveButtons doc={doc} onMove={props.onMove} />}
      {props.onPreview && <DetailsButton doc={doc} onPreview={props.onPreview} />}
      {props.onReveal && <RevealButton doc={doc} onReveal={props.onReveal} />}
      <RemoveButton doc={doc} onRemove={props.onRemove} />
    </div>
  );
}

/** Nombre con su casilla de selección, y debajo el rango de páginas o el estado de pendiente. */
function CardCaption({ item, props }: { item: Item; props: LotGridProps }) {
  const { doc, range } = item;
  const pending = item.order === null;
  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        {props.onToggle && (
          <Checkbox aria-label={`Seleccionar ${doc.name}`} checked={props.selected?.has(doc.path) ?? false} onCheckedChange={() => props.onToggle?.(doc.path)} />
        )}
        <span data-slot="card-name" className="min-w-0 flex-1 truncate font-medium" title={doc.path}>
          {doc.name}
        </span>
      </div>
      <div className="-mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {pending ? <PendingStatus doc={doc} /> : <span className="tabular-nums">{range}</span>}
        {!pending && <DocFlags doc={doc} duplicate={props.duplicates?.has(doc.path) ?? false} />}
      </div>
    </>
  );
}

function Card({ item, props }: { item: Item; props: LotGridProps }) {
  const { doc, order } = item;
  // Solo con la tarjeta enfocada: dentro del campo de contraseña las teclas editan el texto.
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) =>
    onRowKeyDown(e, {
      remove: () => props.onRemove(doc.path),
      toggle: props.onToggle && (() => props.onToggle?.(doc.path)),
      open: props.onPreview && (() => props.onPreview?.(doc.path, true)),
      move: props.onMove && order !== null ? (delta) => props.onMove?.(doc.path, delta) : undefined,
    });
  return (
    <li data-row data-path={doc.path} tabIndex={0} aria-keyshortcuts="Delete ArrowUp ArrowDown" onKeyDown={onKeyDown} className="group flex min-w-0 flex-col gap-2 rounded-lg focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none">
      <CardSheet doc={doc} order={order} props={props} />
      <CardCaption item={item} props={props} />
      <CardActions doc={doc} order={order} props={props} />
      {order === null && isProtected(doc) && props.onTryPassword && <PasswordField name={doc.name} path={doc.path} status={doc.status} onTry={props.onTryPassword} />}
    </li>
  );
}

function SectionHeader({ header, maxPages, flashing }: { header: Header; maxPages: number | null; flashing: boolean }) {
  if (header.kind === "pending") {
    return (
      <div className="flex items-center gap-2 rounded-lg bg-muted/50 px-4 py-2 text-xs font-medium text-warn">
        <Lock className="size-3.5" aria-hidden />
        <span>Pendientes · {header.count} · quedan fuera de los lotes hasta que los resuelvas</span>
      </div>
    );
  }
  const { lot } = header;
  return (
    <div
      data-lot-cut={lot.n}
      data-flash={flashing ? "" : undefined}
      className={`flex items-center gap-3 rounded-lg px-4 py-1 text-xs font-medium text-brand tabular-nums ${flashing ? "animate-lot-flash motion-reduce:animate-none" : ""}`}
    >
      <span className="h-px flex-1 border-t border-dashed border-brand/40" />
      <span>
        Lote {lot.n} · {lot.pages}
        {maxPages ? `/${maxPages}` : ""} págs · ≈ {formatBytes(lot.estBytes)}
        {lot.exceeds && " · excede el límite"}
      </span>
      <span className="h-px flex-1 border-t border-dashed border-brand/40" />
    </div>
  );
}

/**
 * Vista Miniaturas (spec §5.15): los mismos datos y acciones que la lista, como rejilla de tarjetas con la primera
 * página, agrupadas por lote bajo el mismo chip de corte. Los pendientes van arriba.
 */
export function LotGrid(props: LotGridProps) {
  const sections = sectionsOf(buildRows(props.docs, props.plan));
  return (
    <div role="group" data-row-list aria-label="Documentos por lote" data-testid="lot-grid" className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs">
      {sections.map((s) => {
        const label = s.header.kind === "pending" ? "Pendientes" : `Lote ${s.header.lot.n}`;
        return (
          <section key={label} className="flex flex-col gap-3">
            <SectionHeader header={s.header} maxPages={props.maxPages} flashing={s.header.kind === "lot" && (props.flash?.has(s.header.lot.n) ?? false)} />
            <ul
              aria-label={label}
              className="grid grid-cols-[repeat(auto-fill,minmax(168px,200px))] gap-x-4 gap-y-6 px-2 pb-2"
            >
              {s.items.map((item, i) => (
                <Card key={`${item.doc.path}${i}`} item={item} props={props} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
