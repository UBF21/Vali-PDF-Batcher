import type { ReactNode } from "react";
import { BlankBadge } from "./BlankBadge";
import type { TFunction } from "i18next";
import { ArrowDown, ArrowUp, CircleAlert, Copy, CornerRightUp, Eye, FolderSearch, Info, Scissors, Trash2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { DocInfo } from "./types";

// Piezas que comparten la vista Lista y la vista Miniaturas: las mismas acciones, con los mismos nombres accesibles.

/** Clave del texto de estado de cada pendiente (se traduce al pintar). */
const PENDING_KEY = {
  needsPassword: "row.status.protected",
  wrongPassword: "row.status.protected",
  corrupt: "row.status.corrupt",
  unreadable: "row.status.unreadable",
  zeroPages: "row.status.zeroPages",
  cloudOnly: "row.status.cloudOnly",
  inUse: "row.status.inUse",
  allBlank: "row.status.allBlank",
} as const;

/** ¿Protegido con contraseña? El ámbar es solo para esto; un documento dañado o vacío va en tinta neutra. */
export const isProtected = (d: DocInfo) => d.status === "needsPassword" || d.status === "wrongPassword";

const BUTTON = "text-muted-foreground";

export function RevealButton({ doc, onReveal, className }: { doc: DocInfo; onReveal: (path: string) => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <Button type="button" variant="ghost" size="icon-lg"
      className={cn(BUTTON, "hover:text-foreground", className)}
      onClick={() => onReveal(doc.path)}
      aria-label={t("row.reveal", { name: doc.name })}
      title={t("row.reveal", { name: doc.name })}
    >
      <FolderSearch className="size-4" aria-hidden="true" />
    </Button>
  );
}

/** Quitar una pieza quita el documento ORIGINAL con todas sus piezas: la etiqueta lo dice con el nombre del archivo. */
function removeLabel(t: TFunction, doc: DocInfo): string {
  return doc.piece ? t("row.removeWhole", { name: doc.path.split(/[\\/]/).pop() ?? doc.name }) : t("row.remove", { name: doc.name });
}

export function RemoveButton({ doc, onRemove, className }: { doc: DocInfo; onRemove: (path: string) => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <Button type="button" variant="ghost" size="icon-lg"
      className={cn(BUTTON, "hover:text-destructive", className)}
      onClick={() => onRemove(doc.path)}
      aria-label={removeLabel(t, doc)}
      title={removeLabel(t, doc)}
    >
      <Trash2 className="size-4" aria-hidden="true" />
    </Button>
  );
}

/** Subir y Bajar un documento dentro del orden manual (spec §5.2); también con Alt + flecha arriba o abajo. */
export function MoveButtons({ doc, onMove, className }: { doc: DocInfo; onMove: (path: string, delta: -1 | 1) => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <>
      <Button type="button" variant="ghost" size="icon-lg" className={cn(BUTTON, "hover:text-foreground", className)} onClick={() => onMove(doc.path, -1)} aria-label={t("row.up", { name: doc.name })} title={t("row.upTitle", { name: doc.name })}>
        <ArrowUp className="size-4" aria-hidden="true" />
      </Button>
      <Button type="button" variant="ghost" size="icon-lg" className={cn(BUTTON, "hover:text-foreground", className)} onClick={() => onMove(doc.path, 1)} aria-label={t("row.down", { name: doc.name })} title={t("row.downTitle", { name: doc.name })}>
        <ArrowDown className="size-4" aria-hidden="true" />
      </Button>
    </>
  );
}

/** «Detalles»: abre la miniatura ampliada con el panel de metadatos ya desplegado (spec §5.15). */
export function DetailsButton({ doc, onPreview, className }: { doc: DocInfo; onPreview: (path: string, details: boolean) => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <Button type="button" variant="ghost" size="icon-lg"
      className={cn(BUTTON, "hover:text-foreground", className)}
      onClick={() => onPreview(doc.path, true)}
      aria-label={t("row.details", { name: doc.name })}
      title={t("row.details", { name: doc.name })}
    >
      <Info className="size-4" aria-hidden="true" />
    </Button>
  );
}

/**
 * La miniatura como botón «Ampliar miniatura de …». Solo si el documento se puede leer y hay a dónde ampliar;
 * si no, la miniatura (candado o icono) va sola. `data-preview-trigger` permite devolver el foco al cerrar la ampliada.
 */
export function PreviewTrigger({
  doc,
  onPreview,
  className,
  children,
}: {
  doc: DocInfo;
  onPreview?: (path: string, details: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (!onPreview || doc.status !== "ok") return <>{children}</>;
  return (
    <Button
      type="button"
      variant="ghost"
      data-preview-trigger={doc.path}
      aria-label={t("row.zoom", { name: doc.name })}
      title={t("row.zoomTitle")}
      className={cn("relative hit-40 h-auto w-auto rounded-md p-0 hover:bg-transparent dark:hover:bg-transparent", className)}
      onClick={() => onPreview(doc.path, false)}
    >
      {children}
    </Button>
  );
}

/** Texto de estado de un pendiente: «Protegido · no se unirá», con ámbar solo si es de contraseña. */
export function PendingStatus({ doc }: { doc: DocInfo }) {
  const { t } = useTranslation();
  const locked = isProtected(doc);
  return (
    <span
      className={`flex items-center gap-1 text-xs ${locked ? "text-warn" : "text-muted-foreground"}`}
      title={doc.status === "cloudOnly" ? t("row.cloudHint") : doc.status === "inUse" ? t("row.inUseHint") : undefined}
    >
      {locked ? <TriangleAlert className="size-3.5" aria-hidden /> : <CircleAlert className="size-3.5" aria-hidden />}
      {t("row.wontMerge", { status: t(PENDING_KEY[doc.status as keyof typeof PENDING_KEY] ?? "row.status.pending") })}
    </span>
  );
}

/** Avisos de un documento que sí se une: restricciones de permisos y copia de otro anterior. */
export function DocFlags({ doc, duplicate, onShowDuplicates, advancedFrom }: { doc: DocInfo; duplicate: boolean; onShowDuplicates?: (path: string) => void; advancedFrom?: number }) {
  const { t } = useTranslation();
  return (
    <>
      {doc.piece && (
        <span data-piece className="flex items-center gap-1 text-xs text-muted-foreground" title={`${t("row.pieceTitle")} · ${t("row.willSplit", { count: doc.piece.total })}`}>
          <Scissors className="size-3.5" aria-hidden />
          {t("row.piece", { n: doc.piece.n, total: doc.piece.total, from: doc.piece.from, to: doc.piece.to, pages: doc.piece.originalPages })}
        </span>
      )}
      {advancedFrom !== undefined && (
        <span data-advanced role="img" className="flex items-center text-muted-foreground" aria-label={t("row.advanced", { from: advancedFrom })} title={t("row.advanced", { from: advancedFrom })}>
          <CornerRightUp className="size-4" aria-hidden />
        </span>
      )}
      <BlankBadge doc={doc} />
      {doc.readOnly && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground" title={t("row.readOnlyTitle")}>
          <Eye className="size-3.5" aria-hidden />
          {t("row.readOnly")}
        </span>
      )}
      {duplicate && !onShowDuplicates && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground" title={t("dupes.badgeTitle")}>
          <Copy className="size-3.5" aria-hidden />
          {t("dupes.badge")}
        </span>
      )}
      {duplicate && onShowDuplicates && (
        <button
          type="button"
          data-dupe-badge
          aria-label={t("dupes.badgeAria", { name: doc.name })}
          title={t("dupes.badgeTitle")}
          onClick={() => onShowDuplicates(doc.path)}
          className="flex items-center gap-1 rounded-sm text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Copy className="size-3.5" aria-hidden />
          {t("dupes.badge")}
        </button>
      )}
    </>
  );
}
