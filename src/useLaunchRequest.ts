import { useCallback, useEffect, useRef, useState } from "react";
import i18next from "i18next";
import { toast } from "sonner";
import { api, onLaunchRequest } from "./api";
import type { Phase } from "./hooks";
import { accumulateAdded, decideLaunch, hasContent, ignoredMessage, MAX_LAUNCH_DOCS, mergeLaunch, newPaths, noticeMessages, type LaunchDecision, type LaunchRequest } from "./launch";
import { findProfileByName } from "./profileOps";
import type { Profile } from "./profiles";
import type { Settings } from "./types";

/** Lo que el hook necesita de la app; se lee siempre la versión más reciente (los eventos llegan fuera del ciclo de render). */
export interface LaunchDeps {
  ready: boolean;
  batch: { phase: Phase; paths: string[]; addPaths: (paths: string[]) => Promise<void> };
  settings: Settings;
  patch: (p: Partial<Settings>) => void;
  profiles: Profile[];
  /** Las reglas del panel difieren del perfil activo (cambios sin guardar). */
  rulesModified: boolean;
  applyProfile: (id: string) => void;
  goToBatch: () => void;
}

export interface LaunchState {
  /** Ya se consultó si el arranque traía archivos (la bienvenida espera a saberlo). */
  checked: boolean;
  /** El arranque trajo documentos: la bienvenida de primera vez no se muestra (spec E §3.1; `onboarded` no se marca). */
  startedWithPaths: boolean;
  /** Recibido con una unión en curso o un resultado a la vista: espera a «Añadirlos». */
  queued: LaunchRequest | null;
  addQueued: () => void;
  dismissQueued: () => void;
}

/** Avisos de lo que el motor no aceptó: opciones desconocidas, valores que faltan, destino rechazado y un recuento de rutas ignoradas. */
function announce(req: LaunchRequest) {
  for (const m of noticeMessages(req)) toast.warning(m);
  const ignored = ignoredMessage(req);
  if (ignored) toast.warning(ignored);
}

function applyProfileOption(name: string | null, decision: LaunchDecision["profile"], d: LaunchDeps) {
  if (name === null || decision === "none") return;
  if (decision !== "apply") return void toast.info(i18next.t(decision === "ignoredDocs" ? "launch.profileIgnored" : "launch.profileModified"));
  const found = findProfileByName(d.profiles, name);
  if (!found) return void toast.warning(i18next.t("launch.profileMissing", { name }));
  d.applyProfile(found.id);
  toast.info(i18next.t("launch.profileApplied", { name: found.name }));
}

function applyDestOption(dest: string | null, decision: LaunchDecision["dest"], d: LaunchDeps) {
  if (dest === null || decision === "none") return;
  if (decision === "ignored") return void toast.info(i18next.t("launch.destIgnored"));
  d.patch({ destination: dest });
  toast.info(i18next.t("launch.destSet", { path: dest }));
}

let lastAdded: { count: number; at: number } | null = null;

/** Añade por el mismo camino que arrastrar y soltar. Se expande antes para aplicar el tope y contar cuántos son nuevos. */
async function addLaunchPaths(paths: string[], current: string[], d: LaunchDeps) {
  if (paths.length === 0) return;
  const pdfs = await api.expandPaths(paths, d.settings.includeSubfolders).catch(() => null);
  // Sin PDFs (o si el motor falla al expandir), `addPaths` muestra el motivo en la lista como con cualquier otra entrada.
  if (!pdfs || pdfs.length === 0) return d.batch.addPaths(paths);
  const capped = pdfs.slice(0, MAX_LAUNCH_DOCS);
  if (pdfs.length > capped.length) toast.warning(i18next.t("launch.docsCapped", { max: MAX_LAUNCH_DOCS }));
  const fresh = newPaths(capped, current).length;
  await d.batch.addPaths(capped);
  if (fresh === 0) return void toast.info(i18next.t("launch.nothingNew"));
  // Varias entregas seguidas (un «Abrir con» masivo que llega en tandas) actualizan un único aviso con el total.
  lastAdded = accumulateAdded(lastAdded, fresh, Date.now());
  toast.success(i18next.t("launch.added", { count: lastAdded.count }), { id: "launch-added" });
}

