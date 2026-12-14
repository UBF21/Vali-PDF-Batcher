// Modelo del menú contextual (spec 2): función PURA que, dado el objetivo del clic derecho y el contexto, devuelve las entradas
// del menú. No monta nada: toda la matriz (qué entradas salen, en qué orden, cuáles destructivas o deshabilitadas) se prueba sin DOM.
import type { ParseKeys } from "i18next";
import type { DocStatus } from "../types";

/** Lo que el menú necesita saber de un documento. `lot` es el número de lote (null en los pendientes). */
export interface MenuDoc {
  path: string;
  name: string;
  status: DocStatus;
  lot: number | null;
  /** Fila de una pieza (modo dividir): quitarla quita el documento completo y no se mueve entre lotes. */
  piece?: boolean;
}

/** Sobre qué se hizo clic derecho. `many` = la selección cuando el documento está dentro de ella y hay más de uno marcado. */
export type MenuTarget =
  | { kind: "doc"; doc: MenuDoc; many: MenuDoc[] }
  | { kind: "pending"; doc: MenuDoc; many: MenuDoc[] }
  | { kind: "lot"; lot: number; docs: MenuDoc[] }
  | { kind: "pendingHeader"; docs: MenuDoc[] }
  /** Un archivo generado (resultado de la unión): solo abrir, mostrar y copiar su ruta. */
  | { kind: "output"; doc: MenuDoc };

export interface MenuCtx {
  /** Orden «Manual»: solo así se pueden subir, bajar y mover documentos. */
  manualOrder: boolean;
  /** Rutas marcadas con la casilla. */
  selected: ReadonlySet<string>;
  /** Rutas que pertenecen a un grupo de duplicados (hay panel de revisión). */
  inDuplicateGroup: ReadonlySet<string>;
  /** Cuántos lotes hay. */
  lots: number;
  /** ¿Hay dónde ampliar la miniatura y ver los detalles? */
  canPreview: boolean;
  /** El documento es el primero (o el último) de todos los lotes: no se puede subir (o bajar) más. */
  edge?: "first" | "last" | "only" | null;
}

/** Qué hace una entrada al activarla. La interfaz lo ejecuta (`perform`); el modelo solo lo describe. */
export type MenuAction =
  | { type: "preview"; path: string; details: boolean }
  | { type: "open"; path: string }
  | { type: "reveal"; path: string }
  | { type: "copy"; text: string; what: "path" | "name" | "paths" | "list" }
  | { type: "select"; paths: string[]; on: boolean }
  | { type: "clearSelection" }
  | { type: "move"; path: string; delta: -1 | 1 }
  | { type: "moveToLot"; paths: string[]; to: "prev" | "next" | "pick" }
  | { type: "duplicates"; path: string }
  | { type: "remove"; paths: string[]; label: string; confirmLot?: number }
  | { type: "askPassword"; path: string }
  | { type: "askPasswordAll" };

/** Texto de una entrada: la clave del catálogo y sus variables. */
export interface LabelRef {
  key: ParseKeys;
  params?: Record<string, string | number>;
}

export interface MenuItemModel {
  id: string;
  label: LabelRef;
  /** Atajo que ya existe en el teclado de la fila; el menú solo lo anuncia. */
  shortcut?: string;
  destructive?: boolean;
  disabled?: boolean;
  /** Explicación (tooltip) de una entrada deshabilitada. */
  hint?: LabelRef;
  /** Submenú. */
  children?: MenuItemModel[];
  /** Pone un separador antes de esta entrada. */
  separatorBefore?: boolean;
  action?: MenuAction;
}

/** Hay que confirmar antes de quitar tantos documentos de golpe. */
export const CONFIRM_REMOVE_AFTER = 10;

const item = (id: string, key: ParseKeys, extra: Partial<MenuItemModel> = {}, params?: LabelRef["params"]): MenuItemModel => ({ id, label: { key, params }, ...extra });
const paths = (docs: MenuDoc[]): string[] => docs.map((d) => d.path);
const isProtected = (d: MenuDoc): boolean => d.status === "needsPassword" || d.status === "wrongPassword";

/** Marca la primera entrada de cada grupo con un separador previo (grupos vacíos desaparecen). */
function groups(...parts: MenuItemModel[][]): MenuItemModel[] {
  return parts
    .filter((g) => g.length > 0)
    .flatMap((g, i) => g.map((it, k) => (i > 0 && k === 0 ? { ...it, separatorBefore: true } : it)));
}

