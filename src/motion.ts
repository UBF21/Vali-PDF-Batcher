import type { CSSProperties } from "react";

/** Retraso escalonado para la entrada de listas (`animate-rise`); con movimiento reducido el CSS global lo anula. */
export const stagger = (i: number): CSSProperties => ({ animationDelay: `${Math.min(i, 10) * 55}ms` });

/** Duración (ms) de abrir y cerrar un panel plegable; con movimiento reducido el CSS global la deja en ~0. */
export const COLLAPSE_MS = 200;
