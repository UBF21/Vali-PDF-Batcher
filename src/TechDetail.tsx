import { useState } from "react";
import { Check, ChevronRight, Copy } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/Hint";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { copyText } from "./contextMenu/copy";
import { cn } from "@/lib/utils";

interface Props {
  /** Texto original de la herramienta (qpdf, PDFium o el sistema), tal como lo devolvió. */
  raw: string;
  className?: string;
}

/**
 * «Detalle técnico» plegable: el texto original de la herramienta bajo un error ya traducido. Se abre con un botón
 * (teclado: Tab, Intro o Espacio), el texto se puede seleccionar y se copia con un botón. Va cerrado de entrada.
 */
export function TechDetail({ raw, className }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void copyText(raw).then((ok) => {
      if (!ok) return toast.error(t("errors.techDetail.copyFailed"));
      setCopied(true);
      toast.success(t("errors.techDetail.copied"));
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <Collapsible open={open} onOpenChange={setOpen} data-testid="tech-detail" className={cn("min-w-0 text-xs", className)}>
      <CollapsibleTrigger className="hit-40 relative inline-flex items-center gap-1 rounded-sm text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRight className={cn("size-3.5 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-90")} aria-hidden />
        {t("errors.techDetail.label")}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-1.5 flex min-w-0 items-start gap-1 rounded-md border bg-muted/40 p-2">
          {/* El texto de la herramienta viene en inglés: se declara para que un lector de pantalla no lo lea con la voz del idioma de la interfaz. */}
          <ScrollArea className="min-w-0 flex-1 *:data-[slot=scroll-area-viewport]:max-h-40">
            <pre
              tabIndex={0}
              lang="en"
              aria-label={t("errors.techDetail.label")}
              data-testid="tech-detail-text"
              className="font-mono text-xs break-words whitespace-pre-wrap text-foreground outline-none select-text focus-visible:ring-2 focus-visible:ring-ring"
            >
              {raw}
            </pre>
          </ScrollArea>
          <Hint label={t("errors.techDetail.copy")}>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={t("errors.techDetail.copy")} onClick={copy}>
              {copied ? <Check className="text-success" aria-hidden /> : <Copy aria-hidden />}
            </Button>
          </Hint>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