/** «Mover a otro lote»: anterior / siguiente / elegir. Vacío si solo hay un lote. */
function moveSubmenu(ps: string[], lot: number, ctx: MenuCtx, label: LabelRef): MenuItemModel[] {
  if (ctx.lots < 2) return [];
  const children: MenuItemModel[] = [];
  if (lot > 1) children.push(item("moveToPrev", "ctx.doc.moveToPrev", { action: { type: "moveToLot", paths: ps, to: "prev" } }));
  if (lot < ctx.lots) children.push(item("moveToNext", "ctx.doc.moveToNext", { action: { type: "moveToLot", paths: ps, to: "next" } }));
  children.push(item("moveToPick", "ctx.doc.moveToPick", { action: { type: "moveToLot", paths: ps, to: "pick" } }));
  return [{ id: "moveTo", label, children }];
}

/** Subir, bajar y mover (orden manual); sin orden manual, una sola entrada deshabilitada que explica por qué. */
function reorder(doc: MenuDoc, ctx: MenuCtx): MenuItemModel[] {
  if (doc.lot === null) return [];
  if (!ctx.manualOrder) {
    return [item("moveNeedsManual", "ctx.doc.moveNeedsManual", { disabled: true, hint: { key: "ctx.doc.moveNeedsManualHint" } })];
  }
  const up = item("up", "ctx.doc.up", { shortcut: "Alt+↑", disabled: ctx.edge === "first" || ctx.edge === "only", action: { type: "move", path: doc.path, delta: -1 } });
  const down = item("down", "ctx.doc.down", { shortcut: "Alt+↓", disabled: ctx.edge === "last" || ctx.edge === "only", action: { type: "move", path: doc.path, delta: 1 } });
  // Las piezas de un documento van juntas (spec B2): subir y bajar mueven el bloque, pero no se reparten entre lotes.
  if (doc.piece) return [up, down, item("moveTo", "ctx.doc.moveTo", { disabled: true, hint: { key: "ctx.doc.movePieceHint" } })];
  return [up, down, ...moveSubmenu([doc.path], doc.lot, ctx, { key: "ctx.doc.moveTo" })];
}

const removeAction = (docs: MenuDoc[]): MenuAction => ({ type: "remove", paths: paths(docs), label: docs.length === 1 ? (docs[0]?.name ?? "") : "" });

/** Entradas comunes a un solo documento: abrir, mostrar y copiar (no se abre un archivo «solo en la nube»: bajaría de OneDrive). */
function fileEntries(doc: MenuDoc): MenuItemModel[] {
  const out: MenuItemModel[] = [];
  if (doc.status !== "cloudOnly") out.push(item("open", "ctx.doc.open", { action: { type: "open", path: doc.path } }));
  out.push(
    item("reveal", "ctx.doc.reveal", { action: { type: "reveal", path: doc.path } }),
    item("copyPath", "ctx.doc.copyPath", { action: { type: "copy", text: doc.path, what: "path" } }),
    item("copyName", "ctx.doc.copyName", { action: { type: "copy", text: doc.name, what: "name" } }),
  );
  return out;
}

/** Ver la miniatura ampliada y los detalles. */
function previewEntries(doc: MenuDoc, ctx: MenuCtx, withThumb: boolean): MenuItemModel[] {
  if (!ctx.canPreview) return [];
  const out: MenuItemModel[] = [];
  if (withThumb && doc.status === "ok") out.push(item("preview", "ctx.doc.preview", { action: { type: "preview", path: doc.path, details: false } }));
  out.push(item("details", "ctx.doc.details", { shortcut: "Intro", action: { type: "preview", path: doc.path, details: true } }));
  return out;
}

function selectEntry(doc: MenuDoc, ctx: MenuCtx): MenuItemModel {
  const on = ctx.selected.has(doc.path);
  return item(on ? "deselect" : "select", on ? "ctx.doc.deselect" : "ctx.doc.select", { shortcut: "Espacio", action: { type: "select", paths: [doc.path], on: !on } });
}

