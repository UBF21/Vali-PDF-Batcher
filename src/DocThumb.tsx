import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { FileText, FileX, Lock } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Hint } from "@/components/Hint";
import { cn } from "@/lib/utils";
import { THUMB_WIDTH, useInView, useThumb, type ThumbState, type ThumbVariant } from "./thumbs";
import type { DocInfo } from "./types";

const BOX: Record<ThumbVariant, string> = {
  // Fila de la lista: 32×44, como la hoja pequeña del diseño.
  row: "h-11 w-8 shrink-0 rounded-[4px] short:h-9 short:w-7",
  // Tarjeta de la rejilla: rellena la hoja que le da la tarjeta.
  card: "size-full rounded-lg",
  // Ampliada: la página entera, sin recortar.
  zoom: "min-h-40 min-w-40 max-w-full rounded-md",
};

const ICON: Record<ThumbVariant, string> = { row: "size-4", card: "size-8", zoom: "size-12" };

function ThumbContent({ state, variant, alt }: { state: ThumbState; variant: ThumbVariant; alt: string }) {
  const { t } = useTranslation();
  const icon = ICON[variant];
  switch (state.kind) {
    case "ready":
      return (
        <img
          src={state.url}
          alt={alt}
          draggable={false}
          decoding="async"
          className={cn(variant === "zoom" ? "max-h-[62vh] w-auto max-w-full object-contain" : "size-full object-cover object-top")}
        />
      );
    case "loading":
      return <Skeleton className={cn("size-full rounded-none motion-reduce:animate-none", variant === "zoom" && "h-[56vh] w-[40vh] max-w-full")} />;
    case "locked":
      return <Lock role="img" aria-label={t("thumbui.locked")} className={cn("text-warn", icon)} />;
    case "error":
    case "unavailable":
      return <FileX role="img" aria-label={t("thumbui.none")} className={icon} />;
    default:
      return <FileText aria-hidden className={cn("text-faint", icon)} />;
  }
}

/**
 * Miniatura de la primera página de un documento (spec §5.15). Pide la imagen solo cuando está cerca de la
 * zona visible; mientras carga muestra un esqueleto; si falla, un icono de documento (nunca rompe la lista).
 * Un protegido sin desbloquear muestra un candado y no pide nada: su miniatura llega al desbloquearlo.
 */
export function DocThumb({ doc, variant, password, alt = "" }: { doc: DocInfo; variant: ThumbVariant; password?: string; alt?: string }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const visible = useInView(box, variant === "zoom");
  // Lo más cercano al centro de la pantalla se pide antes (al desplazar rápido no se atienden primero las que ya quedaron lejos).
  const priority = useCallback(() => {
    const r = box.current?.getBoundingClientRect();
    return r ? Math.round(Math.abs(r.top + r.height / 2 - window.innerHeight / 2)) : 0;
  }, []);
  const state = useThumb(doc, THUMB_WIDTH[variant], password, visible, priority);
  return (
    <Hint label={state.kind === "error" ? t("thumbui.failed", { message: state.message }) : undefined}>
      <div
        ref={box}
        data-testid={`thumb-${doc.name}`}
        data-state={state.kind}
        className={cn("relative flex items-center justify-center overflow-hidden border border-border bg-white text-muted-foreground", BOX[variant])}
      >
        <ThumbContent state={state} variant={variant} alt={alt} />
      </div>
    </Hint>
  );
}
