import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const PAGES = [25, 50, 100];
const MB = [5, 10, 20];
const FADE =
  "linear-gradient(to right, transparent, #000 14px, #000 calc(100% - 14px), transparent)";

const reducedMotion = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Fila de chips como carrusel sin barra de scroll: se arrastra con el ratón, se desplaza con la rueda o con el dedo,
 * difumina el borde donde hay más y centra el chip elegido o enfocado. No se repiten los chips para hacerla «infinita»:
 * duplicarlos confundiría al lector de pantalla y al teclado, y el desplazamiento cíclico haría saltar el foco.
 */
function useCarousel(selected: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const drag = useRef({ x: 0, left: 0, moved: false, down: false });
  const measure = () => {
    const el = ref.current;
    if (el)
      setEdges({
        left: el.scrollLeft > 1,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
      });
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const onWheel = (e: WheelEvent) => {
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? 0 : e.deltaY;
      const room =
        dx > 0
          ? el.scrollLeft + el.clientWidth < el.scrollWidth - 1
          : el.scrollLeft > 0;
      if (dx !== 0 && room) {
        e.preventDefault();
        el.scrollLeft += dx;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    const ro =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      el.removeEventListener("wheel", onWheel);
      ro?.disconnect();
    };
  }, []);
  useEffect(() => {
    ref.current
      ?.querySelector<HTMLElement>("[data-state=on]")
      ?.scrollIntoView?.({
        inline: "center",
        block: "nearest",
        behavior: reducedMotion() ? "auto" : "smooth",
      });
  }, [selected]);
  const handlers = {
    onScroll: measure,
    onFocus: (e: React.FocusEvent) =>
      (e.target as HTMLElement).scrollIntoView?.({
        inline: "nearest",
        block: "nearest",
      }),
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === "mouse")
        drag.current = {
          x: e.clientX,
          left: ref.current?.scrollLeft ?? 0,
          moved: false,
          down: true,
        };
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      const d = drag.current;
      if (!d.down || !ref.current) return;
      if (Math.abs(e.clientX - d.x) > 4) d.moved = true;
      if (d.moved) ref.current.scrollLeft = d.left - (e.clientX - d.x);
    },
    onPointerUp: () => {
      drag.current.down = false;
    },
    onPointerLeave: () => {
      drag.current.down = false;
    },
    // Tras arrastrar, el clic que sigue al soltar no debe elegir un chip.
    onClickCapture: (e: React.MouseEvent) => {
      if (drag.current.moved) {
        e.stopPropagation();
        e.preventDefault();
        drag.current.moved = false;
      }
    },
  };
  return { ref, edges, handlers };
}

const ITEM = "h-10 min-w-10 px-2 text-[11px] tabular-nums";

/** Un grupo de chips de una sola elección; volver a pulsar el elegido no lo quita (el límite se borra en su campo). */
function ChipGroup({ label, values, unit, current, disabled, onPick }: { label: string; values: number[]; unit: "pages" | "mb"; current: string; disabled: boolean; onPick: (v: string) => void }) {
  const { t, fmt } = useLocale();
  return (
    <ToggleGroup type="single" variant="outline" size="sm" spacing={1} aria-label={label} disabled={disabled} value={values.map(String).includes(current) ? current : ""} onValueChange={(v) => v && onPick(v)}>
      {values.map((n) => (
        <ToggleGroupItem key={n} value={String(n)} className={ITEM}>
          {unit === "pages" ? t("units.pages", { count: n, num: fmt.int(n) }) : `${n} MB`}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** Chips rápidos de límites (spec §5.3): 25 / 50 / 100 páginas y 5 / 10 / 20 MB. Cambian solo el límite que tocan. */
export function LimitPresets({ pages, mb, disabled, onPick }: { pages: string; mb: string; disabled: boolean; onPick: (pages: string, mb: string) => void }) {
  const { t } = useLocale();
  const { ref, edges, handlers } = useCarousel(`${pages.trim()}|${mb.trim()}`);
  const mask = edges.left || edges.right ? { maskImage: FADE, WebkitMaskImage: FADE } : undefined;
  const step = (dir: -1 | 1) => ref.current?.scrollBy?.({ left: dir * 96, behavior: reducedMotion() ? "auto" : "smooth" });
  // Sin bucle «infinito»: duplicar los chips (aria-hidden + inert) haría saltar el desplazamiento y el foco; en su lugar,
  // degradado en el borde con más contenido y flechas ‹ › que solo existen cuando hay algo que desplazar.
  return (
    <div className="flex items-center gap-0.5">
      {edges.left && (
        <Button type="button" variant="ghost" size="icon-xs" aria-label={t("limits.prev")} className="shrink-0" onClick={() => step(-1)}>
          <ChevronLeft aria-hidden />
        </Button>
      )}
      {/* Scroll nativo justificado: carrusel horizontal de chips sin barra (flechas propias + máscara de borde), no una región de contenido. */}
      <div ref={ref} role="group" aria-label={t("limits.quick")} data-carousel style={{ scrollbarWidth: "none", ...mask }} className="flex min-w-0 flex-1 flex-nowrap gap-1 overflow-x-auto [&::-webkit-scrollbar]:hidden" {...handlers}>
        <ChipGroup label={t("limits.quickPages")} values={PAGES} unit="pages" current={pages.trim()} disabled={disabled} onPick={(v) => onPick(v, mb)} />
        <ChipGroup label={t("limits.quickWeight")} values={MB} unit="mb" current={mb.trim()} disabled={disabled} onPick={(v) => onPick(pages, v)} />
      </div>
      {edges.right && (
        <Button type="button" variant="ghost" size="icon-xs" aria-label={t("limits.next")} className="shrink-0" onClick={() => step(1)}>
          <ChevronRight aria-hidden />
        </Button>
      )}
    </div>
  );
}
