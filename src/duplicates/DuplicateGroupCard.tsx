import { Check, X } from "lucide-react";
import { memo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { TextTip } from "@/components/Hint";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { DocThumb } from "../DocThumb";
import { formatBytes, formatDate } from "../format";
import type { DocInfo } from "../types";
import { extremes, folderOf, groupKey } from "./groups";

/** Miembros que se pintan antes de «Mostrar las N restantes». */
export const MEMBERS_SHOWN = 6;

/** Carpeta abreviada con «…» en medio cuando es muy larga; la ruta completa va en `title`. */
export function shortFolder(folder: string, max = 52): string {
  if (folder.length <= max) return folder;
  const head = Math.ceil((max - 1) * 0.4);
  return `${folder.slice(0, head)}…${folder.slice(folder.length - (max - 1 - head))}`;
}

interface Props {
  index: number;
  group: DocInfo[];
  keeper: string | null;
  /** Lote en el que está cada miembro (null si no va en ninguno). */
  lotOf: (path: string) => number | null;
  passwordFor: (path: string) => string | undefined;
  /** El grupo tiene un ajuste manual (se ofrece volver al criterio). */
  adjusted: boolean;
  /** Grupo del documento desde el que se abrió el panel. */
  focused: boolean;
  onKeep: (key: string, path: string) => void;
  onReset: (key: string) => void;
}

function MemberStatus({ keeps }: { keeps: boolean }) {
  const { t } = useTranslation();
  const Icon = keeps ? Check : X;
  return (
    <span className={`flex shrink-0 items-center gap-1 text-xs font-medium ${keeps ? "text-success" : "text-muted-foreground"}`}>
      <Icon className="size-3.5" aria-hidden />
      {keeps ? t("dupes.member.keep") : t("dupes.member.remove")}
    </span>
  );
}

function Member({ doc, keeps, lot, password, tag }: { doc: DocInfo; keeps: boolean; lot: number | null; password?: string; tag: "oldest" | "newest" | null }) {
  const { t } = useTranslation();
  const folder = folderOf(doc.path);
  return (
    <Label htmlFor={`dupe-${doc.path}`} className={`flex w-full min-w-0 cursor-pointer flex-wrap items-center gap-3 rounded-lg border px-3 py-2 font-normal ${keeps ? "border-primary/50 bg-primary/5" : "bg-card"}`}>
      <RadioGroupItem id={`dupe-${doc.path}`} value={doc.path} aria-label={`${doc.name} (${folder})`} />
      <DocThumb doc={doc} variant="row" password={password} />
      <span className="min-w-0 flex-1">
        <TextTip className="block truncate text-sm font-medium" tip={doc.path}>
          {doc.name}
        </TextTip>
        <TextTip className="block truncate text-xs text-muted-foreground" tip={t("dupes.folderTitle", { path: folder })}>
          {lot !== null && `${t("dupes.member.lot", { n: lot })} · `}
          {shortFolder(folder)}
        </TextTip>
      </span>
      <TextTip className="flex shrink-0 flex-col items-end text-xs text-muted-foreground tabular-nums" tip={doc.created ? t("dupes.member.created", { date: formatDate(doc.created) }) : undefined}>
        {formatDate(doc.modified)}
        {tag && <span className="font-medium text-foreground">{t(tag === "oldest" ? "dupes.member.oldest" : "dupes.member.newest")}</span>}
      </TextTip>
      <MemberStatus keeps={keeps} />
    </Label>
  );
}

/**
 * Un grupo de copias: un `fieldset` con un `RadioGroup` (el marcado es el que se conserva). Es `memo`: cambiar el criterio solo
 * repinta los grupos cuya elección cambió.
 */
export const DuplicateGroupCard = memo(function DuplicateGroupCard({ index, group, keeper, lotOf, passwordFor, adjusted, focused, onKeep, onReset }: Props) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const key = groupKey(group);
  const { oldest, newest } = extremes(group);
  const shown = all ? group : group.slice(0, MEMBERS_SHOWN);
  const size = group.reduce((n, d) => Math.max(n, d.size), 0);
  return (
    <fieldset data-dupe-group={key} data-focused={focused ? "" : undefined} className="m-0 grid min-w-0 gap-2 rounded-xl border bg-background/60 p-3 data-focused:ring-2 data-focused:ring-ring/50">
      <legend className="sr-only">{t("dupes.group", { n: index + 1, count: group.length, size: formatBytes(size) })}</legend>
      <div className="flex flex-wrap items-center gap-2" aria-hidden>
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{t("dupes.group", { n: index + 1, count: group.length, size: formatBytes(size) })}</h3>
      </div>
      <RadioGroup value={keeper ?? ""} onValueChange={(p) => onKeep(key, p)} aria-label={t("dupes.group", { n: index + 1, count: group.length, size: formatBytes(size) })} className="gap-2">
        {shown.map((d) => (
          <Member key={d.path} doc={d} keeps={d.path === keeper} lot={lotOf(d.path)} password={passwordFor(d.path)} tag={d.path === oldest ? "oldest" : d.path === newest ? "newest" : null} />
        ))}
      </RadioGroup>
      {!all && group.length > MEMBERS_SHOWN && (
        <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setAll(true)}>
          {t("dupes.showMore", { count: group.length - MEMBERS_SHOWN })}
        </Button>
      )}
      {adjusted && (
        <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => onReset(key)}>
          {t("dupes.applyGroup")}
        </Button>
      )}
    </fieldset>
  );
});
