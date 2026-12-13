import React from "react";
import ReactDOM from "react-dom/client";
import { ThemeProvider } from "next-themes";
import App from "./App";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { detectLocale, ensureCatalog, initI18n } from "./i18n";
import { suppressNativeContextMenu } from "./contextMenu/suppressNative";
import "./index.css";

// Antes de pintar: el catálogo `es` va en el paquete; el de otro idioma del sistema se descarga ahora (fragmento local, unos ms),
// así la primera pantalla ya sale en el idioma del sistema (App no pinta hasta cargar los ajustes y entonces aplica el idioma
// elegido, sin destello del equivocado).
const systemLocale = detectLocale(navigator.languages);
await ensureCatalog(systemLocale).catch(() => undefined);
initI18n(systemLocale);

// En producción el clic derecho no abre el menú de WebView2 (Recargar, Inspeccionar…); en desarrollo sí, para poder inspeccionar.
suppressNativeContextMenu();

// Solo en `pnpm dev` y sin Tauri (navegador): puente simulado. Ver src/devDemo.ts.
if (import.meta.env.DEV && !(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__) (await import("./devDemo")).installDevDemo();

function Root() {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <TooltipProvider delayDuration={300}>
        <App />
        <Toaster position="bottom-right" closeButton />
      </TooltipProvider>
    </ThemeProvider>
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
