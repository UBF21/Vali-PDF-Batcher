import { useState } from "react";
import { Check, Copy, ExternalLink, type LucideIcon } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Separa la ruta para recortarla por el medio: la cabeza se trunca y el último tramo siempre se ve. */
export function splitPath(path: string): [string, string] {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (i <= 0 || i === path.length - 1) return [path, ""];
  return [path.slice(0, i), path.slice(i)];
}

export function IconAction({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

interface PathRowProps {
  icon: LucideIcon;
  /** Frase corta visible («3 originales movidos»). */
  label: string;
  /** Texto completo para lectores de pantalla y pruebas: frase + ruta completa. */
  full: string;
  path: string;
  onOpen: () => void;
  onCopyError: () => void;
}

/** Fila de una línea: icono, frase, ruta recortada por el medio con tooltip y acciones abrir/copiar. */
export function PathRow({ icon: Icon, label, full, path, onOpen, onCopyError }: PathRowProps) {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);
  const [head, tail] = splitPath(path);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      onCopyError();
    }
  };
  return (
    <li className="flex min-w-0 items-center gap-3 rounded-lg border bg-background/60 px-3 py-2.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="sr-only">{full}</span>
      <div className="min-w-0 flex-1" aria-hidden>
        <p className="truncate text-sm font-medium">{label}</p>
        <Tooltip>
          <TooltipTrigger asChild>
            <p className="flex min-w-0 text-xs text-muted-foreground tabular-nums" data-vr-mask="">
              <span className="min-w-0 truncate">{head}</span>
              <span className="shrink-0">{tail}</span>
            </p>
          </TooltipTrigger>
          <TooltipContent className="break-all">{path}</TooltipContent>
        </Tooltip>
      </div>
      <IconAction label={t("result.copyPath")} onClick={copy}>
        {copied ? <Check className="text-success" aria-hidden /> : <Copy aria-hidden />}
      </IconAction>
      <IconAction label={t("result.open")} onClick={onOpen}>
        <ExternalLink aria-hidden />
      </IconAction>
    </li>
  );
}
