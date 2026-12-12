import { Plus, Tags } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useLocale } from "./i18n/useLocale";
import { PageHeader } from "./PageHeader";
import { ProfileDetail } from "./ProfileDetail";
import { sameRules, type Profile, type ProfileRules } from "./profiles";
import { StoreNotice } from "./StoreNotice";
import type { Profiles } from "./useProfiles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

interface Props {
  profiles: Profiles;
  /** Reglas actuales del panel: de ahí se crea un perfil nuevo y se detecta si el activo está «modificado». */
  current: ProfileRules;
  /** Hay una unión en curso: no se pueden cambiar las reglas. */
  running: boolean;
  /** Pide aplicar un perfil al lote (App confirma si hace falta). */
  onApply: (id: string) => void;
  leading?: ReactNode;
}

function CreateForm({ profiles, current }: { profiles: Profiles; current: ProfileRules }) {
  const { t } = useLocale();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const err = profiles.create(name, current);
    setError(err);
    if (!err) setName("");
  };
  return (
    <form
      className="flex flex-col gap-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Input
        aria-label={t("profiles.newName")}
        placeholder={t("profiles.newName")}
        value={name}
        aria-invalid={error !== null}
        aria-describedby={error ? "perfil-error" : undefined}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
      />
      <Button type="submit" size="lg" variant="outline">
        <Plus aria-hidden />
        {t("profiles.createFromCurrent")}
      </Button>
      {error && (
        <p id="perfil-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

function ProfileItem({ profile, selected, active, modified, onSelect }: { profile: Profile; selected: boolean; active: boolean; modified: boolean; onSelect: () => void }) {
  const { t } = useLocale();
  return (
    <li>
      <Button variant="ghost"
        type="button"
        aria-current={selected}
        onClick={onSelect}
        className={cn(
          "h-auto justify-start whitespace-normal flex min-h-12 w-full items-center gap-3 rounded-xl border border-transparent px-3 py-2 text-left text-sm transition-all hover:bg-card hover:shadow-xs focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
          selected && "border-border bg-card font-medium shadow-xs",
        )}
      >
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground", selected && "bg-primary/10 text-primary")}>
          <Tags className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 truncate">{profile.name}</span>
        {active && (
          <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-[var(--brand-text)]">
            {t(modified ? "profiles.activeModified" : "profiles.active")}
          </span>
        )}
      </Button>
    </li>
  );
}

function ProfileList({ profiles, current, selectedId, onSelect }: { profiles: Profiles; current: ProfileRules; selectedId: string; onSelect: (id: string) => void }) {
  const { t } = useLocale();
  return (
    <>
      <ul aria-label={t("profiles.list")} className="flex flex-col gap-1 px-3 pb-3">
        {profiles.all.map((p) => (
          <ProfileItem
            key={p.id}
            profile={p}
            selected={p.id === selectedId}
            active={p.id === profiles.active.id}
            modified={p.id === profiles.active.id && !sameRules(p.rules, current)}
            onSelect={() => onSelect(p.id)}
          />
        ))}
      </ul>
      {profiles.user.length === 0 && (
        <p className="px-4 pb-4 text-sm text-muted-foreground">{t("profiles.noOwn")}</p>
      )}
    </>
  );
}

/** Perfiles de reglas (spec §5.16): crear desde las reglas actuales, aplicar, renombrar, duplicar y borrar. */
export function ProfilesView({ profiles, current, running, onApply, leading }: Props) {
  const { t } = useLocale();
  const [picked, setPicked] = useState<string | null>(null);
  const selected = profiles.all.find((p) => p.id === picked) ?? profiles.active;
  return (
    <>
      <div className="px-8 pt-6 pb-5 max-[900px]:px-5 max-[700px]:pt-4 max-[700px]:pb-3">
        <PageHeader title={t("profiles.title")} subtitle={t("profiles.subtitle")} leading={leading} />
      </div>
      <StoreNotice what="profiles" issue={profiles.issue} />
      <div className="grid min-h-0 flex-1 grid-cols-[320px_minmax(0,1fr)] border-t max-[900px]:grid-cols-1 max-[900px]:grid-rows-[auto_1fr]">
        <div className="flex min-h-0 flex-col border-r bg-surface-2 max-[900px]:max-h-72 max-[900px]:border-r-0 max-[900px]:border-b">
          <CreateForm profiles={profiles} current={current} />
          <ScrollArea className="min-h-0 flex-1">
            <ProfileList profiles={profiles} current={current} selectedId={selected.id} onSelect={setPicked} />
          </ScrollArea>
        </div>
        <ProfileDetail key={selected.id} profile={selected} profiles={profiles} current={current} running={running} onApply={onApply} />
      </div>
    </>
  );
}
