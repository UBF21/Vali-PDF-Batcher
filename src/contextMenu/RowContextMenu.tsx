import { useCallback, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Hint } from "@/components/Hint";
import { useTranslation } from "react-i18next";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { refocus } from "../rowKeys";
import type { DocInfo, Plan } from "../types";
import { buildMenu, type LabelRef, type MenuAction, type MenuCtx, type MenuItemModel, type MenuTarget } from "./menuModel";
import { edgeOf, resolveTarget, ROW_SELECTOR } from "./targets";

export interface RowMenuProps {
  docs: DocInfo[];
  plan: Plan;
  selected: ReadonlySet<string>;
  manualOrder: boolean;
  /** Rutas que están en un grupo de duplicados. */
  inDuplicateGroup: ReadonlySet<string>;
  canPreview: boolean;
  perform: (action: MenuAction) => void;
  children: ReactNode;
}

/** Qué se abrió: las entradas ya calculadas y a dónde devolver el foco al cerrar. */
interface Open {
  items: MenuItemModel[];
  focusPath: string | undefined;
  focusEl: HTMLElement | null;
}

function useLabel() {
  const { t } = useTranslation();
  return (l: LabelRef): string => String((t as unknown as (k: string, o?: unknown) => string)(l.key, l.params));
}

export function MenuEntries({ items, perform }: { items: MenuItemModel[]; perform: Perform }) {
  const label = useLabel();
  return (
    <>
      {items.map((it) => (
        <MenuEntry key={it.id} item={it} perform={perform} label={label} />
      ))}
    </>
  );
}

/** Las teclas con nombre en español de menuModel («Intro», «Espacio», «Supr») se muestran con el nombre del idioma activo. */
const KEY_NAMES = { Intro: "menu.keys.enter", Espacio: "menu.keys.space", Supr: "menu.keys.del" } as const;

function useShortcutText() {
  const { t } = useTranslation();
  return (s: string): string => (s in KEY_NAMES ? t(KEY_NAMES[s as keyof typeof KEY_NAMES]) : s);
}

type Perform = (a: MenuAction) => void;
type Label = (l: LabelRef) => string;

function SubEntry({ item, perform, label }: { item: MenuItemModel; perform: Perform; label: Label }) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger data-menu-id={item.id}>{label(item.label)}</ContextMenuSubTrigger>
      <ContextMenuSubContent>
        <MenuEntries items={item.children ?? []} perform={perform} />
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

function LeafEntry({ item, perform, label }: { item: MenuItemModel; perform: Perform; label: Label }) {
  const shortcutText = useShortcutText();
  return (
    <Hint label={item.hint ? label(item.hint) : undefined} side="right">
      <ContextMenuItem
        data-menu-id={item.id}
        variant={item.destructive ? "destructive" : "default"}
        disabled={item.disabled}
        onSelect={() => item.action && perform(item.action)}
      >
        {label(item.label)}
        {item.shortcut && <ContextMenuShortcut>{shortcutText(item.shortcut)}</ContextMenuShortcut>}
      </ContextMenuItem>
    </Hint>
  );
}

function MenuEntry({ item, perform, label }: { item: MenuItemModel; perform: Perform; label: Label }) {
  return (
    <>
      {item.separatorBefore && <ContextMenuSeparator />}
      {item.children ? <SubEntry item={item} perform={perform} label={label} /> : <LeafEntry item={item} perform={perform} label={label} />}
    </>
  );
}

/**
 * Un solo menú contextual (Radix) para toda la lista o rejilla: el clic derecho, la tecla Menú y Mayús+F10 (que `onRowKeyDown`
 * convierte en un `contextmenu` sobre la fila) calculan el objetivo con `resolveTarget` y el modelo puro `buildMenu` decide las
 * entradas. Al cerrar, el foco vuelve a la fila de origen. El envoltorio es `display: contents`: no cambia la maquetación.
 */
/** Devuelve el foco a la fila de origen (si sigue pintada; si no, se busca por su ruta cuando vuelva a pintarse). */
function restoreFocus(o: Open | null, e: Event): void {
  if (!o) return;
  // Una acción que mandó el foco a un campo (p. ej. «Introducir contraseña…») manda sobre la fila de origen.
  const now = document.activeElement;
  if (now instanceof HTMLInputElement && now.isConnected) {
    e.preventDefault();
    return;
  }
  if (o.focusEl?.isConnected) {
    e.preventDefault();
    o.focusEl.focus();
    return;
  }
  if (!o.focusPath) return;
  e.preventDefault();
  refocus(o.focusPath);
}

export function RowContextMenu({ docs, plan, selected, manualOrder, inDuplicateGroup, canPreview, perform, children }: RowMenuProps) {
  const [open, setOpen] = useState<Open | null>(null);
  const latest = useRef({ docs, plan, selected, manualOrder, inDuplicateGroup, canPreview });
  latest.current = { docs, plan, selected, manualOrder, inDuplicateGroup, canPreview };

  const onContextMenuCapture = useCallback((e: MouseEvent<HTMLElement>) => {
    const cur = latest.current;
    const target = resolveTarget(e.target, cur.docs, cur.plan, cur.selected);
    const items = target ? buildMenu(target, ctxFor(target, cur)) : [];
    if (items.length === 0) return void e.stopPropagation(); // nada que ofrecer aquí: no se abre el menú de Radix
    const row = (e.target as Element).closest<HTMLElement>(ROW_SELECTOR);
    setOpen({ items, focusPath: row?.dataset.path, focusEl: row });
  }, []);

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="contents" data-context-menu onContextMenuCapture={onContextMenuCapture}>
          {children}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-56" onCloseAutoFocus={(e) => restoreFocus(open, e)}>
        <MenuEntries items={open?.items ?? []} perform={perform} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function ctxFor(target: MenuTarget, cur: { docs: DocInfo[]; plan: Plan; selected: ReadonlySet<string>; manualOrder: boolean; inDuplicateGroup: ReadonlySet<string>; canPreview: boolean }): MenuCtx {
  const single = target.kind === "doc" || target.kind === "pending" ? target.doc.path : null;
  return {
    manualOrder: cur.manualOrder,
    selected: cur.selected,
    inDuplicateGroup: cur.inDuplicateGroup,
    lots: cur.plan.lots.length,
    canPreview: cur.canPreview,
    edge: single ? edgeOf(single, cur.docs, cur.plan) : null,
  };
}
