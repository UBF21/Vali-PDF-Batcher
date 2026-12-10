import { CircleAlert, Copy, Eye, FileText, FileX, FolderSearch, Lock, Trash2, TriangleAlert } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { buildRows } from "./lots";
import { formatBytes, formatPages } from "./format";
import { PasswordField } from "./PendingPasswords";
import type { DocInfo, DocStatus, Plan } from "./types";

const PENDING_LABEL: Record<string, string> = {
  needsPassword: "Protegido",
  wrongPassword: "Protegido",
  corrupt: "Dañado",
  unreadable: "No se pudo abrir",
  zeroPages: "0 páginas",
};

export function LotList({
  docs,
  plan,
  maxPages,
  onRemove,
  duplicates,
  onTryPassword,
  selected,
  onToggle,
  onReveal,
}: {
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
}) {
  const rows = buildRows(docs, plan);
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-xs" aria-label="Documentos por lote">
      {rows.map((r, i) => {
        if (r.kind === "pendingHeader") {
          return (
            <li key="pendientes" className="flex items-center gap-2 bg-muted/50 px-4 py-2 text-xs font-medium text-warn">
              <Lock className="size-3.5" aria-hidden />
              <span>
                Pendientes · {r.count} · quedan fuera de los lotes hasta que los resuelvas
              </span>
            </li>
          );
        }
        if (r.kind === "cut") {
          return (
            <li key={`c${r.lot.n}`} className="flex items-center gap-3 bg-muted/50 px-4 py-2 text-xs font-medium text-brand tabular-nums">
              <span className="h-px flex-1 border-t border-dashed border-brand/40" />
              <span>
                Lote {r.lot.n} · {r.lot.pages}
                {maxPages ? `/${maxPages}` : ""} págs · ≈ {formatBytes(r.lot.estBytes)}
                {r.lot.exceeds && " · excede el límite"}
              </span>
              <span className="h-px flex-1 border-t border-dashed border-brand/40" />
            </li>
          );
        }
        const d = r.doc;
        // El ámbar es solo para lo protegido con contraseña; un documento dañado o vacío va en tinta neutra.
        const protectedDoc = d.status === "needsPassword" || d.status === "wrongPassword";
        return (
          <li
            key={`${d.path}${i}`}
            tabIndex={0}
            aria-keyshortcuts="Delete"
            className="flex flex-wrap items-center gap-3 px-4 py-1 text-sm focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none focus-visible:ring-inset"
            onKeyDown={(e) => {
              // Solo con la fila enfocada: Supr dentro del campo de contraseña edita el texto, no quita la fila.
              if (e.key === "Delete" && e.target === e.currentTarget) {
                e.preventDefault();
                onRemove(d.path);
              }
            }}
          >
            {onToggle && (
              <Checkbox
                aria-label={`Seleccionar ${d.name}`}
                checked={selected?.has(d.path) ?? false}
                onCheckedChange={() => onToggle(d.path)}
              />
            )}
            {r.kind !== "pending" ? (
              <FileText className="size-4 shrink-0 text-faint" aria-hidden />
            ) : protectedDoc ? (
              <Lock className="size-4 shrink-0 text-warn" aria-hidden />
            ) : (
              <FileX className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            )}
            <span className="min-w-0 flex-1 truncate" title={d.path}>
              {d.name}
            </span>
            {r.kind === "pending" ? (
              <span className={`flex items-center gap-1 text-xs ${protectedDoc ? "text-warn" : "text-muted-foreground"}`}>
                {protectedDoc ? <TriangleAlert className="size-3.5" aria-hidden /> : <CircleAlert className="size-3.5" aria-hidden />}
                {PENDING_LABEL[d.status] ?? "Pendiente"} · no se unirá
              </span>
            ) : (
              <>
                {d.readOnly && (
                  <span
                    className="flex items-center gap-1 text-xs text-muted-foreground"
                    title="Tiene restricciones de permisos; se unirá igualmente"
                  >
                    <Eye className="size-3.5" aria-hidden />
                    Solo lectura
                  </span>
                )}
                {duplicates?.has(d.path) && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground" title="Tiene el mismo contenido que un documento anterior">
                    <Copy className="size-3.5" aria-hidden />
                    Duplicado
                  </span>
                )}
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatPages(d.pages ?? 0)} · {formatBytes(d.size)}
                </span>
              </>
            )}
            {onReveal && (
              <button
                type="button"
                className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
                onClick={() => onReveal(d.path)}
                aria-label={`Abrir ubicación de ${d.name}`}
                title={`Abrir ubicación de ${d.name}`}
              >
                <FolderSearch className="size-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-destructive focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
              onClick={() => onRemove(d.path)}
              aria-label={`Quitar ${d.name}`}
              title={`Quitar ${d.name}`}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
            {r.kind === "pending" && protectedDoc && onTryPassword && (
              <PasswordField name={d.name} path={d.path} status={d.status} onTry={onTryPassword} />
            )}
          </li>
        );
      })}
    </ul>
  );
}
