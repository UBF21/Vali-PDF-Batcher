import { useEffect, useState, type KeyboardEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog } from "../ConfirmDialog";
import type { DocInfo } from "../types";
import { DuplicateGroupCard } from "./DuplicateGroupCard";
import { groupKey } from "./groups";
import { useDuplicateReview, type CriterionKind } from "./useDuplicateReview";

/** Con más grupos que esto el cuerpo se virtualiza (spec 4 §4.5). */
export const VIRTUALIZE_GROUPS_AFTER = 30;

const KINDS: CriterionKind[] = ["first", "oldest", "newest", "folder", "keepAll"];
const KIND_KEY = { first: "dupes.keepBy.first", oldest: "dupes.keepBy.oldest", newest: "dupes.keepBy.newest", folder: "dupes.keepBy.folder", keepAll: "dupes.keepBy.all" } as const;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Grupos vivos (rutas), cada uno en el orden de la lista. */
  groups: string[][];
  docs: DocInfo[];
  lotOf: (path: string) => number | null;
  passwordFor: (path: string) => string | undefined;
  /** Ruta del documento desde el que se abrió: su grupo se resalta y se desplaza a la vista. */
  target?: string | null;
  /** Quitar de la lista las rutas elegidas (con aviso y «Deshacer»). */
  onConfirm: (paths: string[]) => void;
}

type Review = ReturnType<typeof useDuplicateReview>;

