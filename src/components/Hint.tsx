import { useLayoutEffect, useRef, useState, type ComponentProps, type PointerEvent, type ElementType, type ReactElement, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

// Sustituto del atributo `title` del navegador (tooltip nativo, sin estilo, sin teclado): todo consejo flotante de la app
// pasa por el Tooltip de shadcn. Cada Hint lleva su propio proveedor (con el mismo retardo que el global de main.tsx)
// para que funcione también donde no haya uno por encima (specs, ventanas aisladas).
const DELAY = 300;

/** Consejo flotante de un control. El hijo es el disparador (debe aceptar ref y eventos); sin texto, no envuelve nada.
 *  El nombre accesible del control sigue siendo su aria-label o su texto: el tooltip solo añade. */
type HintProps = { label?: ReactNode; children: ReactElement; side?: ComponentProps<typeof TooltipContent>["side"]; className?: string; open?: boolean; onOpenChange?: (open: boolean) => void };

export function Hint({ label, children, side, className, open, onOpenChange }: HintProps) {
  if (label === undefined || label === null || label === "" || label === false) return children;
  return (
    <TooltipProvider delayDuration={DELAY}>
      <Tooltip open={open} onOpenChange={onOpenChange}>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side={side} className={className ?? "break-all"}>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

type TextTipProps<T extends ElementType> = { as?: T; tip?: ReactNode; focusable?: boolean; className?: string; children?: ReactNode } & Omit<ComponentProps<T>, "as" | "children" | "className">;

/**
 * Abre y cierra el consejo con un toque: el Tooltip de Radix solo se abre con el puntero o el foco de teclado, no con el dedo.
 * Con el dedo, el cierre propio de Radix (al pulsar y al terminar el clic) se ignora y manda el toque; tocar fuera lo cierra.
 */
function useTapOpen() {
  const [open, setOpen] = useState(false);
  const touching = useRef(false);
  const wasOpen = useRef(false);
  const onPointerDown = (e: PointerEvent) => {
    touching.current = e.pointerType === "touch";
    wasOpen.current = open;
  };
  const onClick = () => {
    if (!touching.current) return;
    setOpen(!wasOpen.current);
    setTimeout(() => { touching.current = false; }, 0);
  };
  const onOpenChange = (next: boolean) => { if (!touching.current) setOpen(next); };
  return { open, onOpenChange, onPointerDown, onClick };
}

/** Texto (normalmente truncado) con su contenido completo en un tooltip: nombres y rutas recortadas con puntos suspensivos.
 *  Si el texto queda recortado se hace enfocable con el teclado para que también allí se pueda leer entero. */
export function TextTip<T extends ElementType = "span">({ as, tip, focusable, className, children, ...rest }: TextTipProps<T>) {
  const Tag = (as ?? "span") as ElementType;
  const ref = useRef<HTMLElement>(null);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setClipped(el.scrollWidth > el.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [children]);
  // Sin `tip` el tooltip repite el propio texto (solo si es una cadena); con `tip` undefined explícito de un hijo no textual, no hay tooltip.
  const content = tip ?? (typeof children === "string" ? children : undefined);
  const reachable = focusable || clipped;
  // Enfocable (teclado) y tocable (dedo): su zona de impacto mide al menos 40 px aunque el texto sea más pequeño.
  const tap = useTapOpen();
  const hit = reachable ? "relative after:absolute after:top-1/2 after:left-1/2 after:h-10 after:w-full after:min-w-10 after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']" : "";
  const el = (
    <Tag ref={ref} className={[className, hit].filter(Boolean).join(" ")} tabIndex={reachable ? 0 : undefined} onPointerDown={tap.onPointerDown} onClick={tap.onClick} {...rest}>
      {children}
    </Tag>
  );
  return <Hint label={content as ReactNode} open={tap.open} onOpenChange={tap.onOpenChange}>{el}</Hint>;
}
