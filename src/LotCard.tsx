import { memo, useCallback, type FocusEvent, type KeyboardEvent } from "react";
import { Check, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { TextTip } from "@/components/Hint";
import { DragHandle } from "./DragHandle";
import { DetailsButton, DocFlags, isProtected, MoveButtons, PendingStatus, PreviewTrigger, RemoveButton, RevealButton } from "./DocActions";
import { DocThumb } from "./DocThumb";
import { formatBytes, formatPages } from "./format";
import type { Item } from "./LotGridSections";
import { rangeText } from "./lotText";
import { PasswordField } from "./PendingPasswords";
import { docKey, effectivePages } from "./lots";
import { onRowKeyDown } from "./rowKeys";
import type { DocInfo, DocStatus } from "./types";
import type { RowDragApi } from "./useRowDrag";

/** Lo que la rejilla sabe hacer con una tarjeta. Es estable (no cambia entre pintados): las tarjetas `memo` no se repintan por él. */
export interface CardApi {
  remove: (path: string) => void;
  toggle: (path: string) => void;
  preview: (path: string, details: boolean) => void;
  reveal: (path: string) => void;
  showDuplicates: (path: string) => void;
  move: (path: string, delta: -1 | 1) => void;
  tryPassword: (path: string, password: string) => Promise<DocStatus>;
  /** Teclas de navegación 2D (flechas, Inicio/Fin, RePág/AvPág): devuelve true si las atendió. */
  navigate: (path: string, key: string) => boolean;
  /** La tarjeta recibió el foco. */
  focused: (path: string) => void;
  /** Asas de arrastre (orden manual). */
  drag: RowDragApi;
}

/** Qué acciones están disponibles (varían según lo que cablee `BatchView`). */
export interface CardCaps {
  toggle: boolean;
  preview: boolean;
  reveal: boolean;
  /** La marca «Duplicado» abre la revisión. */
  duplicates: boolean;
  move: boolean;
  password: boolean;
  /** Orden manual: cada tarjeta de un lote lleva su asa de arrastre. */
  drag: boolean;
}

/** Cómo se coloca la tarjeta en la rejilla virtual: su lugar entre todos los elementos, su nombre accesible y su parada de Tab. */
export interface CardSlot {
  tabIndex: 0 | -1;
  posinset: number;
  setsize: number;
  label: string;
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
  const pages = effectivePages(doc);
  if (!pages) return null;
  return (
    <div className="pointer-events-none absolute right-2 bottom-2 left-2 flex items-center justify-between text-xs">
      <b className="rounded-md bg-foreground px-2 leading-6 font-medium text-background">{formatPages(pages)}</b>
      <span className="rounded-md bg-card/90 px-1 leading-6 text-muted-foreground tabular-nums">{formatBytes(doc.size)}</span>
    </div>
  );
}

function CardSheet({ doc, order, password, preview }: { doc: DocInfo; order: number | null; password: string | undefined; preview?: (path: string, details: boolean) => void }) {
  const stack = stackOf(effectivePages(doc));
  return (
    <div data-slot="card-sheet" data-stack={stack} className="relative mr-2 mb-2 aspect-[1/1.3] transition-transform duration-200 ease-out group-hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-y-0">
      {stack >= 2 && <span aria-hidden className="absolute inset-0 translate-x-1 translate-y-1 rounded-lg border bg-card" />}
      {stack >= 3 && <span aria-hidden className="absolute inset-0 translate-x-2 translate-y-2 rounded-lg border bg-card" />}
      <div className="absolute inset-0 z-[3] overflow-hidden rounded-lg shadow-sm">
        <PreviewTrigger doc={doc} onPreview={preview} className="absolute inset-0 block size-full">
          <DocThumb doc={doc} variant="card" password={password} />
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
function CardActions({ doc, order, caps, api, lifted }: { doc: DocInfo; order: number | null; caps: CardCaps; api: CardApi; lifted: boolean }) {
  return (
    <div
      data-slot="card-actions"
      className="-mt-1 flex h-10 items-center gap-1 opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 motion-reduce:transition-none"
    >
      {caps.drag && order !== null && <DragHandle path={doc.path} name={doc.name} drag={api.drag} lifted={lifted} />}
      {caps.move && order !== null && <MoveButtons doc={doc} onMove={api.move} />}
      {caps.preview && <DetailsButton doc={doc} onPreview={api.preview} />}
      {caps.reveal && <RevealButton doc={doc} onReveal={api.reveal} />}
      <RemoveButton doc={doc} onRemove={api.remove} />
    </div>
  );
}

/** Nombre con su casilla de selección, y debajo el rango de páginas o el estado de pendiente. */
function CardCaption({ item, selected, duplicate, caps, api }: { item: Item; selected: boolean; duplicate: boolean; caps: CardCaps; api: CardApi }) {
  const { t } = useTranslation();
  const { doc, range } = item;
  const pending = item.order === null;
  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        {caps.toggle && <Checkbox aria-label={t("grid.select", { name: doc.name })} checked={selected} onCheckedChange={() => api.toggle(doc.path)} />}
        <TextTip data-slot="card-name" className="min-w-0 flex-1 truncate font-medium" tip={doc.path}>
          {doc.name}
        </TextTip>
      </div>
      <div className="-mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {pending ? <PendingStatus doc={doc} /> : <span className="tabular-nums">{range ? rangeText(t, range) : ""}</span>}
        {!pending && <DocFlags doc={doc} duplicate={duplicate} onShowDuplicates={caps.duplicates ? api.showDuplicates : undefined} advancedFrom={item.advancedFrom} />}
      </div>
    </>
  );
}

export interface CardProps {
  item: Item;
  selected: boolean;
  duplicate: boolean;
  password: string | undefined;
  caps: CardCaps;
  api: CardApi;
  /** El documento está levantado (se está arrastrando): se atenúa. */
  lifted?: boolean;
  /** Solo en la rejilla virtualizada. Sin él, la tarjeta es un `li` suelto dentro de su `ul`. */
  slot?: CardSlot;
}

/** Teclado y foco de una tarjeta; los manejadores solo cambian si cambia lo que la tarjeta puede hacer. */
function useCardHandlers(item: Item, caps: CardCaps, api: CardApi) {
  const { doc, order } = item;
  const { toggle, preview, move } = caps;
  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) =>
      onRowKeyDown(e, {
        remove: () => api.remove(doc.path),
        toggle: toggle ? () => api.toggle(doc.path) : undefined,
        open: preview ? () => api.preview(doc.path, true) : undefined,
        move: move && order !== null ? (delta) => api.move(doc.path, delta) : undefined,
        grid: (key) => api.navigate(docKey(doc), key),
      }),
    [api, toggle, preview, move, doc, order],
  );
  const onFocus = useCallback(
    (e: FocusEvent<HTMLElement>) => {
      if (e.target === e.currentTarget) api.focused(docKey(doc));
    },
    [api, doc],
  );
  return { onKeyDown, onFocus };
}

