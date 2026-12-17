import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { columnsFor, flatCards, GRID_VIRTUALIZE_AFTER } from "./gridVirtual/gridLayout";
import { GRID_NAV_KEYS, nextFocusIndex } from "./gridVirtual/gridKeys";
import { useGridWidth } from "./gridVirtual/useGridWidth";
import { useAnchorScroll } from "./anchor";
import type { CardApi, CardCaps } from "./LotCard";
import { CardOf, sectionLabel, SectionHeader, type GridShared, type LotGridProps, type NavFn } from "./LotGridParts";
import { sectionsOf, type Section } from "./LotGridSections";
import { LotGridVirtual } from "./LotGridVirtual";
import { buildRows, docKey } from "./lots";
import { DragGhost, DragLive, DropLine } from "./DragOverlay";
import { unitNames } from "./dragTarget";
import { useGridDrag } from "./useGridDrag";

export type { LotGridProps } from "./LotGridParts";

/** Lo que de la rejilla ve el arrastre: la caja, y cómo llevar a la vista una tarjeta no pintada (lo pone la rejilla virtual). */
interface DragGear {
  box: RefObject<HTMLDivElement | null>;
  reveal: RefObject<(key: string) => void>;
}

/** Los manejadores de las tarjetas: no cambian entre pintados (siempre llaman a las últimas propiedades), así `Card` (memo) no se repinta por ellos. */
function useGridShared(props: LotGridProps, drag: ReturnType<typeof useGridDrag>, gear: DragGear): GridShared {
  const latest = useRef(props);
  latest.current = props;
  const nav = useRef<NavFn>(() => false);
  const onFocused = useRef<(path: string) => void>(() => undefined);
  const dragApi = drag.api;
  const api = useMemo<CardApi>(
    () => ({
      remove: (p) => latest.current.onRemove(p),
      toggle: (p) => latest.current.onToggle?.(p),
      preview: (p, d) => latest.current.onPreview?.(p, d),
      reveal: (p) => latest.current.onReveal?.(p),
      showDuplicates: (p) => latest.current.onShowDuplicates?.(p),
      move: (p, d) => latest.current.onMove?.(p, d),
      tryPassword: (p, pw) => latest.current.onTryPassword?.(p, pw) ?? Promise.resolve("ok"),
      navigate: (p, k) => nav.current(p, k),
      focused: (p) => onFocused.current(p),
      drag: dragApi,
    }),
    [dragApi],
  );
  const [toggle, preview, reveal, move, password, duplicates, dragOn] = [!!props.onToggle, !!props.onPreview, !!props.onReveal, !!props.onMove, !!props.onTryPassword, !!props.onShowDuplicates, !!props.onMoveTo];
  const caps = useMemo<CardCaps>(() => ({ toggle, preview, reveal, duplicates, move, password, drag: dragOn }), [toggle, preview, reveal, duplicates, move, password, dragOn]);
  const line = drag.drag?.line ?? null;
  const { dragging } = drag;
  return useMemo(() => ({ props, caps, api, nav, onFocused, line, dragging, reveal: gear.reveal as GridShared["reveal"], box: gear.box }), [props, caps, api, line, dragging, gear.reveal, gear.box]);
}

/** Rejilla de siempre (≤ 120 tarjetas): una lista por lote bajo su chip. Las flechas ↑/↓ saltan una fila de tarjetas. */
function LotGridStatic({ sections, shared }: { sections: Section[]; shared: GridShared }) {
  const { t } = useTranslation();
  const { box } = shared;
  const width = useGridWidth(box);
  const flat = useMemo(() => flatCards(sections), [sections]);
  const latest = useRef({ sections, flat, cols: columnsFor(width) });
  latest.current = { sections, flat, cols: columnsFor(width) };
  useEffect(() => {
    shared.nav.current = (path, key) => {
      const { sections: s, flat: cards, cols } = latest.current;
      const here = GRID_NAV_KEYS.has(key) ? cards.find((x) => x.path === path) : undefined;
      if (!here) return false;
      const to = nextFocusIndex(key, here, { sizes: s.map((x) => x.items.length), cols, pageRows: 3 });
      const target = to === null ? null : cards[to]?.path;
      if (target) box.current?.querySelector<HTMLElement>(`[data-row][data-path="${CSS.escape(target)}"]`)?.focus();
      return true;
    };
  }, [shared]);
  useAnchorScroll(shared.props.anchor, true, (path) => box.current?.querySelector<HTMLElement>(`[data-row][data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: "start" }));
  useEffect(() => {
    shared.reveal.current = (key) => box.current?.querySelector<HTMLElement>(`[data-row][data-path="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [shared, box]);
  return (
    <div ref={box} role="group" data-row-list aria-label={t("grid.list")} data-testid="lot-grid" className="relative flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs">
      <DropLine line={shared.line} />
      {sections.map((s) => {
        const label = sectionLabel(t, s.header);
        return (
          <section key={label} className="flex flex-col gap-3">
            <SectionHeader header={s.header} maxPages={shared.props.maxPages} flashing={s.header.kind === "lot" && (shared.props.flash?.has(s.header.lot.n) ?? false)} />
            <ul aria-label={label} className="grid grid-cols-[repeat(auto-fill,minmax(168px,200px))] gap-x-4 gap-y-6 px-2 pb-2">
              {s.items.map((item, i) => (
                <CardOf key={`${docKey(item.doc)}${i}`} item={item} shared={shared} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * Vista Miniaturas (spec §5.15): los mismos datos y acciones que la lista, como rejilla de tarjetas con la primera
 * página, agrupadas por lote bajo el mismo chip de corte. Los pendientes van arriba. Con más de `GRID_VIRTUALIZE_AFTER`
 * tarjetas solo se pintan las visibles (spec 3); por debajo, o sin zona desplazable que medir, se pintan todas.
 */
export function LotGrid(props: LotGridProps) {
  const rows = useMemo(() => buildRows(props.docs, props.plan), [props.docs, props.plan]);
  const sections = useMemo(() => sectionsOf(rows), [rows]);
  const box = useRef<HTMLDivElement>(null);
  const reveal = useRef<(key: string) => void>(() => undefined);
  const drag = useGridDrag(rows, props, box, reveal);
  const shared = useGridShared(props, drag, { box, reveal });
  const [noViewport, setNoViewport] = useState(false);
  const onNoViewport = useCallback(() => setNoViewport(true), []);
  const count = useMemo(() => sections.reduce((n, s) => n + s.items.length, 0), [sections]);
  const virtual = count > GRID_VIRTUALIZE_AFTER && !noViewport;
  const first = drag.drag?.moved[0];
  const name = (first && unitNames(rows).get(first)) ?? "";
  return (
    <>
      {virtual ? <LotGridVirtual sections={sections} shared={shared} onNoViewport={onNoViewport} /> : <LotGridStatic sections={sections} shared={shared} />}
      {!!props.onMoveTo && (
        <>
          <DragLive message={drag.live} />
          <DragGhost drag={drag.drag} name={name} />
        </>
      )}
    </>
  );
}
