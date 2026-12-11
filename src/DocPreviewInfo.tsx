import { useEffect, useState, type ReactNode } from "react";
import { Copy, FileText, FolderSearch, Info, KeyRound, Layers, RotateCw, ShieldCheck, Tags } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "./api";
import { describeError } from "./errors";
import { formatBytes, formatDate, formatPages, formatPageSize } from "./format";
import type { DocInfo, DocumentDetails } from "./types";

/** Dónde queda un documento en el plan de lotes (pestaña «Lote»). */
export interface Placement {
  lot: number;
  /** Posición del documento dentro del lote (1 = primero). */
  order: number;
  /** Cuántos documentos tiene el lote. */
  inLot: number;
  /** Páginas del lote que ocupa este documento. */
  startPage: number;
  endPage: number;
  /** El documento abre el lote / lo cierra (cortes del plan). */
  opensLot: boolean;
  closesLot: boolean;
}

type Loaded = { kind: "loading" } | { kind: "ready"; details: DocumentDetails } | { kind: "error"; message: string };

const orDash = (v: string | number | null | undefined) => (v == null || v === "" ? "—" : String(v));

function encryptionText(d: DocumentDetails): string {
  if (!d.encrypted) return "No";
  const parts = ["Sí"];
  if (d.encryption) parts.push(d.encryption);
  if (d.locked) parts.push("requiere contraseña");
  return parts.join(" · ");
}

const orientation = (w: number | null, h: number | null) => (w == null || h == null ? "—" : w > h ? "Horizontal" : "Vertical");

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-4">
    <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
    <dd className="min-w-0 text-right text-sm tabular-nums break-words">{children}</dd>
  </div>
);

function Group({ icon: Icon, title, children }: { icon: typeof Info; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 rounded-lg border bg-card p-3">
      <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        <Icon className="size-3.5" aria-hidden />
        {title}
      </h3>
      <dl className="flex flex-col gap-2">{children}</dl>
    </section>
  );
}

/** Ruta con puntos suspensivos en medio: se conserva el principio y el final (el nombre), que es lo que identifica. */
function MiddlePath({ path }: { path: string }) {
  if (path.length <= 32) return <span title={path}>{path}</span>;
  const cut = path.length - 22;
  return (
    <span title={path} className="flex min-w-0 max-w-full">
      <span className="truncate">{path.slice(0, cut)}</span>
      <span className="shrink-0">{path.slice(cut)}</span>
    </span>
  );
}

function PathRow({ path, onReveal }: { path: string; onReveal: () => void }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs text-muted-foreground">Ubicación</dt>
      <dd className="flex items-center gap-1 text-sm">
        <div className="min-w-0 flex-1">
          <MiddlePath path={path} />
        </div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Copiar ruta" title="Copiar ruta" onClick={() => void navigator.clipboard?.writeText(path)}>
          <Copy aria-hidden />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Abrir ubicación" title="Abrir ubicación" onClick={onReveal}>
          <FolderSearch aria-hidden />
        </Button>
      </dd>
    </div>
  );
}

function DetailsSkeleton() {
  return (
    <div role="status" aria-label="Leyendo detalles…" className="flex flex-col gap-3">
      <span className="sr-only">Leyendo detalles…</span>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-24 w-full rounded-lg motion-reduce:animate-none" />
      ))}
    </div>
  );
}

function GeneralTab({ doc, d, onReveal }: { doc: DocInfo; d: DocumentDetails; onReveal: () => void }) {
  const meta = [
    ["Título", d.title],
    ["Autor", d.author],
    ["Productor", d.producer],
    ["Creador", d.creator],
  ].filter(([, v]) => v);
  return (
    <div className="flex flex-col gap-3">
      <Group icon={FileText} title="Documento">
        <Row label="Páginas">{d.pages == null ? "—" : formatPages(d.pages)}</Row>
        <Row label="Tamaño de página">{formatPageSize(d.pageWidthPt, d.pageHeightPt, d.pageFormat)}</Row>
        <Row label="Orientación">{orientation(d.pageWidthPt, d.pageHeightPt)}</Row>
        <Row label="Versión de PDF">{orDash(d.pdfVersion)}</Row>
      </Group>
      <Group icon={Layers} title="Archivo">
        <Row label="Peso">{formatBytes(d.size)}</Row>
        <Row label="Bytes">{`${bytesText(d.size)} bytes`}</Row>
        <Row label="Modificado">{formatDate(d.modified)}</Row>
        {!!doc.created && <Row label="Creado">{formatDate(doc.created)}</Row>}
        <PathRow path={doc.path} onReveal={onReveal} />
      </Group>
      {meta.length > 0 && (
        <Group icon={Tags} title="Metadatos del PDF">
          {meta.map(([k, v]) => (
            <Row key={k} label={k as string}>
              {v}
            </Row>
          ))}
        </Group>
      )}
    </div>
  );
}

