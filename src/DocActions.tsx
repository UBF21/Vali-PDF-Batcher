import type { ReactNode } from "react";
import { CircleAlert, Copy, Eye, FolderSearch, Info, Trash2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DocInfo } from "./types";

// Piezas que comparten la vista Lista y la vista Miniaturas: las mismas acciones, con los mismos nombres accesibles.

export const PENDING_LABEL: Record<string, string> = {
  needsPassword: "Protegido",
  wrongPassword: "Protegido",
  corrupt: "Dañado",
  unreadable: "No se pudo abrir",
  zeroPages: "0 páginas",
};

/** ¿Protegido con contraseña? El ámbar es solo para esto; un documento dañado o vacío va en tinta neutra. */
export const isProtected = (d: DocInfo) => d.status === "needsPassword" || d.status === "wrongPassword";

const BUTTON =
  "inline-flex min-h-10 min-w-10 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none";

export function RevealButton({ doc, onReveal, className }: { doc: DocInfo; onReveal: (path: string) => void; className?: string }) {
  return (
    <button
      type="button"
      className={cn(BUTTON, "hover:text-foreground", className)}
      onClick={() => onReveal(doc.path)}
      aria-label={`Abrir ubicación de ${doc.name}`}
      title={`Abrir ubicación de ${doc.name}`}
    >
      <FolderSearch className="size-4" aria-hidden="true" />
    </button>
  );
}

export function RemoveButton({ doc, onRemove, className }: { doc: DocInfo; onRemove: (path: string) => void; className?: string }) {
  return (
    <button
      type="button"
      className={cn(BUTTON, "hover:text-destructive", className)}
      onClick={() => onRemove(doc.path)}
      aria-label={`Quitar ${doc.name}`}
      title={`Quitar ${doc.name}`}
    >
      <Trash2 className="size-4" aria-hidden="true" />
    </button>
  );
}

/** «Detalles»: abre la miniatura ampliada con el panel de metadatos ya desplegado (spec §5.15). */
export function DetailsButton({ doc, onPreview, className }: { doc: DocInfo; onPreview: (path: string, details: boolean) => void; className?: string }) {
  return (
    <button
      type="button"
      className={cn(BUTTON, "hover:text-foreground", className)}
      onClick={() => onPreview(doc.path, true)}
      aria-label={`Detalles de ${doc.name}`}
      title={`Detalles de ${doc.name}`}
    >
      <Info className="size-4" aria-hidden="true" />
    </button>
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
    <button
      type="button"
      data-preview-trigger={doc.path}
      aria-label={`Ampliar miniatura de ${doc.name}`}
      title="Ampliar miniatura"
      className={cn("rounded-md focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none", className)}
      onClick={() => onPreview(doc.path, false)}
    >
      {children}
    </button>
  );
}

/** Texto de estado de un pendiente: «Protegido · no se unirá», con ámbar solo si es de contraseña. */
export function PendingStatus({ doc }: { doc: DocInfo }) {
  const locked = isProtected(doc);
  return (
    <span className={`flex items-center gap-1 text-xs ${locked ? "text-warn" : "text-muted-foreground"}`}>
      {locked ? <TriangleAlert className="size-3.5" aria-hidden /> : <CircleAlert className="size-3.5" aria-hidden />}
      {PENDING_LABEL[doc.status] ?? "Pendiente"} · no se unirá
    </span>
  );
}

/** Avisos de un documento que sí se une: restricciones de permisos y copia de otro anterior. */
export function DocFlags({ doc, duplicate }: { doc: DocInfo; duplicate: boolean }) {
  return (
    <>
      {doc.readOnly && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground" title="Tiene restricciones de permisos; se unirá igualmente">
          <Eye className="size-3.5" aria-hidden />
          Solo lectura
        </span>
      )}
      {duplicate && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground" title="Tiene el mismo contenido que un documento anterior">
          <Copy className="size-3.5" aria-hidden />
          Duplicado
        </span>
      )}
    </>
  );
}
