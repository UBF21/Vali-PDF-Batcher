import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, FolderSearch, Info, Lock, Maximize, Minus, Plus, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/Hint";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "./api";
import { DocThumb } from "./DocThumb";
import { DetailsPanel, type Placement } from "./DocPreviewInfo";
import { useLocale } from "./i18n/useLocale";
import type { DocInfo } from "./types";

export type { Placement } from "./DocPreviewInfo";

/** Qué documento se ve ampliado y si su panel de detalle está abierto. */
export interface PreviewTarget {
  path: string;
  details: boolean;
}

interface DocPreviewProps {
  /** Documentos que se pueden recorrer con las flechas, en el orden en que se ven. */
  docs: DocInfo[];
  target: PreviewTarget | null;
  onTarget: (t: PreviewTarget) => void;
  onClose: () => void;
  /** Contraseña de sesión de un documento que el usuario desbloqueó (solo en memoria). */
  passwordFor: (path: string) => string | undefined;
  /** Opcionales: sin ellos el visor sigue funcionando y oculta lo que no puede hacer. */
  onUnlock?: (path: string, password: string) => void;
  onRemove?: (path: string) => void;
  /** Posición del documento en el plan de lotes (pestaña «Lote»). */
  placementFor?: (path: string) => Placement | null;
  /** ¿Tiene el mismo contenido que uno anterior? */
  isDuplicate?: (path: string) => boolean;
}

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3];
const BROKEN = ["corrupt", "unreadable", "zeroPages"];

/**
 * Devuelve el foco al abrir la ampliada: al botón de miniatura del documento que se estaba viendo; si no existe
 * (p. ej. se abrió con «Detalles» en la lista), al elemento que la abrió, mientras siga en pantalla.
 */
function restoreFocus(path: string | null, opener: HTMLElement | null, e: Event) {
  const thumb = path && document.querySelector<HTMLElement>(`[data-preview-trigger="${CSS.escape(path)}"]`);
  const back = thumb || (opener?.isConnected ? opener : null);
  if (!back) return;
  e.preventDefault();
  back.focus();
}

function IconAction({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={label} className={danger ? "hover:text-destructive" : undefined} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function StatusBadges({ doc, unlocked, placement, duplicate }: { doc: DocInfo; unlocked: boolean; placement?: Placement | null; duplicate: boolean }) {
  const { t } = useLocale();
  const locked = doc.status === "needsPassword" || doc.status === "wrongPassword";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {locked && (
        <Badge variant="outline" className="text-warn">
          <Lock aria-hidden />
          {t("viewer.badge.encrypted")}
        </Badge>
      )}
      {unlocked && <Badge variant="secondary">{t("viewer.badge.unlocked")}</Badge>}
      {BROKEN.includes(doc.status) && <Badge variant="destructive">{t("viewer.badge.damaged")}</Badge>}
      {doc.status !== "ok" && !unlocked && <Badge variant="outline">{t("viewer.badge.pending")}</Badge>}
      {duplicate && <Badge variant="outline">{t("viewer.badge.duplicate")}</Badge>}
      {placement && <Badge variant="secondary">{t("viewer.badge.sealedIn", { lot: placement.lot })}</Badge>}
    </div>
  );
}

function PreviewHeader(props: {
  doc: DocInfo;
  unlocked: boolean;
  placement?: Placement | null;
  duplicate: boolean;
  details: boolean;
  onToggle: () => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const { doc } = props;
  const { t, fmt } = useLocale();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <DialogTitle className="truncate">{doc.name}</DialogTitle>
            </TooltipTrigger>
            <TooltipContent className="max-w-[min(32rem,90vw)] break-all">{doc.path}</TooltipContent>
          </Tooltip>
          <DialogDescription className="mt-0.5">
            {doc.pages ? t("viewer.pageOf", { pages: doc.pages, size: fmt.bytes(doc.size) }) : t("viewer.pageOne", { size: fmt.bytes(doc.size) })}
          </DialogDescription>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <IconAction label={t("viewer.reveal")} onClick={() => void api.revealPath?.(doc.path)}>
            <FolderSearch aria-hidden />
          </IconAction>
          {doc.status === "ok" && (
            <IconAction label={t("viewer.openFile")} onClick={() => void api.openPath?.(doc.path)}>
              <ExternalLink aria-hidden />
            </IconAction>
          )}
          {props.onRemove && (
            <IconAction label={t("viewer.removeFromLot")} danger onClick={props.onRemove}>
              <Trash2 aria-hidden />
            </IconAction>
          )}
          <Separator orientation="vertical" className="mx-1 h-5" />
          <Button type="button" variant="outline" size="sm" aria-expanded={props.details} aria-controls="doc-details" onClick={props.onToggle}>
            <Info aria-hidden />
            {t("viewer.details")}
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("viewer.close")} onClick={props.onClose}>
            <X aria-hidden />
          </Button>
        </div>
      </div>
      <StatusBadges doc={doc} unlocked={props.unlocked} placement={props.placement} duplicate={props.duplicate} />
    </div>
  );
}

