import { Check, Copy, Pencil, RefreshCw, Trash2, Wand2, X } from "lucide-react";
import { useState } from "react";
import { summarizeRules } from "./profileSummary";
import { sameRules, type Profile, type ProfileRules } from "./profiles";
import type { Profiles } from "./useProfiles";
import { DEFAULT_PROFILE_ID } from "./profiles";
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
        <Input aria-label="Nuevo nombre" className="h-10 max-w-xs flex-1" value={name} aria-invalid={error !== null} autoFocus onChange={(e) => setName(e.target.value)} />
        <Button type="submit" size="lg">
          <Check aria-hidden />
          Guardar nombre
        </Button>
        <Button type="button" variant="outline" size="lg" onClick={onDone}>
          <X aria-hidden />
          Cancelar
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
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Eliminar el perfil «{name}»?</AlertDialogTitle>
          <AlertDialogDescription>Solo se borra el perfil. Las reglas que tienes ahora en el panel y tus archivos no cambian.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Conservar</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            Eliminar perfil
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RulesList({ rules }: { rules: ProfileRules }) {
  return (
    <ul aria-label="Reglas del perfil" className="divide-y overflow-hidden rounded-xl border bg-card text-sm">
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
  const isDefault = profile.id === DEFAULT_PROFILE_ID;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="lg" disabled={running} onClick={() => onApply(profile.id)}>
        <Wand2 aria-hidden />
        Aplicar al lote
      </Button>
      <Button type="button" variant="outline" size="lg" onClick={() => profiles.duplicate(profile.id)}>
        <Copy aria-hidden />
        Duplicar
      </Button>
      {!isDefault && (
        <>
          <Button type="button" variant="outline" size="lg" onClick={onRename}>
            <Pencil aria-hidden />
            Renombrar
          </Button>
          <Button type="button" variant="outline" size="lg" disabled={sameRules(profile.rules, current)} onClick={() => profiles.updateRules(profile.id, current)}>
            <RefreshCw aria-hidden />
            Actualizar con las reglas actuales
          </Button>
          <Button type="button" variant="outline" size="lg" className="text-destructive" onClick={onDelete}>
            <Trash2 aria-hidden />
            Eliminar
          </Button>
        </>
      )}
    </div>
  );
}

/** Detalle de un perfil: sus reglas y las acciones sobre él. */
export function ProfileDetail(props: Props) {
  const { profile, profiles, running } = props;
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  return (
    <ScrollArea className="min-h-0">
      <div className="flex flex-col gap-5 p-6 max-[900px]:p-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold break-words">{profile.name}</h2>
          <p className="text-sm text-muted-foreground">
            {profile.id === DEFAULT_PROFILE_ID ? "Las reglas de fábrica: siempre disponible." : "Reglas guardadas. No incluyen contraseñas ni archivos."}
          </p>
        </div>
        {renaming ? (
          <RenameForm key={profile.id} profile={profile} rename={profiles.rename} onDone={() => setRenaming(false)} />
        ) : (
          <Actions {...props} onRename={() => setRenaming(true)} onDelete={() => setDeleting(true)} />
        )}
        {running && <p className="text-sm text-muted-foreground">Espera a que termine la unión para aplicar un perfil.</p>}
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
