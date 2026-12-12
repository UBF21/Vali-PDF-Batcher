import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, CircleAlert, Copy, Eye, FolderSearch, Info, Trash2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { DocInfo } from "./types";

// Piezas que comparten la vista Lista y la vista Miniaturas: las mismas acciones, con los mismos nombres accesibles.

export const PENDING_LABEL: Record<string, string> = {
  needsPassword: "Protegido",
  wrongPassword: "Protegido",
  corrupt: "Dañado",
  unreadable: "No se pudo abrir",
  zeroPages: "0 páginas",
  cloudOnly: "Solo en la nube",
};

/** ¿Protegido con contraseña? El ámbar es solo para esto; un documento dañado o vacío va en tinta neutra. */
export const isProtected = (d: DocInfo) => d.status === "needsPassword" || d.status === "wrongPassword";

const BUTTON = "text-muted-foreground";

export function RevealButton({ doc, onReveal, className }: { doc: DocInfo; onReveal: (path: string) => void; className?: string }) {
  return (
    <Button type="button" variant="ghost" size="icon-lg"
      className={cn(BUTTON, "hover:text-foreground", className)}
      onClick={() => onReveal(doc.path)}
      aria-label={`Abrir ubicación de ${doc.name}`}
      title={`Abrir ubicación de ${doc.name}`}
    >
      <FolderSearch className="size-4" aria-hidden="true" />
    </Button>
  );
}

export function RemoveButton({ doc, onRemove, className }: { doc: DocInfo; onRemove: (path: string) => void; className?: string }) {
  return (
    <Button type="button" variant="ghost" size="icon-lg"
      className={cn(BUTTON, "hover:text-destructive", className)}
      onClick={() => onRemove(doc.path)}
      aria-label={`Quitar ${doc.name}`}
      title={`Quitar ${doc.name}`}
    >
      <Trash2 className="size-4" aria-hidden="true" />
    </Button>
  );
}

/** Subir y Bajar un documento dentro del orden manual (spec §5.2); también con Alt + flecha arriba o abajo. */
export function MoveButtons({ doc, onMove, className }: { doc: DocInfo; onMove: (path: string, delta: -1 | 1) => void; className?: string }) {
  return (
    <>
      <Button type="button" variant="ghost" size="icon-lg" className={cn(BUTTON, "hover:text-foreground", className)} onClick={() => onMove(doc.path, -1)} aria-label={`Subir ${doc.name}`} title={`Subir ${doc.name} (Alt + ↑)`}>
        <ArrowUp className="size-4" aria-hidden="true" />
      </Button>
      <Button type="button" variant="ghost" size="icon-lg" className={cn(BUTTON, "hover:text-foreground", className)} onClick={() => onMove(doc.path, 1)} aria-label={`Bajar ${doc.name}`} title={`Bajar ${doc.name} (Alt + ↓)`}>
        <ArrowDown className="size-4" aria-hidden="true" />
      </Button>
    </>
  );
}

/** «Detalles»: abre la miniatura ampliada con el panel de metadatos ya desplegado (spec §5.15). */
export function DetailsButton({ doc, onPreview, className }: { doc: DocInfo; onPreview: (path: string, details: boolean) => void; className?: string }) {
  return (
    <Button type="button" variant="ghost" size="icon-lg"
      className={cn(BUTTON, "hover:text-foreground", className)}
      onClick={() => onPreview(doc.path, true)}
      aria-label={`Detalles de ${doc.name}`}
      title={`Detalles de ${doc.name}`}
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
  if (!onPreview || doc.status !== "ok") return <>{children}</>;
  return (
    <Button
      type="button"
      variant="ghost"
      data-preview-trigger={doc.path}
      aria-label={`Ampliar miniatura de ${doc.name}`}
      title="Ampliar miniatura"
      className={cn("h-auto w-auto rounded-md p-0 hover:bg-transparent dark:hover:bg-transparent", className)}
      onClick={() => onPreview(doc.path, false)}
    >
      {children}
    </Button>
  );
}

/** Texto de estado de un pendiente: «Protegido · no se unirá», con ámbar solo si es de contraseña. */
export function PendingStatus({ doc }: { doc: DocInfo }) {
  const locked = isProtected(doc);
  return (
    <span
      className={`flex items-center gap-1 text-xs ${locked ? "text-warn" : "text-muted-foreground"}`}
      title={doc.status === "cloudOnly" ? "Está solo en la nube (OneDrive): descárgalo con «Mantener siempre en este dispositivo» y vuelve a añadirlo" : undefined}
    >
      {locked ? <TriangleAlert className="size-3.5" aria-hidden /> : <CircleAlert className="size-3.5" aria-hidden />}
      {PENDING_LABEL[doc.status] ?? "Pendiente"} · no se unirá
    </span>
  );
}

/** Avisos de un documento que sí se une: restricciones de permisos y copia de otro anterior. */
export function DocFlags({ doc, duplicate, onShowDuplicates }: { doc: DocInfo; duplicate: boolean; onShowDuplicates?: (path: string) => void }) {
  const { t } = useTranslation();
  return (
    <>
      {doc.readOnly && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground" title="Tiene restricciones de permisos; se unirá igualmente">
          <Eye className="size-3.5" aria-hidden />
          Solo lectura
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
