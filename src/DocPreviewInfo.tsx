import { useEffect, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { Copy, FileText, FolderSearch, Info, KeyRound, Layers, RotateCw, ShieldCheck, Tags } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint, TextTip } from "@/components/Hint";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "./api";
import { describeError } from "./errors";
import { formatPageSize } from "./format";
import { useLocale } from "./i18n/useLocale";
import { renderMsg, techDetail } from "./recut";
import { TechDetail } from "./TechDetail";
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

function encryptionText(d: DocumentDetails, t: TFunction): string {
  if (!d.encrypted) return t("viewer.info.no");
  const parts = [t("viewer.info.yes")];
  if (d.encryption) parts.push(d.encryption);
  if (d.locked) parts.push(t("viewer.info.needsPasswordShort"));
  return parts.join(" · ");
}

const orientation = (w: number | null, h: number | null, t: TFunction) => (w == null || h == null ? "—" : w > h ? t("viewer.info.landscape") : t("viewer.info.portrait"));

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
  if (path.length <= 32) return <TextTip tip={path}>{path}</TextTip>;
  const cut = path.length - 22;
  // El texto se parte en dos tramos (el primero se recorta): el consejo lleva la ruta completa y el tramo es enfocable para leerla con el teclado.
  return (
    <TextTip tip={path} focusable data-full-path={path} className="flex min-w-0 max-w-full">
      <span className="truncate">{path.slice(0, cut)}</span>
      <span className="shrink-0">{path.slice(cut)}</span>
    </TextTip>
  );
}

function PathRow({ path, onReveal }: { path: string; onReveal: () => void }) {
  const { t } = useLocale();
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs text-muted-foreground">{t("viewer.info.location")}</dt>
      <dd className="flex items-center gap-1 text-sm">
        <div className="min-w-0 flex-1">
          <MiddlePath path={path} />
        </div>
        <Hint label={t("viewer.info.copyPath")}>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("viewer.info.copyPath")} onClick={() => void navigator.clipboard?.writeText(path)}>
            <Copy aria-hidden />
          </Button>
        </Hint>
        <Hint label={t("viewer.reveal")}>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("viewer.reveal")} onClick={onReveal}>
            <FolderSearch aria-hidden />
          </Button>
        </Hint>
      </dd>
    </div>
  );
}

function DetailsSkeleton() {
  const { t } = useLocale();
  return (
    <div role="status" aria-label={t("viewer.info.loading")} className="flex flex-col gap-3">
      <span className="sr-only">{t("viewer.info.loading")}</span>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-24 w-full rounded-lg motion-reduce:animate-none" />
      ))}
    </div>
  );
}

