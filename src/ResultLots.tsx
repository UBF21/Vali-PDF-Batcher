import type { ReactNode } from "react";
import { FileText, FolderSearch, Lock, RefreshCcw, Scissors, ShieldCheck } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { errorReason, fileLabel, lotLabel, partsList, recutGroups, techDetail, verifiedKey, warningText, type RecutGroup } from "./recut";
import { TechDetail } from "./TechDetail";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Hint, TextTip } from "@/components/Hint";
import { formatBytes, formatPages } from "./format";
import { IconAction } from "./ResultPaths";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { MenuEntries } from "./contextMenu/RowContextMenu";
import { copyText } from "./contextMenu/copy";
import { buildMenu, type MenuAction } from "./contextMenu/menuModel";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import type { LotResult } from "./types";

interface Props {
  results: LotResult[];
  onReveal: (path: string) => void;
  /** Abre el PDF generado con la aplicación predeterminada (menú contextual). */
  onOpen?: (path: string) => void;
}

/** Menú contextual de un archivo generado: abrirlo, mostrarlo y copiar su ruta o nombre (spec 2 §2.6). */
function OutputMenu({ path, onReveal, onOpen, children }: { path: string; onReveal: (p: string) => void; onOpen?: (p: string) => void; children: ReactNode }) {
  const { t } = useTranslation();
  const name = path.split(/[\\/]/).pop() ?? path;
  const items = buildMenu({ kind: "output", doc: { path, name, status: "ok", lot: null } }, { manualOrder: false, selected: new Set(), inDuplicateGroup: new Set(), lots: 0, canPreview: false }).filter((i) => onOpen || i.id !== "open");
  const perform = (a: MenuAction) => {
    if (a.type === "open") onOpen?.(a.path);
    else if (a.type === "reveal") onReveal(a.path);
    else if (a.type === "copy") void copyText(a.text).then((ok) => (ok ? toast.success(t(a.what === "name" ? "ctx.toast.nameCopied" : "ctx.toast.pathCopied")) : toast.error(t("ctx.err.copy"))));
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-56">
        <MenuEntries items={items} perform={perform} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** Bloque de un lote re-cortado por peso: la división, lo que pesó cada parte frente al límite y por qué se hizo. */
function RecutNote({ r, group }: { r: LotResult; group: RecutGroup }) {
  const { t, fmt } = useLocale();
  const info = r.recut;
  if (!info) return null;
  const overLimit = r.bytes > info.limitBytes;
  return (
    <div data-testid="recut-note" className="mt-1.5 flex min-w-0 flex-col gap-1 rounded-md border border-primary/25 bg-primary/5 px-2.5 py-1.5 text-xs">
      <p className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
        <Scissors className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{t("result.recut.division", { from: r.n, parts: partsList(group) })}</span>
      </p>
      <p className={overLimit ? "text-warning tabular-nums" : "text-muted-foreground tabular-nums"}>
        {t("result.recut.partWeight", { weight: fmt.bytes(r.bytes), limit: fmt.bytes(info.limitBytes) })}
      </p>
      {info.head && <p className="text-muted-foreground">{t("result.recut.explain", { real: fmt.bytes(info.firstBytes), max: fmt.bytes(info.limitBytes) })}</p>}
    </div>
  );
}

/** Lotes generados: tarjeta compacta por lote con nombre, páginas, peso, estado y «abrir ubicación». Scroll interno si son muchos. */
export function ResultLots({ results, onReveal, onOpen }: Props) {
  const { t, fmt } = useLocale();
  if (results.length === 0) return null;
  const groups = recutGroups(results);
  return (
    <ScrollArea className="min-h-0 *:data-[slot=scroll-area-viewport]:max-h-72 max-[900px]:*:data-[slot=scroll-area-viewport]:max-h-64">
    <ul aria-label={t("result.generated")} className="flex flex-col gap-2 pr-3">
      {results.map((r) => {
        const sealed = r.status === "sealed";
        const name = r.file ?? t("result.lotName", { label: lotLabel(r.n, r.part) });
        const group = groups.find((g) => g.n === r.n);
        const warning = warningText(r);
        const item = (
          <li key={`${r.n}-${r.part ?? 1}`} data-output-path={r.output ?? undefined} className="flex min-w-0 items-center gap-3 rounded-lg border bg-background/60 px-3 py-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
              <FileText className="size-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <TextTip as="p" className="truncate text-sm font-medium">
                {name}
              </TextTip>
              <p className="truncate text-xs text-muted-foreground tabular-nums">
                {sealed ? `${formatPages(r.pages)} · ${formatBytes(r.bytes)}` : (errorReason(r) ?? t("result.noSeal"))}
              </p>
              {!sealed && fileLabel(r.errorMsg) && (
                <TextTip as="p" data-testid="lot-error-file" className="truncate text-xs font-medium text-destructive">
                  {fileLabel(r.errorMsg)}
                </TextTip>
              )}
              {!sealed && techDetail(r.errorMsg) && <TechDetail raw={techDetail(r.errorMsg) ?? ""} className="mt-0.5" />}
              {group && r.recut && <RecutNote r={r} group={group} />}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <Badge variant={sealed ? (warning ? "outline" : "secondary") : "destructive"}>
                {sealed ? (warning ? t("result.badge.warn") : t("result.badge.sealed")) : t("result.badge.failed")}
              </Badge>
              {r.retried && (
                <Badge variant="outline" data-testid="retried-badge" className="gap-1">
                  <RefreshCcw className="size-3" aria-hidden />
                  {t("result.retried")}
                </Badge>
              )}
              {sealed && r.encrypted && (
                <Hint label={t("result.encrypted")}>
                  <Badge variant="outline" data-testid="encrypted-badge" className="gap-1">
                    <Lock className="size-3" aria-hidden />
                    {t("result.encrypted")}
                  </Badge>
                </Hint>
              )}
              {verifiedKey(r.verified) && (
                <Hint label={r.verified === "failed" ? t("result.verified.failed") : t(`result.verifiedTip.${r.verified === "full" ? "full" : r.verified === "partial" ? "partial" : "standard"}`)}>
                  <Badge variant="outline" data-testid="verified-badge" data-verified={r.verified} className="gap-1">
                    <ShieldCheck className="size-3" aria-hidden />
                    {t(`result.verified.${verifiedKey(r.verified) ?? "standard"}`)}
                  </Badge>
                </Hint>
              )}
              {r.recut && (
                <Hint label={t("result.recut.title", { real: fmt.bytes(r.recut.firstBytes), max: fmt.bytes(r.recut.limitBytes) })}>
                  <Badge variant="outline" className="gap-1 border-primary/40 text-primary">
                    <Scissors className="size-3" aria-hidden />
                    {t("result.recut.badge")}
                  </Badge>
                </Hint>
              )}
            </div>
            {sealed && r.output && (
              <IconAction label={t("result.openLocation")} onClick={() => onReveal(r.output as string)}>
                <FolderSearch aria-hidden />
              </IconAction>
            )}
          </li>
        );
        return sealed && r.output ? (
          <OutputMenu key={`${r.n}-${r.part ?? 1}`} path={r.output} onReveal={onReveal} onOpen={onOpen}>
            {item}
          </OutputMenu>
        ) : (
          item
        );
      })}
    </ul>
    </ScrollArea>
  );
}