function SecurityTab({ doc, d }: { doc: DocInfo; d: DocumentDetails }) {
  return (
    <Group icon={ShieldCheck} title="Seguridad">
      <Row label="Cifrado">{encryptionText(d)}</Row>
      <Row label="Contraseña para abrir">{d.locked ? "Requerida" : d.encrypted ? "Ya indicada" : "No hace falta"}</Row>
      <Row label="Permisos">{doc.readOnly ? "Con restricciones (se une igualmente)" : "Sin restricciones"}</Row>
    </Group>
  );
}

function LotTab({ placement }: { placement: Placement | null | undefined }) {
  if (!placement)
    return (
      <Group icon={Layers} title="En el plan">
        <p className="text-sm text-muted-foreground">Este documento no está en ningún lote: no se unirá.</p>
      </Group>
    );
  return (
    <Group icon={Layers} title="En el plan">
      <Row label="Lote">{`Lote ${placement.lot}`}</Row>
      <Row label="Orden en el lote">{`${placement.order} de ${placement.inLot}`}</Row>
      <Row label="Páginas en el lote">{`${placement.startPage}–${placement.endPage}`}</Row>
      {(placement.opensLot || placement.closesLot) && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {placement.opensLot && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-[var(--brand-text)]">Abre el lote {placement.lot}</span>}
          {placement.closesLot && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-[var(--brand-text)]">Cierra el lote {placement.lot}</span>}
        </div>
      )}
    </Group>
  );
}

/** Metadatos del documento (spec §5.15) en pestañas General · Seguridad · Lote, con esqueleto, error y reintento. */
export function DetailsPanel({ doc, password, placement, onReveal }: { doc: DocInfo; password?: string; placement?: Placement | null; onReveal: () => void }) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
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
  }, [doc.path, password, attempt]);

  return (
    <section aria-label={`Detalles de ${doc.name}`} className="flex min-w-0 flex-col gap-3">
      {loaded.kind === "loading" && <DetailsSkeleton />}
      {loaded.kind === "error" && (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
          <p className="flex items-start gap-2">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            No se pudieron leer los detalles: {loaded.message}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            <RotateCw aria-hidden />
            Reintentar
          </Button>
        </div>
      )}
      {loaded.kind === "ready" && (
        <>
          {loaded.details.problem && (
            <p role="status" className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              {loaded.details.problem}
            </p>
          )}
          <Tabs defaultValue="general" className="min-w-0 gap-3">
            <TabsList className="w-full">
              <TabsTrigger value="general">General</TabsTrigger>
              <TabsTrigger value="seguridad">
                <KeyRound aria-hidden />
                Seguridad
              </TabsTrigger>
              <TabsTrigger value="lote">Lote</TabsTrigger>
            </TabsList>
            <TabsContent value="general" forceMount className="data-[state=inactive]:hidden">
              <GeneralTab doc={doc} d={loaded.details} onReveal={onReveal} />
            </TabsContent>
            <TabsContent value="seguridad" forceMount className="data-[state=inactive]:hidden">
              <SecurityTab doc={doc} d={loaded.details} />
            </TabsContent>
            <TabsContent value="lote" forceMount className="data-[state=inactive]:hidden">
              <LotTab placement={placement} />
            </TabsContent>
          </Tabs>
        </>
      )}
    </section>
  );
}

/** Miles con punto, sin depender de la configuración regional (en «es» 1536 no se agrupa). */
const bytesText = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
