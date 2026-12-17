import { useLayoutEffect, useRef, useState, type ComponentProps, type ElementType, type ReactElement, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

// Sustituto del atributo `title` del navegador (tooltip nativo, sin estilo, sin teclado): todo consejo flotante de la app
// pasa por el Tooltip de shadcn. Cada Hint lleva su propio proveedor (con el mismo retardo que el global de main.tsx)
// para que funcione también donde no haya uno por encima (specs, ventanas aisladas).
const DELAY = 300;

/** Consejo flotante de un control. El hijo es el disparador (debe aceptar ref y eventos); sin texto, no envuelve nada.
 *  El nombre accesible del control sigue siendo su aria-label o su texto: el tooltip solo añade. */
export function Hint({ label, children, side, className }: { label?: ReactNode; children: ReactElement; side?: ComponentProps<typeof TooltipContent>["side"]; className?: string }) {
  if (label === undefined || label === null || label === "" || label === false) return children;
  return (
    <TooltipProvider delayDuration={DELAY}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side={side} className={className ?? "break-all"}>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

type TextTipProps<T extends ElementType> = { as?: T; tip?: ReactNode; focusable?: boolean; className?: string; children?: ReactNode } & Omit<ComponentProps<T>, "as" | "children" | "className">;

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
  // `data-hit="tip"`: enfocable solo para LEER su consejo con el teclado; no es un objetivo táctil (el Tooltip de Radix no se abre con
  // el dedo y tocarlo no hace nada). El rastreador de objetivos táctiles (P10) lo declara como excepción.
  const el = (
    <Tag ref={ref} className={className} tabIndex={reachable ? 0 : undefined} data-hit={reachable ? "tip" : undefined} {...rest}>
      {children}
    </Tag>
  );
  return <Hint label={content as ReactNode}>{el}</Hint>;
}