function Controls({ review, onApplyAll }: { review: Review; onApplyAll: () => void }) {
  const { t } = useTranslation();
  const { summary } = review;
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor="dupe-criterion">{t("dupes.keepLabel")}</Label>
        <Select value={review.kind} onValueChange={(v) => review.chooseKind(v as CriterionKind)}>
          <SelectTrigger id="dupe-criterion" className="h-9 w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {t(KIND_KEY[k])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {review.kind === "folder" && (
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="dupe-folder">{t("dupes.folder")}</Label>
          <Select value={review.folder} onValueChange={review.setFolder}>
            <SelectTrigger id="dupe-folder" className="h-9 w-64 max-w-full" title={review.folder}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {summary.folders.map((f) => (
                <SelectItem key={f} value={f} title={f}>
                  {f}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <Button type="button" variant="outline" className="h-9" aria-keyshortcuts="Alt+A" onClick={onApplyAll}>
        {t("dupes.applyAll")}
      </Button>
      <p role="status" aria-live="polite" data-testid="dupes-summary" className="ml-auto text-sm text-muted-foreground tabular-nums">
        {[t("dupes.summaryGroups", { count: summary.groups }), t("dupes.summaryDocs", { count: summary.docs }), t("dupes.summaryRemove", { count: summary.remove })].join(" · ")}
      </p>
    </div>
  );
}

interface ListProps {
  review: Review;
  lotOf: Props["lotOf"];
  passwordFor: Props["passwordFor"];
  target: string | null;
}

function cardOf(review: Review, g: DocInfo[], i: number, p: ListProps, targetKey: string | null) {
  const key = groupKey(g);
  return (
    <DuplicateGroupCard
      key={key}
      index={i}
      group={g}
      keeper={review.keepers.get(key) ?? null}
      lotOf={p.lotOf}
      passwordFor={p.passwordFor}
      adjusted={review.overrides.has(key)}
      focused={key === targetKey}
      onKeep={review.keep}
      onReset={review.resetGroup}
    />
  );
}

/** Todas las tarjetas (hasta 30 grupos): DOM sencillo, mejor foco y lector de pantalla. */
function PlainList({ review, p, targetKey }: { review: Review; p: ListProps; targetKey: string | null }) {
  return <div className="grid gap-3">{review.docGroups.map((g, i) => cardOf(review, g, i, p, targetKey))}</div>;
}

/** Con muchos grupos solo se pintan los visibles dentro del cuerpo desplazable del panel. */
function VirtualList({ review, p, targetKey, scroller }: { review: Review; p: ListProps; targetKey: string | null; scroller: HTMLElement | null }) {
  const v = useVirtualizer({
    count: review.docGroups.length,
    getScrollElement: () => scroller,
    estimateSize: () => 172,
    overscan: 4,
    gap: 12,
    initialRect: { width: 900, height: 520 },
    getItemKey: (i) => groupKey(review.docGroups[i] as DocInfo[]),
  });
  return (
    <div data-virtual style={{ height: v.getTotalSize(), position: "relative" }}>
      {v.getVirtualItems().map((item) => (
        <div key={item.key} ref={v.measureElement} data-index={item.index} style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${item.start}px)` }}>
          {cardOf(review, review.docGroups[item.index] as DocInfo[], item.index, p, targetKey)}
        </div>
      ))}
    </div>
  );
}

/** Lleva al grupo del documento objetivo a la vista y le da el foco (su radio marcado), una vez al abrir. */
function useFocusTarget(open: boolean, targetKey: string | null, scroller: HTMLElement | null, docGroups: DocInfo[][]) {
  useEffect(() => {
    if (!open || !targetKey || !scroller) return;
    const at = docGroups.findIndex((g) => groupKey(g) === targetKey);
    let tries = 0;
    const timer = setInterval(() => {
      const card = scroller.querySelector<HTMLElement>(`[data-dupe-group="${CSS.escape(targetKey)}"]`);
      if (card) {
        card.scrollIntoView?.({ block: "center" });
        card.querySelector<HTMLElement>("[role=radio][aria-checked=true], [role=radio]")?.focus();
        return void clearInterval(timer);
      }
      if (++tries > 20 || at < 0) clearInterval(timer);
    }, 50);
    return () => clearInterval(timer);
    // Solo al abrir: los cambios posteriores de los grupos no deben mover el foco.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, targetKey, scroller]);
}

/**
 * Panel de revisión de duplicados (spec 4 §2.2): criterio de conservación, ajuste por grupo, resumen en vivo y ejecución en bloque.
 * «Quitar» es solo de la lista: los archivos no se borran.
 */
export function DuplicatesDialog({ open, onOpenChange, groups, docs, lotOf, passwordFor, target = null, onConfirm }: Props) {
  const { t } = useTranslation();
  const review = useDuplicateReview(groups, docs);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const targetGroup = target ? review.docGroups.find((g) => g.some((d) => d.path === target)) : undefined;
  const targetKey = targetGroup ? groupKey(targetGroup) : null;
  useFocusTarget(open, targetKey, scroller, review.docGroups);

  const n = review.paths.length;
  const applyAll = () => (review.adjusted ? setConfirmReset(true) : review.resetAll());
  const confirm = () => {
    if (n === 0) return;
    onOpenChange(false);
    onConfirm(review.paths);
  };
  // Al cerrar, el foco vuelve al botón «Revisar…» del aviso (si sigue ahí) aunque se abriera desde la marca de una fila o la paleta.
  const returnFocus = (e: Event) => {
    const btn = document.querySelector<HTMLElement>("[data-dupes-review]");
    if (!btn) return;
    e.preventDefault();
    btn.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      applyAll();
    } else if (e.ctrlKey && e.key === "Enter") {
      e.preventDefault();
      confirm();
    }
  };
  // Si ya no queda ningún grupo (p. ej. se quitaron desde fuera) no hay nada que revisar.
  useEffect(() => {
    if (open && review.docGroups.length === 0) onOpenChange(false);
  }, [open, review.docGroups.length, onOpenChange]);

  const list: ListProps = { review, lotOf, passwordFor, target };
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex max-h-[85vh] w-[min(960px,calc(100%-2rem))] max-w-none flex-col gap-4 sm:max-w-none" onKeyDown={onKeyDown} onCloseAutoFocus={returnFocus}>
          <DialogHeader>
            <DialogTitle>{t("dupes.title")}</DialogTitle>
            <DialogDescription>{t("dupes.desc")}</DialogDescription>
          </DialogHeader>
          <Controls review={review} onApplyAll={applyAll} />
          <div ref={setScroller} data-testid="dupes-body" role="group" aria-label={t("dupes.listLabel")} className="min-h-0 flex-1 overflow-y-auto pr-1">
            {review.docGroups.length > VIRTUALIZE_GROUPS_AFTER ? <VirtualList review={review} p={list} targetKey={targetKey} scroller={scroller} /> : <PlainList review={review} p={list} targetKey={targetKey} />}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("dupes.cancel")}
            </Button>
            <Button type="button" disabled={n === 0} aria-keyshortcuts="Control+Enter" onClick={confirm}>
              {t("dupes.confirm", { count: n })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={t("dupes.confirmResetTitle")}
        description={t("dupes.confirmReset")}
        keep={t("dupes.cancel")}
        confirm={t("dupes.applyAll")}
        destructive={false}
        onConfirm={review.resetAll}
      />
    </>
  );
}
