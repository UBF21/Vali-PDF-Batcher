import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { buildVRows, cardWidthFor, columnsFor, flatCards, ordinalOfPath, setSizeOf, type FlatCard, type VRow } from "./gridVirtual/gridLayout";
import { GRID_NAV_KEYS, nextFocusIndex } from "./gridVirtual/gridKeys";
import { useGridWidth } from "./gridVirtual/useGridWidth";
import { useVirtualGrid, vrowKey } from "./gridVirtual/useVirtualGrid";
import { DropLine } from "./DragOverlay";
import { CardOf, SectionHeader, type GridShared } from "./LotGridParts";
import type { Section } from "./LotGridSections";
import { useAnchorScroll } from "./anchor";
import { docKey } from "./lots";
import { focusWhenPainted } from "./virtualJump";

const SCOPE = "[data-testid=lot-grid][data-virtual]";
const ESTIMATED_ROW = 330;

interface RowBox {
  row: VRow;
  index: number;
  start: number;
  cols: number;
  cardW: number;
  measure: (el: HTMLElement | null) => void;
  children: ReactNode;
}

/** Una fila virtual: el chip de un lote o las tarjetas de una fila, colocada en su sitio y con su alto medido. */
function VirtualRow({ row, index, start, cols, cardW, measure, children }: RowBox) {
  const pad = row.kind === "header" ? "pb-3" : row.last ? "pb-5" : "pb-6";
  return (
    <div ref={measure} role="presentation" data-vrow data-index={index} className={`px-4 ${pad}`} style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${start}px)` }}>
      {row.kind === "header" ? (
        children
      ) : (
        <div role="presentation" className="grid justify-start gap-x-4 px-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, ${cardW}px))` }}>
          {children}
        </div>
      )}
    </div>
  );
}

/** Pasa el foco a una tarjeta: si ya está pintada, al momento; si no, se desplaza hasta ella y se espera a que aparezca. */
function useFocusPath(scrollToPath: (p: string, a: "auto") => void) {
  return useCallback(
    (path: string) => {
      const painted = document.querySelector<HTMLElement>(`${SCOPE} [data-row][data-path="${CSS.escape(path)}"]`);
      if (painted) return painted.focus();
      scrollToPath(path, "auto");
      focusWhenPainted(path, SCOPE);
    },
    [scrollToPath],
  );
}

/** Tarjeta activa (la única con parada de Tab) y anuncio de posición para el lector de pantalla. */
function useRoving(flat: FlatCard[], shared: GridShared) {
  const { t } = useTranslation();
  const [active, setActive] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const index = useMemo(() => new Map(flat.map((c, i) => [c.path, i + 1])), [flat]);
  const total = flat.length;
  useEffect(() => {
    shared.onFocused.current = (path) => {
      setActive(path);
      setAnnounce(t("grid.position", { index: index.get(path) ?? 0, total }));
    };
  }, [shared, t, index, total]);
  // Si la tarjeta activa desaparece (se quitó), la parada de Tab pasa a la primera.
  return { activePath: active && index.has(active) ? active : (flat[0]?.path ?? null), announce };
}

/** Navegación 2D (flechas, Inicio/Fin, RePág/AvPág): a qué tarjeta va el foco con cada tecla. */
function useGridNav(shared: GridShared, sections: Section[], flat: FlatCard[], cols: number, viewport: HTMLElement | null | undefined, focusPath: (p: string) => void) {
  const latest = useRef({ sections, flat, cols, viewport });
  latest.current = { sections, flat, cols, viewport };
  useEffect(() => {
    shared.nav.current = (path, key) => {
      const { sections: s, flat: cards, cols: c, viewport: vp } = latest.current;
      const here = GRID_NAV_KEYS.has(key) ? cards.find((x) => x.path === path) : undefined;
      if (!here) return false;
      const pageRows = Math.max(2, Math.floor((vp?.clientHeight ?? 2 * ESTIMATED_ROW) / ESTIMATED_ROW));
      const to = nextFocusIndex(key, here, { sizes: s.map((x) => x.items.length), cols: c, pageRows });
      if (to !== null) focusPath(cards[to]?.path ?? path);
      return true;
    };
  }, [shared, focusPath]);
}

