import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { FileDown, Info } from "lucide-react";
import type { ReactNode } from "react";
import { api, pickPdfs } from "./api";
import { describeError } from "./errors";
import { PageHeader } from "./PageHeader";
import { Steps } from "./Steps";
import { DropZone } from "./DropZone";
import { DestinationBar } from "./DestinationBar";
import { StatsStrip } from "./StatsStrip";
import { LotList } from "./LotList";
import { useLocale } from "./i18n/useLocale";
import type { TFunction } from "i18next";
import type { DupePanel } from "./duplicates/useDupePanel";
import { DuplicatesDialog } from "./duplicates/DuplicatesDialog";
import { RowContextMenu } from "./contextMenu/RowContextMenu";
import { useMenuPerform } from "./contextMenu/useMenuPerform";
import { LotGrid } from "./LotGrid";
import { DocPreview, type Placement, type PreviewTarget } from "./DocPreview";
import { ViewToggle } from "./ViewToggle";
import { CommonPassword } from "./PendingPasswords";
import { RulesPanel, type PanelProfiles } from "./RulesPanel";
import { RunPanel } from "./RunPanel";
import { BlankNotices } from "./BlankNotices";
import { BlankDetectedContext } from "./BlankBadge";
import { MergeLossNotice } from "./MergeLossBadges";
import { MergeTimeNotice } from "./MergeTimeNotice";
import { ResultBanner } from "./ResultBanner";
import { useRunClosing } from "./useRunClosing";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { TooltipProvider } from "@/components/ui/tooltip";
import { buildRows, canStart, effectivePages, unsplittableCount } from "./lots";
import { sanitizePanelSize } from "./settings";
import { lotsLabel, pendingLabel, selectedLabel, startLabel } from "./labels";
import { useTemplateCheck, type Batch } from "./hooks";
import { useUndoRemoval } from "./useUndoRemoval";
import { usePastedPaths } from "./paste";
import { firstVisiblePath, type Anchor } from "./anchor";
import { useLotFlash } from "./flash";
import { exportPlan } from "./planCsv";
import type { Settings } from "./types";

/** Archivos o carpetas soltados sobre la ventana (requiere ventana Tauri). */
function useDropTarget(onPaths: (p: string[]) => void) {
  const [over, setOver] = useState(false);
  const handler = useRef(onPaths);
  useEffect(() => {
    handler.current = onPaths;
  }, [onPaths]);
  useEffect(() => {
    let cancelled = false;
    let un: (() => void) | undefined;
    try {
      getCurrentWebview()
        .onDragDropEvent((e) => {
          const t = e.payload.type;
          if (t === "enter" || t === "over") setOver(true);
          else if (t === "leave") setOver(false);
          else if (t === "drop") {
            setOver(false);
            handler.current(e.payload.paths);
          }
        })
        .then((f) => (cancelled ? f() : (un = f)))
        .catch(() => undefined);
    } catch {
      // Fuera de una ventana Tauri (p. ej. pnpm dev en el navegador).
    }
    return () => {
      cancelled = true;
      un?.();
    };
  }, []);
  return over;
}

