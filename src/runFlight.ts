/** Vuelos con estela de la escena «uniendo» (referencia 02-animacion-proceso-v2): Web Animations sobre unos pocos nodos efímeros. */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const EASE = "cubic-bezier(.4,0,.2,1)";
const OUT = "cubic-bezier(.16,1,.3,1)";
/** Opacidad de la pieza y de sus tres copias de estela. */
const TRAIL = [1, 0.34, 0.2, 0.1];
/** Vuelos simultáneos máximos: por encima se omiten (la escena sigue el progreso real, no lo encola). */
export const MAX_FLIGHTS = 6;

/** Centro y tamaño de `el` relativos a `root` (una sola lectura de layout por vuelo). */
export function boxIn(el: Element, root: Element): Box {
  const c = root.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return { x: r.left - c.left + r.width / 2, y: r.top - c.top + r.height / 2, w: r.width, h: r.height };
}

export interface FlightOptions {
  /** Clase de la pieza y de la estela. */
  piece: string;
  trail: string;
  w: number;
  h: number;
  from: Box;
  to: Box;
  s0: number;
  s1: number;
  dur: number;
  lift: number;
  rot: number;
  /** Texto de la pieza (pie de la hoja o nombre del cuadernillo). */
  label?: string;
  /** Retraso entre la pieza y cada copia de su estela (26 ms en la referencia, menos con el ritmo acelerado). */
  stagger?: number;
}

/** Lanza la pieza y sus tres copias de estela desde `from` hasta `to`; `live` cuenta los vuelos en curso del contenedor. */
export function flyTrail(overlay: HTMLElement, o: FlightOptions): Promise<void> {
  if (overlay.childElementCount >= MAX_FLIGHTS * TRAIL.length) return Promise.resolve();
  const dx = o.to.x - o.from.x;
  const dy = o.to.y - o.from.y;
  const anims = TRAIL.map((op, g) => {
    const e = document.createElement("span");
    e.className = g ? o.trail : o.piece;
    e.style.width = `${o.w}px`;
    e.style.height = `${o.h}px`;
    e.style.left = `${o.from.x - o.w / 2}px`; // i18n-ignore: expresión de estilo, no texto
    e.style.top = `${o.from.y - o.h / 2}px`; // i18n-ignore: expresión de estilo, no texto
    if (!g && o.label) e.textContent = o.label;
    overlay.appendChild(e);
    const a = e.animate(
      [
        { transform: `translate(0,0) rotate(0) scale(${o.s0})`, opacity: op },
        { transform: `translate(${dx * 0.5}px,${dy * 0.5 - o.lift}px) rotate(${o.rot}deg) scale(${(o.s0 + o.s1) / 2 + 0.08})`, opacity: op, offset: 0.5 }, // i18n-ignore: expresión de estilo, no texto
        { transform: `translate(${dx}px,${dy}px) rotate(0) scale(${o.s1})`, opacity: g ? 0 : 1 },
      ],
      { duration: o.dur, delay: g * (o.stagger ?? 26), easing: EASE, fill: "both" },
    );
    a.onfinish = () => e.remove();
    a.oncancel = () => e.remove();
    return a;
  });
  return anims[0].finished.then(
    () => undefined,
    () => undefined,
  );
}

/** Onda que se expande desde `c` (llegada de una hoja, sellado de un lote). */
export function ripple(overlay: HTMLElement, cls: string, c: Box, size: number, dur: number, from: number, to: number) {
  const e = document.createElement("span");
  e.className = cls;
  e.style.cssText = `left:${c.x - size / 2}px;top:${c.y - size / 2}px;width:${size}px;height:${size}px`;
  overlay.appendChild(e);
  const a = e.animate([{ opacity: 0.7, transform: `scale(${from})` }, { opacity: 0, transform: `scale(${to})` }], { duration: dur, easing: OUT });
  a.onfinish = () => e.remove();
  a.oncancel = () => e.remove();
}
