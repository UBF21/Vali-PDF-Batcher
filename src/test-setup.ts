import { createElement, type ComponentProps } from "react";
import { configure } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { changeLanguage, initI18n } from "./i18n";
import { registerCatalog } from "./i18n/catalogs";
import { registerDocsBundle } from "./i18n/docs";
import en from "./locales/en.json";
import enDocs from "./locales/en.docs.json";
import esDocs from "./locales/es.docs.json";

// Todos los specs parten en español (el producto por defecto); los de i18n piden el idioma explícitamente y aquí se restaura.
// Los componentes perezosos (bienvenida, laboratorio de la ayuda) tardan más de 1 s en la primera carga con la máquina ocupada.
configure({ asyncUtilTimeout: 5000 });
initI18n("es");
// El inglés y la ayuda son perezosos en producción; los specs síncronos los tienen precargados (la carga bajo demanda se prueba en i18n/lazy.spec.tsx y docs.spec.tsx).
registerCatalog("en", en);
// La ayuda es perezosa en producción; los specs síncronos la tienen precargada (su carga bajo demanda se prueba en i18n/docs.spec.tsx).
registerDocsBundle("es", esDocs);
registerDocsBundle("en", enDocs);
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
