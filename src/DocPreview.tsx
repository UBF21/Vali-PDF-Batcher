import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Info, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "./api";
import { describeError } from "./errors";
import { DocThumb } from "./DocThumb";
import { formatBytes, formatDate, formatPages, formatPageSize } from "./format";
import type { DocInfo, DocumentDetails } from "./types";

/** Qué documento se ve ampliado y si su panel de detalle está abierto. */
export interface PreviewTarget {
  path: string;
  details: boolean;
}

type Loaded = { kind: "loading" } | { kind: "ready"; details: DocumentDetails } | { kind: "error"; message: string };

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="break-words text-sm tabular-nums">{children}</dd>
  </div>
);

const orDash = (v: string | number | null | undefined) => (v == null || v === "" ? "—" : String(v));

function encryptionText(d: DocumentDetails): string {
  if (!d.encrypted) return "No";
  const parts = ["Sí"];
  if (d.encryption) parts.push(d.encryption);
  if (d.locked) parts.push("requiere contraseña");
  return parts.join(" · ");
}

/** Metadatos del documento (spec §5.15): páginas, tamaño de página, versión de PDF, cifrado, fecha y peso. */
function DetailsPanel({ doc, password }: { doc: DocInfo; password?: string }) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    setLoaded({ kind: "loading" });
    api.documentDetails(doc.path, password).then(
      (details) => live && setLoaded({ kind: "ready", details }),
      (e: unknown) => live && setLoaded({ kind: "error", message: describeError(e) }),
    );
    return () => {
      live = false;
    };
  }, [doc.path, password]);

  return (
    <section aria-label={`Detalles de ${doc.name}`} className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-4">
      {loaded.kind === "loading" && (
        <p role="status" className="text-sm text-muted-foreground">
          Leyendo detalles…
        </p>
      )}
      {loaded.kind === "error" && (
        <p role="alert" className="flex items-start gap-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          No se pudieron leer los detalles: {loaded.message}
        </p>
      )}
      {loaded.kind === "ready" && <DetailsList details={loaded.details} path={doc.path} />}
    </section>
  );
}

function DetailsList({ details: d, path }: { details: DocumentDetails; path: string }) {
  return (
    <>
      {d.problem && (
        <p role="status" className="flex items-start gap-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {d.problem}
        </p>
      )}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
        <Row label="Páginas">{d.pages == null ? "—" : formatPages(d.pages)}</Row>
        <Row label="Tamaño de página">{formatPageSize(d.pageWidthPt, d.pageHeightPt, d.pageFormat)}</Row>
        <Row label="Versión de PDF">{orDash(d.pdfVersion)}</Row>
        <Row label="Cifrado">{encryptionText(d)}</Row>
        <Row label="Peso">{formatBytes(d.size)}</Row>
        <Row label="Modificado">{formatDate(d.modified)}</Row>
        <div className="col-span-2">
          <Row label="Ubicación">{path}</Row>
        </div>
      </dl>
    </>
  );
}

interface DocPreviewProps {
  /** Documentos que se pueden recorrer con las flechas, en el orden en que se ven. */
  docs: DocInfo[];
  target: PreviewTarget | null;
  onTarget: (t: PreviewTarget) => void;
  onClose: () => void;
  /** Contraseña de sesión de un documento que el usuario desbloqueó (solo en memoria). */
  passwordFor: (path: string) => string | undefined;
}

function PreviewHeader({ doc, index, total, onClose }: { doc: DocInfo; index: number; total: number; onClose: () => void }) {
  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <DialogTitle className="truncate" title={doc.path}>
          {doc.name}
        </DialogTitle>
        <DialogDescription className="mt-1">
          Página 1{doc.pages ? ` de ${doc.pages}` : ""} · {formatBytes(doc.size)}
        </DialogDescription>
      </div>
      <span aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
        {index + 1} de {total}
      </span>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Cerrar" onClick={onClose}>
        <X aria-hidden />
      </Button>
    </div>
  );
}

function PreviewFooter({ index, total, details, onGo, onToggle }: { index: number; total: number; details: boolean; onGo: (to: number) => void; onToggle: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex gap-2">
        <Button type="button" variant="outline" aria-label="Documento anterior" disabled={index <= 0} onClick={() => onGo(index - 1)}>
          <ChevronLeft aria-hidden />
          Anterior
        </Button>
        <Button type="button" variant="outline" aria-label="Documento siguiente" disabled={index >= total - 1} onClick={() => onGo(index + 1)}>
          Siguiente
          <ChevronRight aria-hidden />
        </Button>
      </div>
      <Button type="button" variant="outline" aria-expanded={details} aria-controls="doc-details" onClick={onToggle}>
        <Info aria-hidden />
        Detalles
      </Button>
    </div>
  );
}

/** Devuelve el foco al botón que abrió la ampliada (el del documento que se estaba viendo al cerrar). */
function restoreFocus(path: string | null, e: Event) {
  const back = path && document.querySelector<HTMLElement>(`[data-preview-trigger="${CSS.escape(path)}"]`);
  if (!back) return;
  e.preventDefault();
  back.focus();
}

/** Miniatura ampliada (spec §5.15): la página 1 a mayor tamaño, navegable con teclado, con panel de detalle opcional. */
export function DocPreview({ docs, target, onTarget, onClose, passwordFor }: DocPreviewProps) {
  // Se recuerda el último documento visto para devolver el foco a su botón al cerrar, aunque `target` ya sea null.
  const last = useRef<string | null>(null);
  if (target) last.current = target.path;

  const index = target ? docs.findIndex((d) => d.path === target.path) : -1;
  const doc = index >= 0 ? docs[index] : null;
  const go = (to: number) => {
    const next = docs[to];
    if (next && target) onTarget({ path: next.path, details: target.details });
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight") go(index + 1);
    else if (e.key === "ArrowLeft") go(index - 1);
  };
  const protectedDoc = doc?.status === "needsPassword" || doc?.status === "wrongPassword";

  return (
    <Dialog open={!!doc} onOpenChange={(open) => !open && onClose()}>
      {doc && target && (
        <DialogContent
          showCloseButton={false}
          className="max-h-[92vh] max-w-[min(960px,calc(100%-2rem))] overflow-y-auto sm:max-w-[min(960px,calc(100%-2rem))]"
          onKeyDown={keys}
          onCloseAutoFocus={(e) => restoreFocus(last.current, e)}
        >
          <PreviewHeader doc={doc} index={index} total={docs.length} onClose={onClose} />
          <div className="flex flex-wrap gap-4">
            <div className="flex min-w-0 flex-1 flex-col items-center gap-3">
              <DocThumb key={doc.path} doc={doc} variant="zoom" password={passwordFor(doc.path)} alt={`Página 1 de ${doc.name}`} />
              {protectedDoc && (
                <p className="text-center text-sm text-muted-foreground">
                  Protegido con contraseña: escríbela en la lista y la página 1 aparecerá aquí.
                </p>
              )}
            </div>
            {target.details && (
              <div id="doc-details" className="w-full min-w-0 sm:w-72">
                <DetailsPanel doc={doc} password={passwordFor(doc.path)} />
              </div>
            )}
          </div>
          <PreviewFooter
            index={index}
            total={docs.length}
            details={target.details}
            onGo={go}
            onToggle={() => onTarget({ path: doc.path, details: !target.details })}
          />
        </DialogContent>
      )}
    </Dialog>
  );
}
