import { createElement, type ComponentProps } from "react";
import { afterEach, vi } from "vitest";
import { changeLanguage, initI18n } from "./i18n";

// Todos los specs parten en español (el producto por defecto); los de i18n piden el idioma explícitamente y aquí se restaura.
initI18n("es");
afterEach(() => changeLanguage("es"));
// «Automático» sigue al idioma del sistema: en las pruebas el sistema está en español (jsdom trae en-US).
if (typeof navigator !== "undefined") {
  Object.defineProperty(navigator, "languages", { configurable: true, get: () => ["es-ES", "es"] });
  Object.defineProperty(navigator, "language", { configurable: true, get: () => "es-ES" });
}

// react-resizable-panels decide por geometría qué hay bajo el puntero; en jsdom todo mide 0 y cada clic acabaría enfocando
// el borde redimensionable. En las pruebas el grupo es un contenedor sin comportamiento de arrastre.
vi.mock("@/components/ui/resizable", () => ({
  ResizablePanelGroup: ({ orientation, children, className }: ComponentProps<"div"> & { orientation?: string }) =>
    createElement("div", { "data-orientation": orientation, className }, children),
  ResizablePanel: ({ children, className }: ComponentProps<"div">) => createElement("div", { className }, children),
  ResizableHandle: () => createElement("div", { role: "separator" }),
}));

// Radix (Select, Tooltip, ToggleGroup…) usa API del navegador que jsdom no trae: se completan con valores neutros.
if (typeof Element !== "undefined") {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
}
if (typeof window !== "undefined") {
  const w = window as unknown as Record<string, unknown>;
  w.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
