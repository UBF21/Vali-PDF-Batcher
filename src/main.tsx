import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useSystemTheme } from "./theme";
import "./index.css";

function Root() {
  useSystemTheme();
  return (
    <TooltipProvider delayDuration={300}>
      <App />
      <Toaster position="bottom-right" closeButton />
    </TooltipProvider>
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