/** El contenido de una fila: el chip del lote o sus tarjetas, con su lugar accesible. */
function RowContent({ row, sections, shared, setSize, ordinal, activePath }: { row: VRow; sections: Section[]; shared: GridShared; setSize: number; ordinal: Map<string, number>; activePath: string | null }) {
  const { t } = useTranslation();
  if (row.kind === "header") {
    const flashing = row.header.kind === "lot" && (shared.props.flash?.has(row.header.lot.n) ?? false);
    return <SectionHeader header={row.header} maxPages={shared.props.maxPages} flashing={flashing} aria={{ role: "listitem", "aria-posinset": row.ordinal + 1, "aria-setsize": setSize }} />;
  }
  const header = sections[row.section]?.header;
  const lot = header?.kind === "lot" ? header.lot.n : 0;
  return row.items.map((item) => {
    const path = docKey(item.doc);
    const label = item.order === null ? t("grid.cardLabelPending", { name: item.doc.name }) : t("grid.cardLabel", { name: item.doc.name, lot, order: item.order });
    return <CardOf key={path} item={item} shared={shared} slot={{ tabIndex: path === activePath ? 0 : -1, posinset: ordinal.get(path) ?? 0, setsize: setSize, label }} />;
  });
}

/**
 * Rejilla de miniaturas virtualizada (spec 3): solo se pintan las filas de tarjetas visibles más unas pocas de margen. Mismo
 * contenido y acciones que la estática. Estructura accesible equivalente a la lista: cada tarjeta y cada encabezado son
 * elementos de una lista con su lugar (`aria-posinset` de `aria-setsize`); las filas son transparentes para el lector.
 */
export function LotGridVirtual({ sections, shared, onNoViewport }: { sections: Section[]; shared: GridShared; onNoViewport: () => void }) {
  const { t } = useTranslation();
  const { box } = shared;
  const width = useGridWidth(box);
  const cols = columnsFor(width);
  const rows = useMemo(() => buildVRows(sections, cols), [sections, cols]);
  const flat = useMemo(() => flatCards(sections), [sections]);
  const { viewport, virtualizer, scrollToPath } = useVirtualGrid(box, rows, cols, width);
  const { activePath, announce } = useRoving(flat, shared);
  const ordinal = useMemo(() => ordinalOfPath(sections), [sections]);
  useGridNav(shared, sections, flat, cols, viewport, useFocusPath(scrollToPath));
  useEffect(() => {
    shared.reveal.current = (key) => scrollToPath(key, "auto");
  }, [shared, scrollToPath]);
  useEffect(() => {
    if (viewport === null) onNoViewport();
  }, [viewport, onNoViewport]);
  useAnchorScroll(shared.props.anchor, !!viewport && width > 0, (path) => scrollToPath(path, "start"));

  const cardW = cardWidthFor(width, cols);
  return (
    <>
      <div
        ref={box}
        role="list"
        aria-label={t("grid.list")}
        data-row-list
        data-virtual=""
        data-testid="lot-grid"
        style={{ height: virtualizer.getTotalSize(), position: "relative" }}
        className="overflow-hidden rounded-xl border bg-card shadow-xs"
      >
        <DropLine line={shared.line} />
        {virtualizer.getVirtualItems().map((v) => {
          const row = rows[v.index];
          if (!row) return null;
          return (
            <VirtualRow key={vrowKey(row, v.index)} row={row} index={v.index} start={v.start - virtualizer.options.scrollMargin} cols={cols} cardW={cardW} measure={virtualizer.measureElement}>
              <RowContent row={row} sections={sections} shared={shared} setSize={setSizeOf(sections)} ordinal={ordinal} activePath={activePath} />
            </VirtualRow>
          );
        })}
      </div>
      <div role="status" aria-live="polite" className="sr-only">
        {announce}
      </div>
    </>
  );
}
