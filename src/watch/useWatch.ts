import i18next from "i18next";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import { api } from "../api";
import { describeError } from "../errors";
import type { HistoryEntry } from "../history";
import { notifyWatch } from "../notify";
import type { Profile } from "../profiles";
import type { Settings } from "../types";
import { appRunnerDeps, autoRunActive } from "./runnerDeps";
import type { RunStep, WatchBatchEvent, WatchConfig, WatchStateEvent } from "./types";
import { useWatchEvents } from "./useWatchEvents";
import { processBatch, type FlowCtx } from "./watchFlow";
import { ignoreList, loadWatch, peekWatch, updateWatch, useWatchStore, withProcessed } from "./watchStore";
import { noticeText, reasonText, setupOf, startWatch } from "./watchSession";

export interface WatchOptions {
  /** Los ajustes de la app ya se leyeron (idioma, «incluir subcarpetas» como valor inicial). */
  ready: boolean;
  settings: Settings;
  profiles: Profile[];
  record: (entry: HistoryEntry) => void;
}

/** Estado en vivo de la vigilancia en la sesión. */
interface Live {
  active: boolean;
  state: WatchStateEvent | null;
  step: RunStep | null;
  /** Rechazo al arrancar o motivo de la pausa, ya en una frase. */
  error: string | null;
  /** El perfil usaba orden manual: se une con el natural (G3). */
  orderNotice: boolean;
}
const IDLE: Live = { active: false, state: null, step: null, error: null, orderNotice: false };

/** Llama al motor sin que un fallo (o un doble de pruebas sin respuesta) rompa la interfaz: la vigilancia es accesoria. */
const quietly = (call: () => Promise<unknown> | undefined): Promise<unknown> => Promise.resolve().then(call).catch(() => undefined);

const notifyIfAsked = (body: string) => {
  if (peekWatch().config.notify) void notifyWatch(body);
};

/** Avisos de una pasada: archivos que agotaron sus reintentos o cambiaron durante el análisis. */
function toastAfter(gaveUp: string[], changed: number): void {
  if (gaveUp.length > 0) toast.warning(i18next.t("watch.notice.gaveUp", { count: gaveUp.length }));
  if (changed > 0) toast.info(i18next.t("watch.notice.changed", { count: changed }));
}

/**
 * La carpeta vigilada en la app (spec G): carga `watch.json`, arranca y detiene el sondeo de Rust, une cada conjunto que entrega con el
 * perfil elegido (pipeline sin interfaz), registra, avisa y se pausa ante lo que no se puede resolver sin una persona.
 */
export function useWatch(o: WatchOptions) {
  const store = useWatchStore();
  const [live, setLive] = useState<Live>(IDLE);
  const patch = useCallback((p: Partial<Live>) => setLive((l) => ({ ...l, ...p })), []);
  const opts = useRef(o);
  opts.current = o;
  const stopped = useRef(false);
  const busy = useRef(false);
  const { pause, start, stop } = useControls(opts, stopped, patch);
  const onBatch = useBatchRunner({ opts, stopped, busy, patch, pause });
  useWatchEvents({
    onState: (s) => {
      if (s.phase !== "paused") return patch({ state: s });
      const sentence = reasonText(s);
      notifyIfAsked(sentence);
      void pause(sentence);
    },
    onBatch,
    onNotice: (n) => void toast.warning(noticeText(n)),
  });
  useWatchBoot(o.ready, o.settings.includeSubfolders, start);
  return { ...store, ...live, start, stop, setConfig, takePending, autoRunning: live.step !== null };
}
export type Watch = ReturnType<typeof useWatch>;

