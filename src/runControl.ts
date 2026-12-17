/** Cuánto se espera el resultado de una cancelación antes de volver a ofrecer el botón. */
export const CANCEL_GRACE_MS = 20_000;

/** Estado de los controles de la unión en curso: lo que la persona pidió y lo que aún espera respuesta del motor. */
export interface RunControlState {
  /** Pausa pedida y aceptada por el motor (el botón dice «Reanudar»). */
  paused: boolean;
  /** Orden de pausa o reanudación en vuelo. */
  pausing: boolean;
  cancelling: boolean;
  /** La cancelación no terminó a tiempo: se vuelve a ofrecer el botón. */
  stalled: boolean;
}

/**
 * Controles de una corrida guardados FUERA del panel de progreso: el panel se desmonta al cambiar de vista y, si guardara la pausa,
 * al volver diría «Pausar» con el motor detenido. Lo aloja `useBatch` (vive lo que la ventana) y se reinicia al empezar cada corrida.
 */
export interface RunControl {
  get: () => RunControlState;
  subscribe: (fn: () => void) => () => void;
  /** Empieza una corrida nueva: sin pausa, sin cancelación y con el reloj a cero. */
  reset: () => void;
  togglePause: (onPause?: (paused: boolean) => Promise<boolean> | boolean | void) => Promise<void>;
  cancel: (onCancel: () => Promise<boolean> | boolean | void) => Promise<void>;
  /**
   * Lo último que dijo el motor sobre su pausa (`Progress.paused`; `undefined` si no lo informa). Con la pausa pedida y confirmada
   * el reloj deja de contar; quien recibe el progreso (`useBatch`) lo anota aunque el panel no esté a la vista.
   */
  noteEngine: (enginePaused: boolean | undefined) => void;
  /** Segundos de unión sin contar el tiempo detenido. */
  elapsedSeconds: () => number;
}

const IDLE: RunControlState = { paused: false, pausing: false, cancelling: false, stalled: false };

interface Clock {
  began: number;
  stoppedMs: number;
  stoppedSince: number | null;
}

/** Segundos de un reloj que descuenta lo que estuvo detenido (también el tramo detenido en curso). */
export function clockSeconds(c: Clock, now: number): number {
  const stopped = c.stoppedMs + (c.stoppedSince === null ? 0 : now - c.stoppedSince);
  return Math.max(0, Math.floor((now - c.began - stopped) / 1000));
}

/** Marca el inicio o el fin de un tramo detenido; repetir la misma marca no cambia nada (el panel la repite al montarse). */
export function markClock(c: Clock, stopped: boolean, now: number): Clock {
  if (stopped && c.stoppedSince === null) return { ...c, stoppedSince: now };
  if (!stopped && c.stoppedSince !== null) return { ...c, stoppedMs: c.stoppedMs + (now - c.stoppedSince), stoppedSince: null };
  return c;
}

/**
 * Crea los controles de una ventana; `now` se inyecta para las pruebas. El reloj arranca en la primera lectura o en `reset`, y solo
 * se consulta la hora cuando algo cambia (anotar lo mismo del motor una y otra vez no la toca).
 */
export function createRunControl(now: () => number = Date.now): RunControl {
  let clock: Clock | null = null;
  let engine: boolean | undefined;
  const started = (): Clock => (clock ??= { began: now(), stoppedMs: 0, stoppedSince: null });
  const remark = (paused: boolean) => {
    const stopped = isStopped(paused, engine);
    if (clock && stopped !== (clock.stoppedSince !== null)) clock = markClock(clock, stopped, now());
  };
  const store = createStore(IDLE, (st) => remark(st.paused));
  const stall = stallGuard(() => store.set({ cancelling: false, stalled: true }));
  return {
    get: store.get,
    subscribe: store.subscribe,
    reset: () => {
      stall.disarm();
      [clock, engine] = [{ began: now(), stoppedMs: 0, stoppedSince: null }, undefined];
      store.set(IDLE);
    },
    togglePause: (onPause) => togglePauseOf(store.get(), store.set, onPause),
    cancel: (onCancel) => cancelWith(store.set, stall.arm, stall.disarm, onCancel),
    noteEngine: (enginePaused) => {
      engine = enginePaused;
      remark(store.get().paused);
    },
    elapsedSeconds: () => clockSeconds(started(), now()),
  };
}

/** Plazo de la cancelación: si el resultado no llega en `CANCEL_GRACE_MS`, se avisa y se vuelve a ofrecer el botón. */
function stallGuard(onStall: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    arm: () => {
      clearTimeout(timer);
      timer = setTimeout(onStall, CANCEL_GRACE_MS);
    },
    disarm: () => clearTimeout(timer),
  };
}

type Setter = (patch: Partial<RunControlState>) => void;

/**
 * ¿La unión está detenida? Solo con la pausa pedida y confirmada por el motor (entre tramos, lotes o documentos); un motor que no
 * informa `paused` (eventos antiguos) se da por detenido en cuanto se acepta la orden.
 */
export function isStopped(paused: boolean, enginePaused: boolean | undefined): boolean {
  return paused && (enginePaused ?? true);
}

/** Almacén mínimo con suscripción (para `useSyncExternalStore`): cada cambio crea un objeto nuevo y avisa a `changed`. */
function createStore(initial: RunControlState, changed: (s: RunControlState) => void) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set: (patch: Partial<RunControlState>) => {
      state = { ...state, ...patch };
      changed(state);
      listeners.forEach((fn) => fn());
    },
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

/** Pide la pausa (o la reanudación); si el motor la rechaza, el estado no cambia. */
async function togglePauseOf(state: RunControlState, set: Setter, onPause?: (paused: boolean) => Promise<boolean> | boolean | void) {
  const next = !state.paused;
  set({ pausing: true });
  const ok = (await onPause?.(next)) !== false;
  set(ok ? { paused: next, pausing: false } : { pausing: false });
}

/** Cancela; si el motor la rechaza se vuelve a ofrecer el botón, y si no llega el resultado a tiempo, también. */
async function cancelWith(set: Setter, armStall: () => void, disarm: () => void, onCancel: () => Promise<boolean> | boolean | void) {
  set({ stalled: false, cancelling: true });
  armStall();
  if ((await onCancel()) !== false) return;
  disarm();
  set({ cancelling: false });
}
