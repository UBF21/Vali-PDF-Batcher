import type { CSSProperties } from "react";

/** Retraso escalonado para la entrada de listas (`animate-rise`); con movimiento reducido el CSS global lo anula. */
export const stagger = (i: number): CSSProperties => ({ animationDelay: `${Math.min(i, 10) * 55}ms` });
