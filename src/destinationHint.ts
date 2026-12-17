import { createContext, useContext } from "react";

/**
 * Qué explica la pista bajo la barra de destino (P2): la última carpeta usada, junto a los archivos (un solo origen), la carpeta
 * común que reúne varios orígenes o «elige tú».
 */
export type DestinationHint = "last" | "near" | "common" | "none";

/** La pista vigente (la pone `App` con `useDefaultDestination`); `null` = no hay nada que explicar. */
export const DestinationHintContext = createContext<DestinationHint | null>(null);
export const useDestinationHint = (): DestinationHint | null => useContext(DestinationHintContext);