/** El menú de varios documentos marcados: solo lo que tiene sentido para el conjunto. */
function manyMenu(many: MenuDoc[], ctx: MenuCtx): MenuItemModel[] {
  const n = many.length;
  const inLots = many.filter((d) => d.lot !== null);
  const lot = Math.min(...inLots.map((d) => d.lot as number));
  const move = ctx.manualOrder && inLots.length > 0 ? moveSubmenu(paths(inLots), lot, ctx, { key: "ctx.many.move", params: { count: inLots.length } }) : [];
  return groups(
    [item("copyPaths", "ctx.many.copyPaths", { action: { type: "copy", text: paths(many).join("\n"), what: "paths" } }, { count: n })],
    [...move, item("clearSelection", "ctx.many.clearSelection", { action: { type: "clearSelection" } })],
    [item("remove", "ctx.many.remove", { destructive: true, shortcut: "Supr", action: removeAction(many) }, { count: n })],
  );
}

function docMenu(doc: MenuDoc, many: MenuDoc[], ctx: MenuCtx): MenuItemModel[] {
  if (many.length > 1) return manyMenu(many, ctx);
  const dupes = ctx.inDuplicateGroup.has(doc.path) ? [item("duplicates", "ctx.doc.dupes", { action: { type: "duplicates", path: doc.path } })] : [];
  return groups(
    [...previewEntries(doc, ctx, true), ...fileEntries(doc)],
    [selectEntry(doc, ctx), ...reorder(doc, ctx)],
    dupes,
    [item("remove", doc.piece ? "ctx.doc.removeWhole" : "ctx.doc.remove", { destructive: true, shortcut: "Supr", action: removeAction([doc]) })],
  );
}

function pendingMenu(doc: MenuDoc, many: MenuDoc[], ctx: MenuCtx): MenuItemModel[] {
  if (many.length > 1) return manyMenu(many, ctx);
  const password = isProtected(doc) ? [item("askPassword", "ctx.pending.password", { action: { type: "askPassword", path: doc.path } })] : [];
  return groups(
    [...previewEntries(doc, ctx, false), ...fileEntries(doc)],
    [selectEntry(doc, ctx), ...password],
    [item("remove", "ctx.doc.remove", { destructive: true, shortcut: "Supr", action: removeAction([doc]) })],
  );
}

function lotMenu(lot: number, docs: MenuDoc[], ctx: MenuCtx): MenuItemModel[] {
  const n = docs.length;
  const all = n > 0 && docs.every((d) => ctx.selected.has(d.path));
  const select = all
    ? item("lotDeselect", "ctx.lot.deselect", { action: { type: "select", paths: paths(docs), on: false } })
    : item("lotSelect", "ctx.lot.select", { action: { type: "select", paths: paths(docs), on: true } }, { count: n });
  return groups(
    [select, item("lotCopy", "ctx.lot.copyList", { action: { type: "copy", text: docs.map((d) => d.name).join("\n"), what: "list" } })],
    [item("lotRemove", "ctx.lot.remove", { destructive: true, action: { type: "remove", paths: paths(docs), label: "", confirmLot: n > CONFIRM_REMOVE_AFTER ? lot : undefined } }, { count: n })],
  );
}

function pendingHeaderMenu(docs: MenuDoc[]): MenuItemModel[] {
  const password = docs.some(isProtected) ? [item("askPasswordAll", "ctx.pendingHeader.password", { action: { type: "askPasswordAll" } })] : [];
  return groups(password, [item("pendingRemove", "ctx.pendingHeader.remove", { destructive: true, action: { type: "remove", paths: paths(docs), label: "" } })]);
}

function outputMenu(doc: MenuDoc): MenuItemModel[] {
  return fileEntries(doc);
}

/** Las entradas del menú contextual para un objetivo. Lista vacía = no hay menú (p. ej. un lote sin documentos). */
export function buildMenu(target: MenuTarget, ctx: MenuCtx): MenuItemModel[] {
  switch (target.kind) {
    case "doc":
      return docMenu(target.doc, target.many, ctx);
    case "pending":
      return pendingMenu(target.doc, target.many, ctx);
    case "lot":
      return target.docs.length === 0 ? [] : lotMenu(target.lot, target.docs, ctx);
    case "pendingHeader":
      return target.docs.length === 0 ? [] : pendingHeaderMenu(target.docs);
    case "output":
      return outputMenu(target.doc);
  }
}

/** Recorre las entradas (con sus submenús) en orden. */
export function flattenMenu(items: MenuItemModel[]): MenuItemModel[] {
  return items.flatMap((i) => [i, ...flattenMenu(i.children ?? [])]);
}