/** Atributos de la tarjeta: sueltos (`li` de su `ul`) o, en la rejilla virtual, un elemento de lista con su lugar entre todos. */
function slotProps(slot: CardSlot | undefined) {
  if (!slot) return { tabIndex: 0 } as const;
  return { role: "listitem", "aria-label": slot.label, "aria-posinset": slot.posinset, "aria-setsize": slot.setsize, tabIndex: slot.tabIndex } as const;
}

/**
 * Una tarjeta de documento. Es `memo`: al desplazar la rejilla virtualizada solo se pintan las que entran; las demás conservan
 * sus propiedades (todas por valor o estables) y no se vuelven a renderizar.
 */
export const Card = memo(function Card({ item, selected, duplicate, password, caps, api, slot, lifted = false }: CardProps) {
  useTranslation(); // El idioma entra por aquí: al cambiarlo se repinta incluso una tarjeta `memo`.
  const { doc, order } = item;
  const handlers = useCardHandlers(item, caps, api);
  const Tag = slot ? "div" : "li";
  return (
    <Tag
      data-row
      data-path={docKey(doc)}
      {...slotProps(slot)}
      aria-haspopup="menu"
      aria-keyshortcuts="Delete ArrowUp ArrowDown ContextMenu Shift+F10"
      {...handlers}
      data-lifted={lifted ? "" : undefined}
      className={`group flex min-w-0 flex-col gap-2 rounded-lg ${lifted ? "opacity-50" : ""} focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none`}
    >
      <CardSheet doc={doc} order={order} password={password} preview={caps.preview ? api.preview : undefined} />
      <CardCaption item={item} selected={selected} duplicate={duplicate} caps={caps} api={api} />
      <CardActions doc={doc} order={order} caps={caps} api={api} lifted={lifted} />
      {order === null && isProtected(doc) && caps.password && <PasswordField name={doc.name} path={doc.path} status={doc.status} onTry={api.tryPassword} />}
    </Tag>
  );
});
