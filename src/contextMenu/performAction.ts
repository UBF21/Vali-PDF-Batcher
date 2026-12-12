import type { Dispatch, SetStateAction } from "react";
import type { DocInfo, Plan } from "../types";
import type { MenuAction } from "./menuModel";
import { lotIndex } from "./targets";

/** Lo que el menú necesita de la pantalla de lotes. */
export interface MenuHost {
  docs: DocInfo[];
  plan: Plan | null;
  setPicked: Dispatch<SetStateAction<Set<string>>>;
  openPreview: (path: string, details: boolean) => void;
  /** Abre el PDF con la aplicación predeterminada (lanza si no se puede). */
  openDoc: (path: string) => Promise<void>;
  reveal: (path: string) => Promise<void>;
  move: (path: string, delta: -1 | 1) => void;
  moveToLot: (paths: string[], lot: number) => boolean;
  /** Quita de la lista con aviso y «Deshacer»; `name` solo cuando es un único documento. */
  remove: (paths: string[], name?: string) => void;
  showDuplicates: (path: string) => void;
  onError: (message: string) => void;
}

/** Las partes que no son del anfitrión: textos, portapapeles, diálogos y el movimiento con aviso. */
export interface PerformDeps {
  host: MenuHost;
  copy: (text: string, what: "path" | "name" | "paths" | "list") => void;
  pickLot: (paths: string[]) => void;
  confirmRemove: (paths: string[], lot: number) => void;
  moveTo: (paths: string[], lot: number) => void;
  errOpen: (e: unknown) => string;
  errPassword: string;
}

/** Pone el foco en el campo de contraseña de un documento (o en el común si `path` es null). Devuelve si lo encontró. */
export function focusPassword(path: string | null, root: Document = document): boolean {
  const el = root.querySelector<HTMLInputElement>(path === null ? "#common-password" : `[data-password-for="${CSS.escape(path)}"]`);
  if (!el) return false;
  el.scrollIntoView?.({ block: "nearest" });
  el.focus();
  // El menú, al cerrarse, devuelve el foco a su origen: se vuelve a poner en el campo cuando termina de cerrarse.
  setTimeout(() => el.isConnected && el.focus(), 80);
  return true;
}

/** Lote destino de «al lote anterior / siguiente» a partir del menor lote de los documentos movidos. */
export function targetLot(paths: string[], to: "prev" | "next", docs: DocInfo[], plan: Plan | null): number {
  const where = plan ? lotIndex(docs, plan) : new Map<string, number | null>();
  const here = Math.min(...paths.map((p) => where.get(p) ?? 1));
  return to === "prev" ? here - 1 : here + 1;
}

type Handlers = { [K in MenuAction["type"]]: (a: Extract<MenuAction, { type: K }>, d: PerformDeps) => void };

const HANDLERS: Handlers = {
  preview: (a, d) => d.host.openPreview(a.path, a.details),
  open: (a, d) => void d.host.openDoc(a.path).catch((e) => d.host.onError(d.errOpen(e))),
  reveal: (a, d) => void d.host.reveal(a.path),
  copy: (a, d) => d.copy(a.text, a.what),
  select: (a, d) => d.host.setPicked((p) => new Set(a.on ? [...p, ...a.paths] : [...p].filter((x) => !a.paths.includes(x)))),
  clearSelection: (_, d) => d.host.setPicked(new Set()),
  move: (a, d) => d.host.move(a.path, a.delta),
  moveToLot: (a, d) => (a.to === "pick" ? d.pickLot(a.paths) : d.moveTo(a.paths, targetLot(a.paths, a.to, d.host.docs, d.host.plan))),
  duplicates: (a, d) => d.host.showDuplicates(a.path),
  remove: (a, d) => (a.confirmLot ? d.confirmRemove(a.paths, a.confirmLot) : d.host.remove(a.paths, a.label || undefined)),
  askPassword: (a, d) => void (focusPassword(a.path) || d.host.onError(d.errPassword)),
  askPasswordAll: (_, d) => void (focusPassword(null) || d.host.onError(d.errPassword)),
};

/** Ejecuta la acción de una entrada del menú. */
export function performAction(a: MenuAction, deps: PerformDeps): void {
  (HANDLERS[a.type] as (a: MenuAction, d: PerformDeps) => void)(a, deps);
}
