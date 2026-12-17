import { memo, type ComponentProps, type KeyboardEvent, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { TextTip } from "@/components/Hint";
import { DragHandle } from "./DragHandle";
import { DetailsButton, DocFlags, isProtected, MoveButtons, PendingStatus, PreviewTrigger, RemoveButton, RevealButton } from "./DocActions";
import { DocThumb } from "./DocThumb";
import { formatBytes, formatPages } from "./format";
import { PasswordField } from "./PendingPasswords";
import { docKey, effectivePages } from "./lots";
import { onRowKeyDown } from "./rowKeys";
import type { DocInfo, DocStatus } from "./types";
import type { RowDragApi } from "./useRowDrag";

/** Dónde va una fila en la lista virtualizada: su lugar entre todas, su desplazamiento y el medidor de altura. */
export interface Slot {
  index: number;
  top: number;
  setSize: number;
  measure: Ref<HTMLLIElement>;
  last: boolean;
}

type LiAttrs = ComponentProps<"li"> & { "data-index"?: number };

/** Atributos de una fila virtualizada: absoluta dentro de la lista, desplazada a su sitio, con su posición accesible. */
export function slotAttrs(s: Slot | undefined): LiAttrs {
  if (!s) return {};
  return {
    ref: s.measure,
    "data-index": s.index,
    "aria-posinset": s.index + 1,
    "aria-setsize": s.setSize,
    style: { position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${s.top}px)` },
  };
}
/** Cada fila virtualizada lleva su propio filete inferior (`divide-y` no ve a las vecinas no pintadas). */
export const slotBorder = (s: Slot | undefined): string => (s && !s.last ? "border-b" : "");

/** ¿El mismo lugar? La lista crea un `Slot` nuevo en cada pintado: se compara campo a campo. */
export const sameSlot = (a: Slot | undefined, b: Slot | undefined): boolean =>
  a === b || (!!a && !!b && a.index === b.index && a.top === b.top && a.setSize === b.setSize && a.measure === b.measure && a.last === b.last);

export interface DocRowProps {
  doc: DocInfo;
  /** Posición original (desde 1) si «optimizar relleno» adelantó este documento. */
  advancedFrom?: number;
  pending: boolean;
  duplicate: boolean;
  checked: boolean;
  password: string | undefined;
  slot?: Slot;
  onRemove: (path: string) => void;
  onTryPassword?: (path: string, password: string) => Promise<DocStatus>;
  onToggle?: (path: string) => void;
  onReveal?: (path: string) => void;
  onPreview?: (path: string, details: boolean) => void;
  onMove?: (path: string, delta: -1 | 1) => void;
  /** Abre el panel de revisión de duplicados en el grupo del documento (la marca «Duplicado» pasa a ser un botón). */
  onShowDuplicates?: (path: string) => void;
  /** Con la lista virtualizada: Inicio y Fin pueden apuntar a una fila no pintada. */
  onJump?: (e: KeyboardEvent<HTMLElement>) => boolean;
  /** Con el orden manual: las asas de arrastre (stable). Sin él, la fila no muestra asa. */
  drag?: RowDragApi;
  /** El documento está levantado (se está arrastrando): se atenúa. */
  lifted?: boolean;
}

/** Páginas y peso de un documento que sí se une, o el motivo por el que no. */
function RowInfo({ doc, pending, duplicate, onShowDuplicates, advancedFrom }: { doc: DocInfo; pending: boolean; duplicate: boolean; onShowDuplicates?: (path: string) => void; advancedFrom?: number }) {
  if (pending) return <PendingStatus doc={doc} />;
  return (
    <>
      <DocFlags doc={doc} duplicate={duplicate} onShowDuplicates={onShowDuplicates} advancedFrom={advancedFrom} />
      <span className="text-xs text-muted-foreground tabular-nums">
        {formatPages(effectivePages(doc))} · {formatBytes(doc.size)}
      </span>
    </>
  );
}

/** Subir/bajar (orden manual), detalles, abrir ubicación y quitar. */
function RowActions({ doc, pending, onMove, onPreview, onReveal, onRemove }: Pick<DocRowProps, "doc" | "pending" | "onMove" | "onPreview" | "onReveal" | "onRemove">) {
  return (
    <>
      {onMove && !pending && <MoveButtons doc={doc} onMove={onMove} />}
      {onPreview && <DetailsButton doc={doc} onPreview={onPreview} />}
      {onReveal && <RevealButton doc={doc} onReveal={onReveal} />}
      <RemoveButton doc={doc} onRemove={onRemove} />
    </>
  );
}

/** Teclado de la fila: Inicio y Fin (si hay virtualización) y luego el de toda fila (flechas, Espacio, Intro, Supr, Alt+flechas). */
function rowKeyHandler(p: DocRowProps) {
  const { doc: d, pending, onRemove, onToggle, onPreview, onMove, onJump } = p;
  return (e: KeyboardEvent<HTMLElement>) => {
    if (onJump?.(e)) return;
    onRowKeyDown(e, {
      remove: () => onRemove(d.path),
      toggle: onToggle && (() => onToggle(d.path)),
      open: onPreview && (() => onPreview(d.path, true)),
      move: onMove && !pending ? (delta) => onMove(d.path, delta) : undefined,
    });
  };
}

/**
 * Igualdad de propiedades para el `memo` de la fila: superficial, salvo `slot`, que se compara por sus campos. Sin esto cada
 * pintado de la lista (cada fotograma al desplazarla o al arrastrar) volvía a renderizar todas las filas visibles.
 */
export function sameRowProps(a: DocRowProps, b: DocRowProps): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof DocRowProps)[]);
  for (const k of keys) if (k === "slot" ? !sameSlot(a.slot, b.slot) : !Object.is(a[k], b[k])) return false;
  return true;
}

/**
 * Una fila de documento. Es `memo` (con `sameRowProps`): al desplazar la lista virtualizada solo se pintan las filas que entran,
 * las demás conservan sus propiedades y no se vuelven a renderizar (lo que mantiene los 60 fps con 500 documentos).
 */
export const DocRow = memo(function DocRow(props: DocRowProps) {
  const { t } = useTranslation();
  const { doc: d, pending, duplicate, checked, password, slot, onToggle, onPreview, onTryPassword } = props;
  return (
    <li
      {...slotAttrs(slot)}
      data-row
      data-path={docKey(d)}
      tabIndex={0}
      aria-haspopup="menu"
      aria-keyshortcuts="Delete ArrowUp ArrowDown ContextMenu Shift+F10"
      data-piece-row={d.piece ? "" : undefined}
      data-lifted={props.lifted ? "" : undefined}
      className={`flex flex-wrap items-center gap-3 py-1 text-sm short:py-0.5 ${props.lifted ? "opacity-50" : ""} focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none focus-visible:ring-inset ${d.piece ? "pr-4 pl-9" : "px-4"} ${slotBorder(slot)}`}
      // Solo con la fila enfocada: dentro del campo de contraseña las teclas editan el texto.
      onKeyDown={rowKeyHandler(props)}
    >
      {props.drag && !pending && <DragHandle path={d.path} name={d.name} drag={props.drag} lifted={props.lifted ?? false} className="-ml-2" />}
      {onToggle && <Checkbox aria-label={t("row.select", { name: d.name })} checked={checked} onCheckedChange={() => onToggle(d.path)} />}
      <PreviewTrigger doc={d} onPreview={onPreview}>
        <DocThumb doc={d} variant="row" password={password} />
      </PreviewTrigger>
      <TextTip className="min-w-0 flex-1 truncate" tip={d.path}>
        {d.name}
      </TextTip>
      <RowInfo doc={d} pending={pending} duplicate={duplicate} onShowDuplicates={props.onShowDuplicates} advancedFrom={props.advancedFrom} />
      <RowActions doc={d} pending={pending} onMove={props.onMove} onPreview={onPreview} onReveal={props.onReveal} onRemove={props.onRemove} />
      {pending && isProtected(d) && onTryPassword && <PasswordField name={d.name} path={d.path} status={d.status} onTry={onTryPassword} />}
    </li>
  );
}, sameRowProps);