function GeneralTab({ doc, d, onReveal }: { doc: DocInfo; d: DocumentDetails; onReveal: () => void }) {
  const { t, locale, fmt } = useLocale();
  const meta = [
    [t("viewer.info.metaTitle"), d.title],
    [t("viewer.info.metaAuthor"), d.author],
    [t("viewer.info.metaProducer"), d.producer],
    [t("viewer.info.metaCreator"), d.creator],
  ].filter(([, v]) => v);
  return (
    <div className="flex flex-col gap-3">
      <Group icon={FileText} title={t("viewer.info.groupDocument")}>
        <Row label={t("viewer.info.pages")}>{d.pages == null ? "—" : t("units.pages", { count: d.pages, num: fmt.int(d.pages) })}</Row>
        <Row label={t("viewer.info.pageSize")}>{formatPageSize(d.pageWidthPt, d.pageHeightPt, d.pageFormat)}</Row>
        <Row label={t("viewer.info.orientation")}>{orientation(d.pageWidthPt, d.pageHeightPt, t)}</Row>
        <Row label={t("viewer.info.pdfVersion")}>{orDash(d.pdfVersion)}</Row>
      </Group>
      <Group icon={Layers} title={t("viewer.info.groupFile")}>
        <Row label={t("viewer.info.weight")}>{fmt.bytes(d.size)}</Row>
        <Row label={t("viewer.info.bytes")}>{t("viewer.info.bytesValue", { value: bytesText(d.size, locale) })}</Row>
        <Row label={t("viewer.info.modified")}>{fmt.date(d.modified)}</Row>
        {!!doc.created && <Row label={t("viewer.info.created")}>{fmt.date(doc.created)}</Row>}
        <PathRow path={doc.path} onReveal={onReveal} />
      </Group>
      {meta.length > 0 && (
        <Group icon={Tags} title={t("viewer.info.groupMeta")}>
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
  const { t } = useLocale();
  return (
    <Group icon={ShieldCheck} title={t("viewer.info.groupSecurity")}>
      <Row label={t("viewer.info.encryption")}>{encryptionText(d, t)}</Row>
      <Row label={t("viewer.info.openPassword")}>{d.locked ? t("viewer.info.passRequired") : d.encrypted ? t("viewer.info.passGiven") : t("viewer.info.passNotNeeded")}</Row>
      <Row label={t("viewer.info.permissions")}>{doc.readOnly ? t("viewer.info.restricted") : t("viewer.info.unrestricted")}</Row>
    </Group>
  );
}

function LotTab({ placement }: { placement: Placement | null | undefined }) {
  const { t } = useLocale();
  if (!placement)
    return (
      <Group icon={Layers} title={t("viewer.info.groupPlan")}>
        <p className="text-sm text-muted-foreground">{t("viewer.info.notInLot")}</p>
      </Group>
    );
  return (
    <Group icon={Layers} title={t("viewer.info.groupPlan")}>
      <Row label={t("viewer.info.lot")}>{t("viewer.info.lotName", { lot: placement.lot })}</Row>
      <Row label={t("viewer.info.orderInLot")}>{t("viewer.info.orderValue", { order: placement.order, total: placement.inLot })}</Row>
      <Row label={t("viewer.info.pagesInLot")}>{`${placement.startPage}–${placement.endPage}`}</Row>
      {(placement.opensLot || placement.closesLot) && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {placement.opensLot && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-[var(--brand-text)]">{t("viewer.info.opens", { lot: placement.lot })}</span>}
          {placement.closesLot && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-[var(--brand-text)]">{t("viewer.info.closes", { lot: placement.lot })}</span>}
        </div>
      )}
    </Group>
  );
}

/** Metadatos del documento (spec §5.15) en pestañas General · Seguridad · Lote, con esqueleto, error y reintento. */
export function DetailsPanel({ doc, password, placement, onReveal }: { doc: DocInfo; password?: string; placement?: Placement | null; onReveal: () => void }) {
  const { t } = useLocale();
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
    <section aria-label={t("viewer.info.section", { name: doc.name })} className="flex min-w-0 flex-col gap-3">
      {loaded.kind === "loading" && <DetailsSkeleton />}
      {loaded.kind === "error" && (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
          <p className="flex items-start gap-2">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t("viewer.info.loadError", { message: loaded.message })}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            <RotateCw aria-hidden />
            {t("viewer.info.retry")}
          </Button>
        </div>
      )}
      {loaded.kind === "ready" && (
        <>
          {loaded.details.problem && (
            <p role="status" className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              {loaded.details.problemMsg ? renderMsg(loaded.details.problemMsg) : loaded.details.problem}
            </p>
          )}
          {techDetail(loaded.details.problemMsg) && (
            <TechDetail raw={techDetail(loaded.details.problemMsg) ?? ""} />
          )}
          <Tabs defaultValue="general" className="min-w-0 gap-3">
            <TabsList className="w-full">
              <TabsTrigger value="general">{t("viewer.info.tabGeneral")}</TabsTrigger>
              <TabsTrigger value="seguridad">
                <KeyRound aria-hidden />
                {t("viewer.info.tabSecurity")}
              </TabsTrigger>
              <TabsTrigger value="lote">{t("viewer.info.tabLot")}</TabsTrigger>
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

/** Miles con punto (es) o coma (en), sin depender de la configuración regional (en «es» 1536 no se agrupa). */
const bytesText = (n: number, locale: string) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, locale === "es" ? "." : ",");
