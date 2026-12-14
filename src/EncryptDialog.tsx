import { Eye, EyeOff, Lock } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { checkPasswords, passwordStrength } from "./encryptPassword";
import type { EncryptSecret } from "./lots";

interface Props {
  open: boolean;
  onCancel: () => void;
  /** Recibe las claves UNA vez; quien llama las usa para lanzar la unión y no las guarda. */
  onConfirm: (secret: EncryptSecret) => void;
}

/**
 * Pide la clave del cifrado de salida (spec D) como ÚLTIMO paso antes de unir. Las claves viven solo en el estado local de este
 * formulario: al cerrarlo (confirmar, cancelar o Esc) el formulario se desmonta y no queda nada. Nada se escribe en consola,
 * ajustes, historial ni perfiles.
 */
export function EncryptDialog({ open, onCancel, onConfirm }: Props) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent data-testid="encrypt-dialog" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lock className="size-5" aria-hidden />
            {t("encrypt.dialog.title")}
          </DialogTitle>
          <DialogDescription>{t("encrypt.dialog.description")}</DialogDescription>
        </DialogHeader>
        {open && <EncryptForm onCancel={onCancel} onConfirm={onConfirm} />}
      </DialogContent>
    </Dialog>
  );
}

function EncryptForm({ onCancel, onConfirm }: Pick<Props, "onCancel" | "onConfirm">) {
  const { t } = useTranslation();
  const [user, setUser] = useState("");
  const [repeat, setRepeat] = useState("");
  const [owner, setOwner] = useState("");
  const [shown, setShown] = useState(false);
  const check = checkPasswords(user, repeat, owner);
  const type = shown ? "text" : "password";
  const submit = () => {
    if (check.problem !== null) return;
    onConfirm({ ...(user ? { user } : {}), ...(owner ? { owner } : {}) });
  };
  // Un desajuste solo se señala cuando ya se escribió en «repetir»; «escribe al menos una» no se grita con el formulario vacío.
  const shownProblem = check.problem === "needOne" || (check.problem === "mismatch" && repeat === "") ? null : check.problem;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="encrypt-user">{t("encrypt.dialog.open")}</Label>
        <div className="flex gap-2">
          <Input id="encrypt-user" type={type} autoComplete="new-password" autoFocus value={user} onChange={(e) => setUser(e.target.value)} />
          <Button type="button" variant="outline" size="icon" aria-label={shown ? t("encrypt.hide") : t("encrypt.show")} aria-pressed={shown} onClick={() => setShown((v) => !v)}>
            {shown ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          </Button>
        </div>
        {user !== "" && <p className="text-xs text-muted-foreground">{t("encrypt.strengthLabel", { level: t(`encrypt.strength.${passwordStrength(user)}`) })}</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="encrypt-repeat">{t("encrypt.dialog.repeat")}</Label>
        <Input id="encrypt-repeat" type={type} autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} aria-invalid={shownProblem === "mismatch"} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="encrypt-owner">{t("encrypt.dialog.owner")}</Label>
        <Input id="encrypt-owner" type={type} autoComplete="new-password" value={owner} onChange={(e) => setOwner(e.target.value)} aria-describedby="encrypt-owner-help" />
        <p id="encrypt-owner-help" className="text-xs text-muted-foreground">
          {t("encrypt.dialog.ownerHelp")}
        </p>
      </div>
      <p className="rounded-md border bg-muted/40 p-2 text-sm">{t("encrypt.dialog.warn")}</p>
      <div aria-live="polite" className="min-h-5 text-sm">
        {shownProblem && (
          <p role="alert" className="text-destructive">
            {t(`encrypt.dialog.${shownProblem}`)}
          </p>
        )}
        {check.edgeSpaces && <p className="text-muted-foreground">{t("encrypt.dialog.spaces")}</p>}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={check.problem !== null}>
          {t("encrypt.dialog.confirm")}
        </Button>
      </DialogFooter>
    </form>
  );
}