/** Arrancar, detener y pausar (detener el sondeo dejando el motivo a la vista). */
function useControls(opts: RefObject<WatchOptions>, stopped: RefObject<boolean>, patch: (p: Partial<Live>) => void) {
  const pause = useCallback(async (sentence: string) => {
    stopped.current = true;
    await quietly(api.watchStop);
    patch({ active: false, step: null, error: sentence });
  }, [stopped, patch]);

  const start = useCallback(async (): Promise<boolean> => {
    stopped.current = false;
    const { settings, profiles } = opts.current;
    const r = await startWatch(peekWatch().config, profiles, settings, ignoreList(peekWatch()));
    if (r.ok) patch({ active: true, state: r.state, error: null, orderNotice: r.manualOrder });
    else patch({ error: r.error });
    return r.ok;
  }, [opts, stopped, patch]);

  const stop = useCallback(async () => {
    stopped.current = true;
    // «Detener» cancela la unión automática solo si la que está en curso es la suya (spec §3.4).
    if (autoRunActive()) await quietly(api.cancelMerge);
    await quietly(api.watchStop);
    patch({ active: false, error: null });
  }, [stopped, patch]);
  return { pause, start, stop };
}

/** Cambia la configuración (se guarda al instante). */
function setConfig(p: Partial<WatchConfig>): void {
  updateWatch((d) => ({ ...d, config: { ...d.config, ...p } }));
}

/** Quita los pendientes de la ficha y los da por resueltos (no se vuelven a tomar). Devuelve sus rutas para cargarlas en un lote. */
function takePending(): string[] {
  const pending = peekWatch().pending;
  updateWatch((d) => ({ ...d, processed: withProcessed(d.processed, pending), pending: [] }));
  return pending.map((p) => p.path);
}

interface RunnerRefs {
  opts: RefObject<WatchOptions>;
  stopped: RefObject<boolean>;
  busy: RefObject<boolean>;
  patch: (p: Partial<Live>) => void;
  pause: (sentence: string) => Promise<void>;
}

/** Une cada conjunto entregado (uno a la vez: Rust no entrega otro hasta el acuse). */
function useBatchRunner({ opts, stopped, busy, patch, pause }: RunnerRefs) {
  return useCallback(
    async (b: WatchBatchEvent) => {
      // Uno a la vez, y nada tras «Detener»: un conjunto que llegó tarde no se une (la vigilancia ya no está activa).
      if (busy.current || stopped.current) return;
      busy.current = true;
      patch({ step: { kind: "preparing" } });
      const { settings, profiles, record } = opts.current;
      const setup = setupOf(peekWatch().config, profiles, settings);
      const result = setup.ok ? await processBatch(b, flowCtx(setup, record, (s) => patch({ step: s }), () => stopped.current)) : { pause: setup.error, gaveUp: [], changed: 0 };
      busy.current = false;
      patch({ step: null });
      // Un aborto de la corrida ya avisó (processBatch); un perfil que ya no sirve se avisa aquí.
      if (!setup.ok) notifyIfAsked(setup.error);
      if (result.pause) await pause(setup.ok ? i18next.t("watch.state.paused", { reason: result.pause }) : result.pause);
      toastAfter(result.gaveUp, result.changed);
    },
    [opts, stopped, busy, patch, pause],
  );
}

function flowCtx(setup: Extract<ReturnType<typeof setupOf>, { ok: true }>, record: WatchOptions["record"], onStep: (s: RunStep) => void, isStopped: () => boolean): FlowCtx {
  return {
    settings: setup.settings,
    profile: setup.profile,
    deps: appRunnerDeps({ onStep, stopped: isStopped }),
    describe: describeError,
    ack: (runId, processed, failed) => api.watchAck(runId, processed, failed),
    record,
    notify: peekWatch().config.notify ? (body) => void notifyWatch(body) : null,
    now: Date.now,
  };
}

/**
 * Al abrir la app: lee `watch.json`, detiene un sondeo que hubiera quedado de una carga anterior de la interfaz y, solo si la persona
 * lo pidió («Reanudar al abrir la aplicación»), vuelve a vigilar.
 */
function useWatchBoot(ready: boolean, recursiveDefault: boolean, start: () => Promise<boolean>): void {
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    void loadWatch(recursiveDefault)
      .then(() => quietly(api.watchStop))
      .then(() => (peekWatch().config.autostart ? start() : false));
  }, [ready, recursiveDefault, start]);
}
