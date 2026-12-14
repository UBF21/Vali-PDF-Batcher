import { useEffect, useState, type RefObject } from "react";
import { api } from "./api";
import { createThumbService, type ThumbError } from "./thumbService";
import type { DocInfo } from "./types";

/** Ancho (px) que se pide al motor según dónde se muestra: fila de la lista, tarjeta de la rejilla o ampliada. */
export const THUMB_WIDTH = { row: 120, card: 240, zoom: 900 } as const;
export type ThumbVariant = keyof typeof THUMB_WIDTH;

/** Imágenes que se guardan: cubre 500 documentos en la rejilla (≈ 240 px, unos 34 KB cada una) sin releerlos al volver. */
const MAX_CACHED = 700;
const make = () => createThumbService((r) => (r.page ? api.renderPage(r.path, r.page, r.width, r.password) : api.thumbnail(r.path, r.width, r.password)), { maxCached: MAX_CACHED });
let service = make();
/** Solo para pruebas: olvida lo cargado. */
export const resetThumbService = () => {
  service = make();
  observer?.disconnect();
  observer = null;
  listeners.clear();
};

/** Se piden las miniaturas un poco antes de que entren en pantalla, para que ya estén al llegar. */
const ROOT_MARGIN = "240px";

type Listener = (visible: boolean) => void;
const listeners = new Map<Element, Listener>();
let observer: IntersectionObserver | null = null;

/** Un solo observador para todas las filas (cientos de PDFs no son cientos de observadores). */
function watch(el: Element, cb: Listener): () => void {
  if (typeof IntersectionObserver === "undefined") {
    cb(true); // entorno sin observador: se comporta como «todo visible»
    return () => undefined;
  }
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) listeners.get(e.target)?.(e.isIntersecting);
    },
    { rootMargin: ROOT_MARGIN },
  );
  listeners.set(el, cb);
  observer.observe(el);
  return () => {
    listeners.delete(el);
    observer?.unobserve(el);
  };
}

/** ¿Está el elemento en (o cerca de) la zona visible? Con `always` cuenta como visible desde el primer momento. */
export function useInView(ref: RefObject<Element | null>, always = false): boolean {
  const [visible, setVisible] = useState(always);
  useEffect(() => {
    const el = ref.current;
    if (always || !el) return;
    return watch(el, setVisible);
  }, [ref, always]);
  return always || visible;
}

export type ThumbState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; url: string }
  | { kind: "error"; message: string }
  | { kind: "locked" }
  | { kind: "unavailable" };

const PROTECTED = new Set<DocInfo["status"]>(["needsPassword", "wrongPassword"]);

/**
 * Estado de la miniatura de un documento. Solo pide cuando `visible` y el documento se puede leer; un protegido sin
 * desbloquear no pide nada (su miniatura aparece al desbloquearlo, cuando llega con estado «ok» y su contraseña).
 * Si el elemento sale de vista antes de que la petición empiece, se cancela.
 */
export function useThumb(doc: DocInfo, width: number, password: string | undefined, visible: boolean, priority?: () => number, page?: number): ThumbState {
  const [state, setState] = useState<ThumbState>({ kind: "idle" });
  const { path, size, modified, status } = doc;
  useEffect(() => {
    if (status !== "ok") return;
    if (!visible) {
      setState((s) => (s.kind === "loading" ? { kind: "idle" } : s));
      return;
    }
    const handle = service.request({ path, width, size, modified, password, page, priority: priority?.() });
    let live = true;
    setState((s) => (s.kind === "ready" ? s : { kind: "loading" }));
    handle.promise.then(
      (url) => live && setState({ kind: "ready", url }),
      (e: ThumbError) => live && !e.cancelled && setState({ kind: "error", message: e.message }),
    );
    return () => {
      live = false;
      handle.cancel();
    };
    // `priority` se lee al pedir, no es una dependencia: no repite la petición.
  }, [path, size, modified, status, width, password, visible, page]);
  if (PROTECTED.has(status)) return { kind: "locked" };
  if (status !== "ok") return { kind: "unavailable" };
  return state;
}

