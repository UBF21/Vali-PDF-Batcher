// Teclado LOCAL del laboratorio (spec §5.3): qué acción corresponde a una tecla pulsada dentro de su contenedor. Puro, sin React.
export type LabKeyAction = "toggle" | "prev" | "next" | "start" | "end";

export interface LabKeyEvent {
  key: string;
  target: EventTarget | null;
  defaultPrevented: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

const ACTIONS: Record<string, LabKeyAction> = { " ": "toggle", ArrowLeft: "prev", ArrowRight: "next", Home: "start", End: "end" };
/** Controles que ya usan la tecla Espacio: un botón, un interruptor, una pestaña o un campo. */
const OWN_SPACE = "button,a,input,select,textarea,[role=switch],[role=tab],[role=checkbox]";
/** Controles que ya usan las flechas, Inicio y Fin: las pestañas y los campos. */
const OWN_ARROWS = "input,select,textarea,[role=tab],[role=slider]";

const isIn = (target: EventTarget | null, selector: string): boolean => target instanceof Element && target.closest(selector) !== null;

/** La acción de la tecla, o `null` si no es del laboratorio (otra tecla, con modificador, ya gestionada o con el foco en un control que la usa). */
export function labKeyAction(e: LabKeyEvent): LabKeyAction | null {
  const action = ACTIONS[e.key];
  if (!action || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return null;
  return isIn(e.target, action === "toggle" ? OWN_SPACE : OWN_ARROWS) ? null : action;
}