function UnlockField({ doc, onUnlock }: { doc: DocInfo; onUnlock: (password: string) => void }) {
  const { t } = useLocale();
  const [value, setValue] = useState("");
  return (
    <form
      className="flex w-full max-w-xs flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (value) onUnlock(value);
      }}
    >
      <p className="text-center text-sm text-muted-foreground">
        {doc.status === "wrongPassword" ? t("viewer.wrongPassword") : t("viewer.needsPassword")}
      </p>
      <div className="flex gap-2">
        <Input type="password" aria-label={t("viewer.passwordOf", { name: doc.name })} autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />
        <Button type="submit" disabled={!value}>
          {t("viewer.unlock")}
        </Button>
      </div>
    </form>
  );
}

function ViewerBar({ index, total, zoom, onZoom, onGo }: { index: number; total: number; zoom: number; onZoom: (z: number) => void; onGo: (to: number) => void }) {
  const { t } = useLocale();
  const step = (dir: -1 | 1) => {
    const i = ZOOMS.findIndex((z) => z >= zoom - 0.001);
    onZoom(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (i < 0 ? ZOOMS.indexOf(1) : i) + dir))]);
  };
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border bg-card p-1">
      <div className="flex items-center gap-1">
        <Hint label={t("viewer.prevTip")}>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("viewer.prev")} disabled={index <= 0} onClick={() => onGo(index - 1)}>
            <ChevronLeft aria-hidden />
          </Button>
        </Hint>
        <span aria-live="polite" className="min-w-14 text-center text-xs text-muted-foreground tabular-nums">
          {t("viewer.position", { index: index + 1, total })}
        </span>
        <Hint label={t("viewer.nextTip")}>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("viewer.next")} disabled={index >= total - 1} onClick={() => onGo(index + 1)}>
            <ChevronRight aria-hidden />
          </Button>
        </Hint>
      </div>
      <div className="flex items-center gap-1">
        <Hint label={t("viewer.zoomOutTip")}>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("viewer.zoomOut")} disabled={zoom <= ZOOMS[0]} onClick={() => step(-1)}>
            <Minus aria-hidden />
          </Button>
        </Hint>
        <span className="min-w-10 text-center text-xs text-muted-foreground tabular-nums">{t("viewer.zoomPct", { pct: Math.round(zoom * 100) })}</span>
        <Hint label={t("viewer.zoomInTip")}>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("viewer.zoomIn")} disabled={zoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => step(1)}>
            <Plus aria-hidden />
          </Button>
        </Hint>
        <Hint label={t("viewer.fitTip")}>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("viewer.fit")} disabled={zoom === 1} onClick={() => onZoom(1)}>
            <Maximize aria-hidden />
          </Button>
        </Hint>
      </div>
    </div>
  );
}

