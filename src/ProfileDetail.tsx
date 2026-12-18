import { Check, Copy, Pencil, RefreshCw, Trash2, Wand2, X } from "lucide-react";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useLocale } from "./i18n/useLocale";
import { summarizeRules } from "./profileSummary";
import { FACTORY_DESC_KEYS, factoryDefOf } from "./factoryProfiles";
import { DEFAULT_PROFILE_ID, isBuiltInId, sameRules, type Profile, type ProfileRules } from "./profiles";
import type { Profiles } from "./useProfiles";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";

interface Props {
  profile: Profile;
  profiles: Profiles;
  /** Reglas actuales del panel: para «Actualizar con las reglas actuales». */
  current: ProfileRules;
  running: boolean;
  onApply: (id: string) => void;
}

function RenameForm({ profile, rename, onDone }: { profile: Profile; rename: Profiles["rename"]; onDone: () => void }) {
  const { t } = useLocale();
  const [name, setName] = useState(profile.name);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    const err = rename(profile.id, name);
    if (err) setError(err);
    else onDone();
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label={t("profiles.renameLabel")} className="h-10 max-w-xs flex-1" value={name} aria-invalid={error !== null} autoFocus onChange={(e) => setName(e.target.value)} />
        <Button type="submit" size="lg">
          <Check aria-hidden />
          {t("profiles.saveName")}
        </Button>
        <Button type="button" variant="outline" size="lg" onClick={onDone}>
          <X aria-hidden />
          {t("common.cancel")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

function ConfirmDelete({ name, open, onOpenChange, onConfirm }: { name: string; open: boolean; onOpenChange: (o: boolean) => void; onConfirm: () => void }) {
  const { t } = useLocale();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("profiles.deleteTitle", { name })}</AlertDialogTitle>
          <AlertDialogDescription>{t("profiles.deleteDesc")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("profiles.keep")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {t("profiles.deleteConfirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RulesList({ rules }: { rules: ProfileRules }) {
  const { t } = useLocale();
  return (
    <ul aria-label={t("profiles.rulesList")} className="divide-y overflow-hidden rounded-xl border bg-card text-sm">
      {summarizeRules(rules).map((r) => (
        <li key={r.label} className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-2.5">
          <span className="text-muted-foreground">{r.label}</span>
          <span className="min-w-0 font-medium break-words tabular-nums">{r.value}</span>
        </li>
      ))}
    </ul>
  );
}

function Actions({ profile, profiles, current, running, onApply, onRename, onDelete }: Props & { onRename: () => void; onDelete: () => void }) {
  const { t } = useLocale();
  const readOnly = isBuiltInId(profile.id);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="lg" disabled={running} onClick={() => onApply(profile.id)}>
        <Wand2 aria-hidden />
        {t("profiles.apply")}
      </Button>
      <Button type="button" variant="outline" size="lg" onClick={() => profiles.duplicate(profile.id)}>
        <Copy aria-hidden />
        {t("profiles.duplicate")}
      </Button>
      {!readOnly && (
        <>
          <Button type="button" variant="outline" size="lg" onClick={onRename}>
            <Pencil aria-hidden />
            {t("profiles.rename")}
          </Button>
          <Button type="button" variant="outline" size="lg" disabled={sameRules(profile.rules, current)} onClick={() => profiles.updateRules(profile.id, current)}>
            <RefreshCw aria-hidden />
            {t("profiles.updateRules")}
          </Button>
          <Button type="button" variant="outline" size="lg" className="text-destructive" onClick={onDelete}>
            <Trash2 aria-hidden />
            {t("profiles.delete")}
          </Button>
        </>
      )}
    </div>
  );
}

/** Qué es el perfil: el de fábrica, uno de los incluidos (con su propia descripción) o uno guardado por la persona. */
function descriptionOf(id: string, t: TFunction): string {
  if (id === DEFAULT_PROFILE_ID) return t("profiles.defaultDesc");
  const factory = factoryDefOf(id);
  return factory ? t(FACTORY_DESC_KEYS[factory.key]) : t("profiles.userDesc");
}

/** Detalle de un perfil: sus reglas y las acciones sobre él. */
export function ProfileDetail(props: Props) {
  const { profile, profiles, running } = props;
  const { t } = useLocale();
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  return (
    <ScrollArea className="min-h-0">
      <div className="flex flex-col gap-5 p-6 max-[900px]:p-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold break-words">{profile.name}</h2>
          <p className="text-sm text-muted-foreground">
            {descriptionOf(profile.id, t)}
          </p>
        </div>
        {renaming ? (
          <RenameForm key={profile.id} profile={profile} rename={profiles.rename} onDone={() => setRenaming(false)} />
        ) : (
          <Actions {...props} onRename={() => setRenaming(true)} onDelete={() => setDeleting(true)} />
        )}
        {running && <p className="text-sm text-muted-foreground">{t("profiles.waitRun")}</p>}
        <RulesList rules={profile.rules} />
      </div>
      <ConfirmDelete
        name={profile.name}
        open={deleting}
        onOpenChange={setDeleting}
        onConfirm={() => {
          setDeleting(false);
          profiles.remove(profile.id);
        }}
      />
    </ScrollArea>
  );
}