/** Aplica una solicitud a la lista: el perfil antes que el destino (aplicar un perfil reescribe los ajustes completos). */
async function deliver(req: LaunchRequest, d: LaunchDeps) {
  // Tras un resultado, añadir abre un lote nuevo (la lista anterior se descarta): cuenta como lista vacía.
  const fresh = d.batch.phase === "finished" && req.paths.length > 0;
  const current = fresh ? [] : d.batch.paths;
  const decision = decideLaunch(req, { phase: "idle", docCount: current.length, destination: d.settings.destination, rulesModified: d.rulesModified });
  if (req.paths.length > 0) d.goToBatch();
  applyProfileOption(req.profile, decision.profile, d);
  applyDestOption(req.dest, decision.dest, d);
  await addLaunchPaths(req.paths, current, d);
}

/** Escucha `launch-request` y, ya escuchando, recoge lo que trajo el arranque: así no se pierde nada entre una cosa y la otra. */
function listenThenTake(receive: (first: boolean) => Promise<void>): () => void {
  let off: (() => void) | undefined;
  let gone = false;
  // Fuera de la ventana de Tauri (pruebas, navegador) no hay eventos: igualmente se marca como consultado.
  const listening = Promise.resolve()
    .then(() => onLaunchRequest(() => void receive(false)))
    .catch(() => undefined);
  void listening.then((un) => {
    if (gone) return un?.();
    off = un;
    void receive(true);
  });
  return () => {
    gone = true;
    off?.();
  };
}

/** Lo recibido con una unión en curso o un resultado a la vista: espera a «Añadirlos» (o a que se descarte). */
function useQueued(ref: { current: LaunchDeps }) {
  const [queued, setQueued] = useState<LaunchRequest | null>(null);
  const enqueue = useCallback((req: LaunchRequest) => setQueued((q) => mergeLaunch(q, req)), []);
  const addQueued = useCallback(() => {
    if (!queued || ref.current.batch.phase === "running") return;
    setQueued(null);
    void deliver(queued, ref.current);
  }, [queued, ref]);
  const dismissQueued = useCallback(() => setQueued(null), []);
  return { queued, enqueue, addQueued, dismissQueued };
}

/**
 * Archivos recibidos por la línea de órdenes o desde otra ejecución (spec E §3): se añaden a la lista como al soltarlos, nunca
 * inician una unión. Con una unión en curso o un resultado a la vista quedan en espera hasta que la persona pulsa «Añadirlos».
 */
export function useLaunchRequest(deps: LaunchDeps): LaunchState {
  const ref = useRef(deps);
  ref.current = deps;
  const [checked, setChecked] = useState(false);
  const [startedWithPaths, setStartedWithPaths] = useState(false);
  const { queued, enqueue, addQueued, dismissQueued } = useQueued(ref);

  const receive = useCallback(async (first: boolean) => {
    // Sin motor (fuera de Tauri) no hay nada que recoger; aun así se marca como consultado para que la bienvenida pueda mostrarse.
    const req = await Promise.resolve()
      .then(() => api.takeLaunchRequest())
      .catch(() => null);
    if (first) {
      setStartedWithPaths((req?.paths.length ?? 0) > 0);
      setChecked(true);
    }
    if (!req || !hasContent(req)) return;
    announce(req);
    const d = ref.current;
    const decision = decideLaunch(req, { phase: d.batch.phase, docCount: d.batch.paths.length, destination: d.settings.destination, rulesModified: d.rulesModified });
    if (decision.queue) return enqueue(req);
    await deliver(req, d);
  }, [enqueue]);

  useEffect(() => (deps.ready ? listenThenTake(receive) : undefined), [deps.ready, receive]);
  return { checked, startedWithPaths, queued, addQueued, dismissQueued };
}
