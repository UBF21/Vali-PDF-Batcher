import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TextTip } from "@/components/Hint";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PageThumb } from "./PageThumb";
import type { BlankKind, BlankPage, DocInfo } from "./types";

const THUMB = 120;
const ZOOM = 420;
const REASON = { blank: "blank.reason.blank", almostAnnots: "blank.reason.annots", almostInk: "blank.reason.ink" } as const satisfies Record<BlankKind, string>;

type Choices = Record<string, Set<number>>;

/** Lo que se marca de entrada: lo confirmado antes, o (la primera vez) solo las páginas «en blanco»; las «casi» se conservan. */
export function initialChoices(detected: Record<string, BlankPage[]>, confirmed: Record<string, number[]>): Choices {
  return Object.fromEntries(Object.entries(detected).map(([path, pages]) => [path, new Set(confirmed[path] ?? pages.filter((p) => p.kind === "blank").map((p) => p.page))]));
}

/** Las elecciones como listas ordenadas, solo de páginas que siguen detectadas. */
export function chosenPages(choices: Choices, detected: Record<string, BlankPage[]>): Record<string, number[]> {
  return Object.fromEntries(Object.entries(choices).map(([path, set]) => [path, [...set].filter((n) => detected[path]?.some((p) => p.page === n)).sort((a, b) => a - b)]));
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Documentos de la lista (nombre y datos de la miniatura). */
  docs: DocInfo[];
  detected: Record<string, BlankPage[]>;
  confirmed: Record<string, number[]>;
  passwordFor: (path: string) => string | undefined;
  /** Al cerrar la hoja: lo que quedó marcado por documento. */
  onApply: (choices: Record<string, number[]>) => void;
}

interface PageRowProps {
  doc: DocInfo;
  page: BlankPage;
  checked: boolean;
  zoomed: boolean;
  password: string | undefined;
  onToggle: () => void;
  onZoom: () => void;
}

function PageRow({ doc, page, checked, zoomed, password, onToggle, onZoom }: PageRowProps) {
  const { t } = useTranslation();
  return (
    <li data-blank-page={page.page} data-kind={page.kind} className="flex flex-wrap items-start gap-3 py-2">
      <PageThumb doc={doc} page={page.page} width={zoomed ? ZOOM : THUMB} password={password} alt={t("blank.pageAlt", { page: page.page, name: doc.name })} />
      <div className="grid min-w-0 flex-1 gap-1.5">
        <span className="text-sm font-medium">{t("blank.page", { page: page.page })}</span>
        <span className="text-xs text-muted-foreground">{t(REASON[page.kind])}</span>
        <div className="flex flex-wrap items-center gap-3">
          <Label className="min-h-10 text-sm leading-normal font-normal">
            <Checkbox aria-label={t("blank.omit", { page: page.page })} checked={checked} onCheckedChange={onToggle} />
            <span aria-hidden>{t("blank.omit", { page: page.page })}</span>
          </Label>
          <Button type="button" variant="outline" size="sm" className="hit-40 relative" aria-pressed={zoomed} onClick={onZoom}>
            {zoomed ? t("blank.viewClose") : t("blank.view")}
          </Button>
        </div>
      </div>
    </li>
  );
}

/** Elecciones de la hoja: parten de lo confirmado al abrir y no se pisan mientras está abierta. */
function useChoices(open: boolean, detected: Record<string, BlankPage[]>, confirmed: Record<string, number[]>) {
  const [choices, setChoices] = useState<Choices>(() => initialChoices(detected, confirmed));
  const latest = useRef({ detected, confirmed });
  latest.current = { detected, confirmed };
  useEffect(() => {
    if (open) setChoices(initialChoices(latest.current.detected, latest.current.confirmed));
  }, [open]);
  const toggle = (path: string, n: number) =>
    setChoices((c) => {
      const next = new Set(c[path] ?? []);
      if (!next.delete(n)) next.add(n);
      return { ...c, [path]: next };
    });
  const setAll = (safeOnly: boolean) =>
    setChoices(Object.fromEntries(Object.entries(detected).map(([path, pages]) => [path, new Set(safeOnly ? pages.filter((p) => p.kind === "blank").map((p) => p.page) : [])])));
  return { choices, toggle, setAll };
}

