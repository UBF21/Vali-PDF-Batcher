import { Lock } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { buildRows } from "./lots";
import { formatBytes, formatPages } from "./format";
import { PasswordField } from "./PendingPasswords";
import { DetailsButton, DocFlags, isProtected, MoveButtons, PendingStatus, PreviewTrigger, RemoveButton, RevealButton } from "./DocActions";
import { DocThumb } from "./DocThumb";
import { onRowKeyDown } from "./rowKeys";
import type { DocInfo, DocStatus, Plan } from "./types";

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
  onPreview,
  passwordFor,
  onMove,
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
  /** Si se da, cada fila ofrece ampliar su miniatura y «Detalles» (spec §5.15). `details`: abrir con el panel desplegado. */
  onPreview?: (path: string, details: boolean) => void;
  /** Contraseña de sesión de un documento desbloqueado (solo en memoria), para pedir su miniatura. */
  passwordFor?: (path: string) => string | undefined;
  /** Con el orden manual: subir (-1) o bajar (+1) un documento de un lote. */
  onMove?: (path: string, delta: -1 | 1) => void;
}) {
  const rows = buildRows(docs, plan);
  return (
    <ul data-row-list className="divide-y overflow-hidden rounded-xl border bg-card shadow-xs" aria-label="Documentos por lote">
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
        const protectedDoc = isProtected(d);
        return (
          <li
            key={`${d.path}${i}`}
            data-row
            data-path={d.path}
            tabIndex={0}
            aria-keyshortcuts="Delete ArrowUp ArrowDown"
            className="flex flex-wrap items-center gap-3 px-4 py-1 text-sm focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none focus-visible:ring-inset"
            // Solo con la fila enfocada: dentro del campo de contraseña las teclas editan el texto.
            onKeyDown={(e) =>
              onRowKeyDown(e, {
                remove: () => onRemove(d.path),
                toggle: onToggle && (() => onToggle(d.path)),
                open: onPreview && (() => onPreview(d.path, true)),
                move: onMove && r.kind === "doc" ? (delta) => onMove(d.path, delta) : undefined,
              })
            }
          >
            {onToggle && (
              <Checkbox
                aria-label={`Seleccionar ${d.name}`}
                checked={selected?.has(d.path) ?? false}
                onCheckedChange={() => onToggle(d.path)}
              />
            )}
            <PreviewTrigger doc={d} onPreview={onPreview}>
              <DocThumb doc={d} variant="row" password={passwordFor?.(d.path)} />
            </PreviewTrigger>
            <span className="min-w-0 flex-1 truncate" title={d.path}>
              {d.name}
            </span>
            {r.kind === "pending" ? (
              <PendingStatus doc={d} />
            ) : (
              <>
                <DocFlags doc={d} duplicate={duplicates?.has(d.path) ?? false} />
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatPages(d.pages ?? 0)} · {formatBytes(d.size)}
                </span>
              </>
            )}
            {onMove && r.kind === "doc" && <MoveButtons doc={d} onMove={onMove} />}
            {onPreview && <DetailsButton doc={d} onPreview={onPreview} />}
            {onReveal && <RevealButton doc={d} onReveal={onReveal} />}
            <RemoveButton doc={d} onRemove={onRemove} />
            {r.kind === "pending" && protectedDoc && onTryPassword && (
              <PasswordField name={d.name} path={d.path} status={d.status} onTry={onTryPassword} />
            )}
          </li>
        );
      })}
    </ul>
  );
}