/** Miniatura ampliada (spec §5.15): visor de la página 1 con zoom y navegación, e información agrupada a un lado. */
export function DocPreview({ docs, target, onTarget, onClose, passwordFor, onUnlock, onRemove, placementFor, isDuplicate }: DocPreviewProps) {
  const { t } = useLocale();
  // Se recuerda el último documento visto para devolver el foco a su botón al cerrar, aunque `target` ya sea null.
  const last = useRef<string | null>(null);
  if (target) last.current = target.path;
  // Quién tenía el foco al abrir (todavía no se ha movido al diálogo); se olvida al cerrar.
  const opener = useRef<HTMLElement | null>(null);
  if (target && !opener.current && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) opener.current = document.activeElement;

  const [zoom, setZoom] = useState(1);
  const index = target ? docs.findIndex((d) => d.path === target.path) : -1;
  const doc = index >= 0 ? docs[index] : null;
  const path = doc?.path;
  useEffect(() => setZoom(1), [path]);

  const go = (to: number) => {
    const next = docs[to];
    if (next && target) onTarget({ path: next.path, details: target.details });
  };
  const keys = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.getAttribute("role") === "tab") return;
    if (e.key === "ArrowRight") go(index + 1);
    else if (e.key === "ArrowLeft") go(index - 1);
    else if (e.key === "+" || e.key === "=") setZoom((z) => ZOOMS.find((v) => v > z) ?? z);
    else if (e.key === "-") setZoom((z) => [...ZOOMS].reverse().find((v) => v < z) ?? z);
    else if (e.key === "0") setZoom(1);
  };
  const protectedDoc = doc?.status === "needsPassword" || doc?.status === "wrongPassword";
  const password = doc ? passwordFor(doc.path) : undefined;
  const showDetails = !!target?.details;

  return (
    <Dialog open={!!doc} onOpenChange={(open) => !open && onClose()}>
      {doc && target && (
        <DialogContent
          showCloseButton={false}
          className="flex max-h-[92vh] w-[min(1120px,calc(100%-2rem))] max-w-none flex-col gap-3 overflow-hidden sm:max-w-none"
          onKeyDown={keys}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          onCloseAutoFocus={(e) => {
            restoreFocus(last.current, opener.current, e);
            opener.current = null;
          }}
        >
          <TooltipProvider delayDuration={300}>
            <PreviewHeader
              doc={doc}
              unlocked={!!password && doc.status === "ok"}
              placement={placementFor?.(doc.path)}
              duplicate={!!isDuplicate?.(doc.path)}
              details={showDetails}
              onToggle={() => onTarget({ path: doc.path, details: !showDetails })}
              onRemove={onRemove ? () => onRemove(doc.path) : undefined}
              onClose={onClose}
            />
            {/* Scroll nativo justificado (este contenedor y el visor de abajo): el visor es una región de paneo en dos ejes sobre contenido con CSS zoom
                y este contenedor solo desborda en ventana angosta (overflow-visible desde 900px); ScrollArea no encaja con ninguno de los dos. */}
            <div className={`grid min-h-0 flex-1 content-start gap-3 overflow-y-auto min-[900px]:overflow-visible ${showDetails ? "min-[900px]:grid-cols-[minmax(0,1fr)_22rem]" : ""}`}>
              <div className="flex min-h-0 min-w-0 shrink-0 flex-col gap-2 max-[899px]:h-[19rem] min-[900px]:shrink">
                <div className="flex min-h-48 flex-1 flex-col items-center gap-3 overflow-auto rounded-lg bg-muted p-4 [scrollbar-width:thin]">
                  <div className="flex flex-col items-center gap-3 " style={{ zoom }}>
                    <div className="shadow-lg">
                      <DocThumb key={doc.path} doc={doc} variant="zoom" password={password} alt={t("viewer.pageAlt", { name: doc.name })} />
                    </div>
                  </div>
                  {protectedDoc && (
                    <div className="flex w-full flex-col items-center gap-2">
                      {onUnlock ? (
                        <UnlockField doc={doc} onUnlock={(p) => onUnlock(doc.path, p)} />
                      ) : (
                        <p className="text-center text-sm text-muted-foreground">{t("viewer.unlockInList")}</p>
                      )}
                    </div>
                  )}
                  {BROKEN.includes(doc.status) && (
                    <p className="w-full text-center text-sm text-muted-foreground">
                      {t("viewer.broken")}
                    </p>
                  )}
                </div>
                <ViewerBar index={index} total={docs.length} zoom={zoom} onZoom={setZoom} onGo={go} />
              </div>
              {showDetails && (
                <ScrollArea id="doc-details" className="min-h-0 min-w-0 shrink-0 min-[900px]:shrink">
                  <div className="pr-3">
                    <DetailsPanel doc={doc} password={password} placement={placementFor?.(doc.path)} onReveal={() => void api.revealPath?.(doc.path)} />
                  </div>
                </ScrollArea>
              )}
            </div>
          </TooltipProvider>
        </DialogContent>
      )}
    </Dialog>
  );
}