interface DocSectionProps {
  doc: DocInfo;
  pages: BlankPage[];
  chosen: Set<number> | undefined;
  zoomed: string | null;
  password: string | undefined;
  onToggle: (n: number) => void;
  onZoom: (key: string) => void;
}

const zoomKey = (path: string, n: number) => `${path}#${n}`;

function DocSection({ doc, pages, chosen, zoomed, password, onToggle, onZoom }: DocSectionProps) {
  const { t } = useTranslation();
  return (
    <section data-blank-doc={doc.name} aria-label={doc.name} className="border-b py-3 last:border-b-0">
      <TextTip as="h3" className="truncate text-sm font-semibold" tip={doc.path}>
        {doc.name}
      </TextTip>
      <p className="text-xs text-muted-foreground">
        {t("blank.docCount", { count: pages.length })}
        {pages.length >= (doc.pages ?? Infinity) && ` · ${t("blank.allBlank")}`}
      </p>
      <ul className="divide-y">
        {pages.map((p) => (
          <PageRow key={p.page} doc={doc} page={p} checked={chosen?.has(p.page) ?? false} zoomed={zoomed === zoomKey(doc.path, p.page)} password={password} onToggle={() => onToggle(p.page)} onZoom={() => onZoom(zoomKey(doc.path, p.page))} />
        ))}
      </ul>
    </section>
  );
}

/**
 * Hoja de revisión de páginas en blanco (spec C): por documento, cada página detectada con su miniatura, el motivo y una casilla
 * «Omitir» (marcada de entrada solo en las «en blanco»). Al cerrar la hoja se aplican las elecciones.
 */
export function BlankSheet({ open, onOpenChange, docs, detected, confirmed, passwordFor, onApply }: Props) {
  const { t } = useTranslation();
  const { choices, toggle, setAll } = useChoices(open, detected, confirmed);
  const [zoomed, setZoomed] = useState<string | null>(null);
  const shown = useMemo(() => [...new Map(docs.filter((d) => detected[d.path]?.length).map((d) => [d.path, d])).values()], [docs, detected]);
  const finish = () => {
    onApply(chosenPages(choices, detected));
    setZoomed(null);
    onOpenChange(false);
  };
  return (
    <Sheet open={open} onOpenChange={(o) => (o ? onOpenChange(true) : finish())}>
      <SheetContent side="right" data-testid="blank-sheet" className="w-[min(560px,100vw)] gap-0 p-0 sm:max-w-[560px]">
        <SheetHeader className="border-b">
          <SheetTitle>{t("blank.sheet.title")}</SheetTitle>
          <SheetDescription>{t("blank.sheet.desc")}</SheetDescription>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" className="hit-40 relative" onClick={() => setAll(true)}>
              {t("blank.omitSafe")}
            </Button>
            <Button type="button" variant="outline" size="sm" className="hit-40 relative" onClick={() => setAll(false)}>
              {t("blank.omitNone")}
            </Button>
          </div>
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="px-4 py-2">
            {shown.length === 0 && <p className="py-6 text-sm text-muted-foreground">{t("blank.emptySheet")}</p>}
            {shown.map((doc) => (
              <DocSection key={doc.path} doc={doc} pages={detected[doc.path]!} chosen={choices[doc.path]} zoomed={zoomed} password={passwordFor(doc.path)} onToggle={(n) => toggle(doc.path, n)} onZoom={(k) => setZoomed((z) => (z === k ? null : k))} />
            ))}
          </div>
        </ScrollArea>
        <SheetFooter className="border-t">
          <Button type="button" onClick={finish}>
            {t("blank.done")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
