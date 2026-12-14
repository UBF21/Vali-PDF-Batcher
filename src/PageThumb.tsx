import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { FileX } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useInView, useThumb } from "./thumbs";
import type { DocInfo } from "./types";

/** Miniatura de UNA página de un documento (hoja de páginas en blanco): se pide solo cuando está cerca de la zona visible. */
export function PageThumb({ doc, page, width, password, alt, className }: { doc: DocInfo; page: number; width: number; password?: string; alt: string; className?: string }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const visible = useInView(box);
  const state = useThumb(doc, width, password, visible, undefined, page);
  return (
    <div
      ref={box}
      data-testid={`page-thumb-${doc.name}-${page}`}
      data-state={state.kind}
      className={cn("relative flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-white text-muted-foreground", className)}
      style={{ width, maxWidth: "100%", aspectRatio: "1 / 1.3" }}
    >
      {state.kind === "ready" ? (
        <img src={state.url} alt={alt} draggable={false} decoding="async" className="size-full object-contain object-top" />
      ) : state.kind === "error" || state.kind === "unavailable" || state.kind === "locked" ? (
        <FileX role="img" aria-label={t("thumbui.none")} className="size-6" />
      ) : (
        <Skeleton className="size-full rounded-none motion-reduce:animate-none" />
      )}
    </div>
  );
}
