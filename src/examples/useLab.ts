// Estado del laboratorio (spec §5.1 y §5.3): pestaña activa, datos por pestaña durante la sesión, selección, reproductor y los
// derivados `LabPlan` / `ReplayState`. Cualquier cambio de datos detiene y vuelve al paso 0; cambiar de pestaña también y limpia la selección.
import { useCallback, useEffect, useMemo, useState } from "react";
import { replayTo, type ReplayState } from "./events";
import {
  SCENARIOS, SCENARIO_ORDER, addDoc, applySuggestion, buildLabPlan, defaultData, randomDocs, removeDoc, setCap, setVal, stepCap, stepVal,
  type LabPlan, type ScenarioData, type ScenarioDef, type ScenarioId,
} from "./scenarios";

export type Speed = 0.5 | 1 | 2;
export const SPEEDS: readonly Speed[] = [0.5, 1, 2];
/** Un paso cada 1500 ms a 1×. */
export const STEP_MS = 1500;
const FIRST_SEED = 1;

type DataByTab = Record<ScenarioId, ScenarioData>;
type Edit = (def: ScenarioDef, d: ScenarioData) => ScenarioData;

export interface UseLab {
  tab: ScenarioId;
  def: ScenarioDef;
  /** Datos de la pestaña activa. */
  data: ScenarioData;
  /** Índice (de origen) del documento seleccionado en la cola; `null` sin selección. */
  selected: number | null;
  /** La semilla que usará la PRÓXIMA pulsación de «Aleatorio» (empieza en 1 y sube de 1 en 1). */
  seed: number;
  step: number;
  playing: boolean;
  speed: Speed;
  labPlan: LabPlan;
  replay: ReplayState;
  setTab: (id: ScenarioId) => void;
  select: (i: number) => void;
  stepCap: (dir: 1 | -1) => void;
  setCap: (cap: number) => void;
  stepDoc: (i: number, dir: 1 | -1) => void;
  setDoc: (i: number, v: number) => void;
  addDoc: () => void;
  removeDoc: (i: number) => void;
  random: () => void;
  reset: () => void;
  setLook: (on: boolean) => void;
  suggest: () => void;
  togglePlay: () => void;
  goTo: (step: number) => void;
  next: () => void;
  prev: () => void;
  restart: () => void;
  end: () => void;
  setSpeed: (s: Speed) => void;
}

const initialData = (): DataByTab => Object.fromEntries(SCENARIO_ORDER.map((id) => [id, defaultData(id)])) as DataByTab;
const sameData = (a: ScenarioData, b: ScenarioData): boolean => a.cap === b.cap && a.look === b.look && a.vals.length === b.vals.length && a.vals.every((v, i) => v === b.vals[i]);

/** Reproductor: paso, temporizador (1500 ms / velocidad) y pausa al ocultarse la ventana. Se detiene solo al llegar al final. */
function usePlayer(total: number) {
  const [step, setStep] = useState(0);
  const [on, setOn] = useState(false);
  const [speed, setSpeed] = useState<Speed>(1);
  const playing = on && step < total;
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setStep((s) => Math.min(s + 1, total)), STEP_MS / speed);
    return () => clearInterval(id);
  }, [playing, speed, total]);
  useEffect(() => {
    const hide = () => document.hidden && setOn(false);
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);
  const stopAt = useCallback((n: number) => { setOn(false); setStep(Math.max(0, Math.min(n, total))); }, [total]);
  const togglePlay = useCallback(() => {
    if (playing) return setOn(false);
    if (step >= total) setStep(0);
    setOn(true);
  }, [playing, step, total]);
  return { step, playing, speed, setSpeed, stopAt, togglePlay };
}

/** Datos por pestaña, selección y semilla. `edit` devuelve si algo cambió (para detener y volver al paso 0 solo entonces). */
function useLabData(tab: ScenarioId) {
  const [all, setAll] = useState<DataByTab>(initialData);
  const [selected, setSelected] = useState<number | null>(null);
  const [seed, setSeed] = useState(FIRST_SEED);
  const def = SCENARIOS[tab];
  const data = all[tab];
  const edit = useCallback((fn: Edit, keepSelection = true): boolean => {
    const next = fn(def, data);
    if (sameData(next, data)) return false;
    setAll((cur) => ({ ...cur, [tab]: next }));
    if (!keepSelection) setSelected(null);
    return true;
  }, [def, data, tab]);
  const select = useCallback((i: number) => setSelected((cur) => (cur === i ? null : i)), []);
  const clearSelection = useCallback(() => setSelected(null), []);
  return { def, data, selected, seed, bumpSeed: () => setSeed((s) => s + 1), edit, select, clearSelection };
}

type Lab = ReturnType<typeof useLabData>;
type Player = ReturnType<typeof usePlayer>;

/** Las acciones de edición: cada una detiene la reproducción y vuelve al paso 0 si de verdad cambió algo. */
function useEdits(tab: ScenarioId, lab: Lab, stopAt: Player["stopAt"]) {
  const { edit, seed, bumpSeed } = lab;
  const run = (fn: Edit, keepSelection = true) => { if (edit(fn, keepSelection)) stopAt(0); };
  return {
    stepCap: (dir: 1 | -1) => run((d, x) => stepCap(d, x, dir)),
    setCap: (cap: number) => run((d, x) => setCap(d, x, cap)),
    stepDoc: (i: number, dir: 1 | -1) => run((d, x) => stepVal(d, x, i, dir)),
    setDoc: (i: number, v: number) => run((d, x) => setVal(d, x, i, v)),
    addDoc: () => run(addDoc),
    removeDoc: (i: number) => run((_, x) => removeDoc(x, i), false),
    random: () => { run((d, x) => randomDocs(d, x, seed), false); bumpSeed(); },
    reset: () => run(() => defaultData(tab), false),
    setLook: (on: boolean) => run((_, x) => ({ ...x, look: on })),
    suggest: () => run(applySuggestion),
  };
}

export function useLab(initialTab: ScenarioId = "paginas"): UseLab {
  const [tab, setTabState] = useState<ScenarioId>(initialTab);
  const lab = useLabData(tab);
  const labPlan = useMemo(() => buildLabPlan(tab, lab.data), [tab, lab.data]);
  const events = labPlan.plan.events;
  const player = usePlayer(events.length);
  const replay = useMemo(() => replayTo(events, player.step, labPlan.unit), [events, player.step, labPlan.unit]);
  const edits = useEdits(tab, lab, player.stopAt);
  const { clearSelection } = lab;
  const { stopAt, step } = player;
  const setTab = useCallback((id: ScenarioId) => { setTabState(id); clearSelection(); stopAt(0); }, [clearSelection, stopAt]);
  return {
    tab, def: lab.def, data: lab.data, selected: lab.selected, seed: lab.seed, step, playing: player.playing, speed: player.speed, labPlan, replay,
    setTab, select: lab.select, ...edits,
    togglePlay: player.togglePlay, goTo: stopAt, next: () => stopAt(step + 1), prev: () => stopAt(step - 1),
    restart: () => stopAt(0), end: () => stopAt(events.length), setSpeed: player.setSpeed,
  };
}
