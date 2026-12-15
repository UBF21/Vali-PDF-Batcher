import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { DocStatus } from "./types";

/**
 * Campo de contraseña de una fila protegida (§6.2). El texto vive solo en el estado local del componente
 * y en el de la sesión (memoria): no se guarda en ningún almacenamiento (§6.5).
 */
export function PasswordField({
  name,
  path,
  status,
  onTry,
}: {
  name: string;
  path: string;
  status: DocStatus;
  onTry: (path: string, password: string) => Promise<DocStatus>;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  // La fila se vuelve a pintar cuando llega el plan nuevo; mientras tanto el intento fallido ya se muestra.
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const errorId = `pw-err-${path}`;
  const wrong = status === "wrongPassword" || failed;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!value || busy) return;
    setBusy(true);
    try {
      const r = await onTry(path, value);
      if (r === "ok") setValue("");
      setFailed(r === "wrongPassword");
    } finally {
      setBusy(false);
      // Sin límite de intentos: el foco vuelve al campo para escribir otra contraseña.
      input.current?.focus();
    }
  };

  return (
    <form className="flex basis-full flex-wrap items-center gap-2 pb-2 pl-7" onSubmit={submit}>
      <Input
        ref={input}
        data-password-for={path}
        type="password"
        autoComplete="off"
        className="h-10 max-w-64 flex-1"
        placeholder={t("pw.placeholder")}
        aria-label={t("pw.label", { name })}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? errorId : undefined}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setFailed(false);
        }}
      />
      <Button type="submit" variant="outline" aria-label={t("pw.tryLabel", { name })} aria-busy={busy || undefined} disabled={busy}>
        {t("pw.try")}
      </Button>
      {wrong && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {t("pw.wrong")}
        </p>
      )}
    </form>
  );
}

/** Contraseña común: se prueba contra todos los pendientes cifrados (§6.2). Empieza vacía. */
export function CommonPassword({ onApply }: { onApply: (password: string) => Promise<number> }) {
  const { t } = useTranslation();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!value || busy) return;
    setBusy(true);
    setNote(null);
    try {
      const n = await onApply(value);
      setNote(n === 0 ? t("pw.common.none") : null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 shadow-xs short:rounded-lg short:p-1.5 short:pl-3" onSubmit={submit}>
      <Label htmlFor="common-password" className="leading-normal">
        {t("pw.common.label")}
      </Label>
      <Input
        id="common-password"
        type="password"
        autoComplete="off"
        className="h-10 max-w-64 flex-1"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setNote(null);
        }}
      />
      <Button type="submit" variant="outline" aria-busy={busy || undefined} disabled={busy}>
        {t("pw.common.apply")}
      </Button>
      {note && (
        <p role="status" className="basis-full text-xs text-muted-foreground">
          {note}
        </p>
      )}
    </form>
  );
}