/** Ventana compacta (menos de 1024 px de ancho o 700 de alto): Reglas deja de ir acoplada y se abre como panel lateral (Sheet), así la lista gana todo el espacio. Sin matchMedia (pruebas), amplia. */
function useCompact(): boolean {
  const query = () => (typeof window === "undefined" || !window.matchMedia ? null : window.matchMedia("(max-width: 1023px), (max-height: 699px)"));
  const [compact, setCompact] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const mq = query();
    if (!mq) return;
    const on = () => setCompact(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return compact;
}

/** Motivo textual por el que Unir está desactivado, o null si puede iniciar. */
function blockedReason(batch: Batch, settings: Settings, templateError: string | null, t: TFunction): string | null {
  const lots = batch.plan?.lots.length ?? 0;
  if (batch.previewing) return t("batch.blocked.analyzing");
  if (batch.analysisFailed) return t("batch.blocked.failed");
  if (!batch.ready) return t("batch.blocked.calculating");
  if (lots === 0) return t("batch.blocked.none");
  if (!settings.destination) return t("batch.blocked.destination");
  if (templateError) return t("batch.blocked.template", { error: describeError(templateError) });
  return null;
}

interface BatchViewProps {
  batch: Batch;
  settings: Settings;
  onSettings: (s: Settings) => void;
  /** Botón del menú lateral para el encabezado (lo aporta App, que es quien tiene la barra). */
  menuButton?: ReactNode;
  /** Selector rápido de perfil del panel de reglas (spec §7.5). */
  profiles?: PanelProfiles;
  /** Panel de revisión de duplicados (su estado lo comparten la paleta y el atajo, que viven en App). */
  dupes?: DupePanel;
}

export function BatchView({ batch, settings, onSettings, menuButton, profiles, dupes }: BatchViewProps) {
  const { t, fmt } = useLocale();
  const { phase, plan, docs } = batch;
  const [runKey, setRunKey] = useState(0);
  // Tras una unión completa el panel sigue un momento con las verificaciones hechas y la celebración (§11.2 puntos 6 y 7).
  const closing = useRunClosing(phase, batch.finished, batch.leftOut.length);
  const over = useDropTarget(batch.addPaths);
  usePastedPaths(batch.addPaths);
  const lots = plan?.lots.length ?? 0;
  const templateError = useTemplateCheck(settings.template, settings.conflict === "overwrite");
  const can =
    canStart({ phase, previewing: batch.previewing, planPending: !batch.ready, lotsCount: lots }) &&
    !!settings.destination &&
    !templateError;
  const reason = blockedReason(batch, settings, templateError, t);
  const analyzing = phase === "idle" && docs.length === 0 && batch.paths.length > 0 && !batch.error;

  // Documentos que irán a algún lote y tienen restricciones de permisos.
  const readOnlyCount = plan ? plan.lots.reduce((n, l) => n + l.docs.filter((i) => docs[i]?.readOnly).length, 0) : 0;
  const undoable = useUndoRemoval(batch);
  const dupCount = batch.duplicates.size;
  // Archivos solo en la nube (OneDrive): no se leen ni se unen; se avisa antes de unir (spec §13).
  const cloudCount = docs.filter((d) => d.status === "cloudOnly").length;
  // Archivos que otro programa tenía abiertos tras varios reintentos: no se unen; cerrarlos y volver a leer los recupera.
  const inUseCount = docs.filter((d) => d.status === "inUse").length;
  const flash = useLotFlash(docs, plan);
  const [planNote, setPlanNote] = useState<string | null>(null);
  const savePlan = async () => {
    if (!plan) return;
    setListError(null);
    setPlanNote(null);
    try {
      const path = await exportPlan(docs, plan);
      if (path) setPlanNote(t("batch.planSaved", { path }));
    } catch (e) {
      setListError(t("batch.planFailed", { error: describeError(e) }));
    }
  };
  const hasLockedPending = docs.some((d) => d.status === "needsPassword" || d.status === "wrongPassword");

  // Selección de filas: solo cuentan las rutas que siguen en la lista.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [listError, setListError] = useState<string | null>(null);
  const selected = useMemo(() => new Set(docs.filter((d) => picked.has(d.path)).map((d) => d.path)), [docs, picked]);
  const toggle = (path: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (!n.delete(path)) n.add(path);
      return n;
    });
  // Con el modo dividir varias filas comparten la ruta del original: se cuentan los documentos, no las filas.
  const documentCount = useMemo(() => new Set(docs.map((d) => d.path)).size, [docs]);
  const allSelected = documentCount > 0 && selected.size === documentCount;
  const unsplittable = unsplittableCount(docs, plan, settings.splitOversized);
  // Miniatura ampliada y panel de detalle (spec §5.15): se recorren los documentos en el orden en que se ven.
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  // El visor recorre documentos (no piezas): una ruta aparece una sola vez.
  const previewDocs = useMemo(() => {
    const seen = new Set<string>();
    return plan ? buildRows(docs, plan).flatMap((r) => (r.kind !== "doc" && r.kind !== "pending") || seen.has(r.doc.path) ? [] : (seen.add(r.doc.path), [r.doc])) : [];
  }, [docs, plan]);
  const openPreview = useCallback((path: string, details: boolean) => setPreview({ path, details }), []);
  const passwordFor = useCallback((path: string) => batch.passwords[path], [batch.passwords]);
  // Dónde queda cada documento en el plan (pestaña «Lote» del visor): lote, orden y páginas que ocupa dentro de él.
  const placements = useMemo(() => {
    const m = new Map<string, Placement>();
    for (const lot of plan?.lots ?? []) {
      let page = 1;
      lot.docs.forEach((i, k) => {
        const d = docs[i];
        if (!d) return;
        const n = effectivePages(d);
        if (m.has(d.path)) return; // una pieza más de un documento ya ubicado: vale su primera aparición
        m.set(d.path, { lot: lot.n, order: k + 1, inLot: lot.docs.length, startPage: page, endPage: Math.max(page, page + n - 1), opensLot: k === 0, closesLot: k === lot.docs.length - 1 });
        page += n;
      });
    }
    return m;
  }, [docs, plan]);
  const placementFor = useCallback((path: string) => placements.get(path) ?? null, [placements]);
  const reveal = async (path: string) => {
    setListError(null);
    try {
      await api.revealPath(path);
    } catch (e) {
      setListError(t("batch.revealFailed", { error: describeError(e) }));
    }
  };

  // Al cambiar de vista se vuelve al documento que se estaba viendo (las alturas de lista y rejilla son distintas).
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  useEffect(() => {
    if (!anchor) return;
    const timer = setTimeout(() => setAnchor(null), 2000); // ya se aplicó: no volver a ella más tarde
    return () => clearTimeout(timer);
  }, [anchor]);
  const changeView = (view: Settings["view"]) => {
    const path = firstVisiblePath();
    setAnchor(path ? { path, token: Date.now() } : null);
    onSettings({ ...settings, view });
  };

  const inDuplicateGroup = useMemo(() => new Set(batch.duplicateGroups.flat()), [batch.duplicateGroups]);
  const menu = useMenuPerform({
    docs,
    plan,
    setPicked,
    openPreview,
    openDoc: api.openDocument,
    reveal,
    move: batch.movePath,
    moveToLot: batch.moveToLot,
    remove: (paths, name) => {
      undoable.remove(paths, name);
      setPicked((p) => new Set([...p].filter((x) => !paths.includes(x))));
    },
    showDuplicates: (path) => dupes?.show(path),
    onError: setListError,
  });

  const listProps = {
    docs,
    plan: plan!,
    maxPages: settings.maxPages,
    onRemove: batch.removePath,
    duplicates: batch.duplicates,
    onTryPassword: batch.tryPassword,
    selected,
    onToggle: toggle,
    onReveal: reveal,
    onPreview: openPreview,
    passwordFor,
    onMove: settings.order === "manual" ? batch.movePath : undefined,
    onMoveTo: settings.order === "manual" ? batch.moveTo : undefined,
    onShowDuplicates: dupes && settings.checkDuplicates ? dupes.show : undefined,
    flash,
    anchor,
  };

  const start = () => {
    if (!can) return;
    setRunKey((k) => k + 1);
    batch.start();
  };

  const compact = useCompact();
  // En ventana compacta Reglas es un panel lateral que arranca cerrado; en ancha va acoplada y se recuerda en los ajustes.
  const [sheetOpen, setSheetOpen] = useState(false);
  // Detectadas que no se omiten, por documento (la insignia «N en blanco»).
  const detectedCounts = useMemo(() => Object.fromEntries(Object.entries(batch.blank.marked).map(([p, n]) => [p, n.length])), [batch.blank.marked]);
  const rulesOpen = compact ? sheetOpen : settings.rulesPanelOpen;
  // El tamaño se recuerda al soltar el borde (con un pequeño retardo, para no escribir en disco mientras se arrastra).
  const latest = useRef({ settings, onSettings });
  useEffect(() => {
    latest.current = { settings, onSettings };
  });
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(saveTimer.current), []);
  const rememberSize = (pct: number) => {
    if (compact) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      const { settings: cur, onSettings: save } = latest.current;
      const size = sanitizePanelSize(pct);
      if (size !== cur.rulesPanelSize) save({ ...cur, rulesPanelSize: size });
    }, 400);
  };
  const docked = rulesOpen && !compact;
  const toggleRules = () => (compact ? setSheetOpen((o) => !o) : onSettings({ ...settings, rulesPanelOpen: !rulesOpen }));

  // Con un lote en marcha o terminado el área principal es SOLO el resultado (o el progreso), a todo el alto y con su
  // propio scroll: la barra de destino y el panel de reglas no se muestran (nunca cortados ni empujados fuera de vista)
  // y vuelven con «Nuevo lote». El contenedor `batch-layout` es el mismo en todas las fases: el ancho no salta.
  const busy = phase !== "idle";
  const showBanners = !!batch.error || phase === "running" || (phase === "finished" && !!batch.finished);

  // Solo el aviso de error es región viva: el panel de la unión anuncia su estado por su propia línea (una vez por fase) y el
  // resultado es `role=status`; envolverlos en otra región viva haría leer cada contador y cada segundo del reloj.
  const bannerNode = showBanners ? (
    <div className={cn("flex flex-col gap-3", (phase === "running" || phase === "finished") && "min-h-0 flex-1")}>
      {batch.error && !(phase === "finished" && batch.finished?.error === batch.error) && (
        <div aria-live="polite" className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted px-4 py-2 text-sm">
          <p className="flex min-w-0 flex-1 items-start gap-2">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="break-words">{batch.error}</span>
          </p>
          {batch.analysisFailed && (
            <>
              <Button type="button" variant="outline" onClick={batch.retry}>
                {t("batch.retry")}
              </Button>
              <Button type="button" variant="outline" onClick={batch.clear}>
                {t("batch.clearAll")}
              </Button>
            </>
          )}
        </div>
      )}
      {(phase === "running" || closing) && (
        <RunPanel
          key={runKey}
          progress={batch.progress}
          plan={batch.runPlan}
          docs={docs}
          onCancel={batch.cancel}
          onPause={batch.pause}
          originalsMode={settings.originals}
          control={batch.runControl}
          outputs={{ bookmarks: settings.bookmarks, indexSheet: settings.indexSheet }}
          closing={closing}
        />
      )}
      {phase === "finished" && !closing && batch.finished && (
        <ResultBanner
          finished={batch.finished}
          dest={settings.destination}
          onNew={batch.reset}
          leftOut={batch.leftOut}
          onRetryPending={batch.retryPending}
          onRetryFailed={batch.canRetryFailed ? () => void batch.retryFailed() : undefined}
          retryAttempts={batch.retryAttempts}
          retryError={batch.retryError}
          originalsMode={settings.originals}
        />
      )}
    </div>
  ) : null;

  return (
    <TooltipProvider delayDuration={300}>
      <BlankDetectedContext.Provider value={detectedCounts}>
      {/* Con ventana muy baja (zoom alto) la cabecera, el destino y el pie ya llenan el alto: la vista entera desplaza en vez de recortar la franja. */}
      <div data-testid="batch-root" className="flex min-h-0 w-full flex-1 flex-col overflow-x-hidden overflow-y-auto">
        <div className="px-6 pt-6 pb-4 max-[900px]:px-4 max-[900px]:pt-4 short:pt-3 short:pb-2">
          <PageHeader title={t("batch.title")} subtitle={t("batch.subtitle")} leading={menuButton}>
            <Steps phase={phase} hasRows={docs.length > 0} />
          </PageHeader>
        </div>
        {!busy && bannerNode && <div className="px-6 pb-4 max-[900px]:px-4">{bannerNode}</div>}
        {!busy && (
          <DestinationBar settings={settings} onSettings={onSettings} disabled={false} rulesOpen={rulesOpen} onToggleRules={toggleRules} onEditName={() => setSheetOpen(true)} onError={setListError} />
        )}
        <div data-testid="batch-layout" className="flex min-h-56 flex-1 shrink-0 border-t">
        {busy ? (
          // La unión en curso y su resultado ocupan todo el alto disponible: solo su cuerpo desplaza si la ventana es muy baja
          // y las acciones (Nuevo lote, Reporte…) quedan siempre a la vista.
          <div className="flex min-h-0 min-w-0 flex-1 flex-col px-6 py-4 max-[900px]:px-4">{bannerNode}</div>
        ) : (
        <ResizablePanelGroup key={`${docked}`} orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel defaultSize={docked ? `${100 - settings.rulesPanelSize}%` : "100%"} minSize="40%" className="flex min-h-0 flex-col">
            <ScrollArea className="min-h-0 flex-1">
              <div className="flex min-w-0 flex-col gap-4 p-6 max-[900px]:p-4 short:gap-2 short:p-3">
                {phase === "idle" && docs.length === 0 && <DropZone over={over} onAdd={batch.addPaths} />}
                {phase === "idle" && batch.analyzeProgress && batch.analyzeProgress.total > 0 ? (
                  <div className="flex flex-col gap-2">
                    <p id="analyze-line" role="status" className="text-sm text-muted-foreground tabular-nums">
                      {t("batch.analyzingOf", { done: batch.analyzeProgress.done, total: batch.analyzeProgress.total })}
                    </p>
                    <Progress
                      className="h-2"
                      aria-labelledby="analyze-line"
                      value={Math.min(100, Math.round((batch.analyzeProgress.done / batch.analyzeProgress.total) * 100))}
                    />
                  </div>
                ) : (
                  analyzing && (
                    <p role="status" className="text-sm text-muted-foreground">
                      {t("batch.blocked.analyzing")}
                    </p>
                  )
                )}
                {phase === "idle" && plan && (
                  <>
                    <div data-testid="plan-notes" className="flex flex-col gap-4 empty:hidden short:flex-row short:flex-wrap short:items-center short:gap-x-4 short:gap-y-1 short:[&_p]:text-xs">
                      {readOnlyCount > 0 && (
                        <p role="status" className="flex items-start gap-2 text-sm text-muted-foreground">
                          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                          {t("batch.readOnly", { count: readOnlyCount })}
                        </p>
                      )}
                      <MergeLossNotice docs={plan.lots.flatMap((l) => l.docs.map((i) => docs[i]))} />
                      <MergeTimeNotice plan={plan} docs={docs} />
                      {unsplittable > 0 && (
                        <p role="status" data-testid="split-notice" className="flex items-start gap-2 text-sm text-muted-foreground">
                          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                          {t("row.cannotSplit")}
                        </p>
                      )}
                      {cloudCount > 0 && (
                        <p role="status" data-testid="cloud-notice" className="flex items-start gap-2 text-sm text-muted-foreground">
                          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                          {t("batch.cloud", { count: cloudCount })}
                        </p>
                      )}
                      {inUseCount > 0 && (
                        <div data-testid="inuse-notice" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                          <p role="status" className="flex min-w-0 flex-1 items-start gap-2">
                            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                            {t("batch.inUse", { count: inUseCount })}
                          </p>
                          <Button type="button" variant="outline" size="sm" onClick={() => void batch.retryInUse()}>
                            {t("row.retryInUse")}
                          </Button>
                        </div>
                      )}
                      {(batch.hasEncryptedSource || settings.encryptOutput) && (
                        <p role="status" data-testid={settings.encryptOutput ? "encrypt-note" : undefined} className="flex items-start gap-2 text-sm text-muted-foreground">
                          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                          {settings.encryptOutput ? t("batch.encryptNote") : t("batch.noPassword")}
                        </p>
                      )}
                      {dupCount > 0 && (
                        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                          <p role="status" className="flex min-w-0 flex-1 items-start gap-2">
                            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                            {t("dupes.notice", { count: dupCount })}
                          </p>
                          {dupes && (
                            <Button type="button" variant="outline" data-dupes-review onClick={() => dupes.show()}>
                              {t("dupes.review")}
                            </Button>
                          )}
                          <Button type="button" variant="outline" onClick={undoable.removeDuplicates}>
                            {t("dupes.quickRemove")}
                          </Button>
                        </div>
                      )}
                      <BlankNotices blank={batch.blank} action={settings.blankAction} noReview={settings.blankAutoOmit} docs={docs} passwordFor={passwordFor} />
                      {hasLockedPending && <CommonPassword onApply={batch.applyPasswordToAll} />}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                      <Label className="gap-2 text-sm leading-normal font-normal">
                        <Checkbox
                          aria-label={t("batch.selectAll")}
                          checked={allSelected}
                          onCheckedChange={() => setPicked(allSelected ? new Set() : new Set(docs.map((d) => d.path)))}
                        />
                        <span className="text-muted-foreground tabular-nums" aria-live="polite">
                          {selected.size > 0 ? selectedLabel(selected.size) : t("batch.selectAll")}
                        </span>
                      </Label>
                      <div className="ml-auto flex flex-wrap items-center gap-2">
                        <ViewToggle value={settings.view} onChange={changeView} />
                        {selected.size > 0 && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              undoable.remove([...selected]);
                              setPicked(new Set());
                            }}
                          >
                            {t("batch.removeSelected")}
                          </Button>
                        )}
                        <Button type="button" variant="outline" onClick={() => void savePlan()}>
                          <FileDown aria-hidden />
                          {t("batch.exportPlan")}
                        </Button>
                        {!batch.analysisFailed && (
                          <Button type="button" variant="outline" onClick={batch.clear}>
                            {t("batch.clearAll")}
                          </Button>
                        )}
                      </div>
                    </div>
                    {planNote && (
                      <p role="status" data-testid="plan-note" className="flex items-start gap-2 text-sm text-muted-foreground">
                        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                        <span className="break-all">{planNote}</span>
                      </p>
                    )}
                    {listError && (
                      <p role="alert" className="flex items-start gap-2 text-sm text-muted-foreground">
                        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                        {listError}
                      </p>
                    )}
                    <RowContextMenu
                      docs={docs}
                      plan={plan}
                      selected={selected}
                      manualOrder={settings.order === "manual"}
                      inDuplicateGroup={inDuplicateGroup}
                      canPreview
                      perform={menu.perform}
                    >
                      {settings.view === "thumbs" ? <LotGrid {...listProps} /> : <LotList {...listProps} />}
                    </RowContextMenu>
                    {menu.dialogs}
                    {dupes && (
                      <DuplicatesDialog
                        open={dupes.open && phase === "idle"}
                        onOpenChange={dupes.setOpen}
                        groups={batch.duplicateGroups}
                        docs={docs}
                        lotOf={(path) => placements.get(path)?.lot ?? null}
                        passwordFor={passwordFor}
                        target={dupes.target}
                        onConfirm={(paths) => {
                          undoable.remove(paths, undefined, t("dupes.toast", { count: paths.length }));
                          setPicked((p) => new Set([...p].filter((x) => !paths.includes(x))));
                        }}
                      />
                    )}
                    <DocPreview
                      docs={previewDocs}
                      target={preview}
                      onTarget={setPreview}
                      onClose={() => setPreview(null)}
                      passwordFor={passwordFor}
                      onUnlock={(path, password) => void batch.tryPassword(path, password)}
                      onRemove={batch.removePath}
                      placementFor={placementFor}
                      isDuplicate={(path) => batch.duplicates.has(path)}
                    />
                  </>
                )}
              </div>
            </ScrollArea>
            {phase === "idle" && plan && plan.lots.length > 0 && <StatsStrip plan={plan} maxPages={settings.maxPages} />}
          </ResizablePanel>
          {docked && (
            <>
              <ResizableHandle withHandle />
              <ResizablePanel
                defaultSize={`${settings.rulesPanelSize}%`}
                minSize="260px"
                maxSize="420px"
                onResize={(size) => rememberSize(size.asPercentage)}
                className="min-h-0"
              >
                {/* El panel redimensionable fija overflow:auto en línea; el recorte va en este contenedor. */}
                <div className="h-full min-w-0 overflow-clip">
                  <RulesPanel s={settings} onChange={onSettings} disabled={false} profiles={profiles} stats={plan?.stats ?? null} docs={docs} passwords={batch.passwords} />
                </div>
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>
        )}
        </div>
        <Sheet open={compact && sheetOpen && !busy} onOpenChange={setSheetOpen}>
          <SheetContent side="right" className="w-[min(400px,100vw)] gap-0 p-0 sm:max-w-[400px]">
            <SheetHeader className="sr-only">
              <SheetTitle>{t("batch.rulesTitle")}</SheetTitle>
              <SheetDescription>{t("batch.rulesDesc")}</SheetDescription>
            </SheetHeader>
            <RulesPanel s={settings} onChange={onSettings} disabled={false} profiles={profiles} stats={plan?.stats ?? null} docs={docs} passwords={batch.passwords} />
          </SheetContent>
        </Sheet>
        {phase === "idle" && plan && (
          <footer className="sticky bottom-0 z-10 flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t bg-card px-6 py-3 max-[900px]:px-4 short:py-2">
            <span className="text-sm text-muted-foreground tabular-nums">
              {lotsLabel(plan.stats.lots)} · {t("units.pages", { count: plan.stats.pages, num: fmt.int(plan.stats.pages) })}
              {plan.pending.length > 0 && ` · ${pendingLabel(plan.pending.length)}`}
            </span>
            <div className="flex items-center gap-3">
              {reason && (
                <span role="status" className="text-sm text-muted-foreground">
                  {reason}
                </span>
              )}
              <Button type="button" variant="outline" size="lg" onClick={async () => {
                const f = await pickPdfs();
                if (f.length > 0) batch.addPaths(f);
              }}>
                {t("batch.addPdfs")}
              </Button>
              <Button type="button" size="lg" disabled={!can} onClick={start}>
                {startLabel(plan.stats.lots)}
              </Button>
            </div>
          </footer>
        )}
      </div>
      </BlankDetectedContext.Provider>
    </TooltipProvider>
  );
}
