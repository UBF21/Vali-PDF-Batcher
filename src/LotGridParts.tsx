import type { TFunction } from "i18next";
import type { HTMLAttributes, MutableRefObject, RefObject } from "react";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card, type CardApi, type CardCaps, type CardSlot } from "./LotCard";
import type { Header, Item } from "./LotGridSections";
import { cutText } from "./lotText";
import type { Anchor } from "./anchor";
import type { DocInfo, DocStatus, Plan } from "./types";
import type { Line } from "./useRowDrag";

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
  onShowDuplicates?: (path: string) => void;
  onPreview?: (path: string, details: boolean) => void;
  passwordFor?: (path: string) => string | undefined;
  /** Con el orden manual: subir (-1) o bajar (+1) un documento de un lote. */
  onMove?: (path: string, delta: -1 | 1) => void;
  /** Con el orden manual: arrastrar tarjetas. Mueve `paths` como bloque delante de `before` (null = al final). Sin él no hay asas. */
  onMoveTo?: (paths: string[], before: string | null) => void;
  /** Lotes que acaban de cambiar al recalcularse el plan: su encabezado destella 1 s (spec §4.5). */
  flash?: ReadonlySet<number>;
  /** Documento al que volver al llegar de la otra vista (se desplaza a él una vez). */
  anchor?: Anchor | null;
}

/** Atiende una tecla de navegación de una tarjeta (la pone la rejilla que esté montada, estática o virtual). */
export type NavFn = (path: string, key: string) => boolean;

/** Lo que comparten la rejilla estática y la virtual: las propiedades, lo que se puede hacer y los manejadores estables. */
export interface GridShared {
  props: LotGridProps;
  caps: CardCaps;
  api: CardApi;
  /** La rejilla montada pone aquí su navegación 2D. */
  nav: MutableRefObject<NavFn>;
  /** …y aquí lo que hace al recibir el foco una tarjeta (con la virtual: tarjeta activa y anuncio de posición). */
  onFocused: MutableRefObject<(path: string) => void>;
  /** Línea de inserción del arrastre en curso (o null) y qué documentos están levantados. */
  line: Line | null;
  dragging: (path: string) => boolean;
  /** La rejilla virtual pone aquí cómo llevar a la vista una tarjeta que no está pintada (por su `docKey`). */
  reveal: MutableRefObject<(key: string) => void>;
  /** La caja de la rejilla (la misma para la estática y la virtual): el arrastre calcula el destino sobre ella. */
  box: RefObject<HTMLDivElement | null>;
}

/** Atributos de lista que lleva un encabezado en la rejilla virtual (el `li` de la lista accesible). */
type HeaderAria = Pick<HTMLAttributes<HTMLElement>, "role" | "aria-posinset" | "aria-setsize">;

/** El chip de corte de un lote o el encabezado de pendientes, igual que en la lista. */
export function SectionHeader({ header, maxPages, flashing, aria }: { header: Header; maxPages: number | null; flashing: boolean; aria?: HeaderAria }) {
  const { t } = useTranslation();
  if (header.kind === "pending") {
    return (
      <div {...aria} data-pending-header className="flex items-center gap-2 rounded-lg bg-muted/50 px-4 py-2 text-xs font-medium text-warn">
        <Lock className="size-3.5" aria-hidden />
        <span>{t("lots.pendingHeader", { count: header.count })}</span>
      </div>
    );
  }
  const { lot } = header;
  return (
    <div
      {...aria}
      data-lot-cut={lot.n}
      data-flash={flashing ? "" : undefined}
      className={`flex items-center gap-3 rounded-lg px-4 py-1 text-xs font-medium text-brand tabular-nums ${flashing ? "animate-lot-flash motion-reduce:animate-none" : ""}`}
    >
      <span className="h-px flex-1 border-t border-dashed border-brand/40" />
      <span>{cutText(t, lot, maxPages)}</span>
      <span className="h-px flex-1 border-t border-dashed border-brand/40" />
    </div>
  );
}

/** Una tarjeta con lo que le toca de las propiedades de la rejilla. */
export function CardOf({ item, shared, slot }: { item: Item; shared: GridShared; slot?: CardSlot }) {
  const { props, caps, api } = shared;
  const path = item.doc.path;
  return (
    <Card
      item={item}
      selected={props.selected?.has(path) ?? false}
      duplicate={props.duplicates?.has(path) ?? false}
      password={props.passwordFor?.(path)}
      caps={caps}
      api={api}
      lifted={shared.dragging(path)}
      slot={slot}
    />
  );
}

/** Texto accesible de una sección: «Pendientes» o «Lote 3». */
export const sectionLabel = (t: TFunction, header: Header): string => (header.kind === "pending" ? t("grid.pendingLabel") : t("grid.lotLabel", { n: header.lot.n }));
