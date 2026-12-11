import { pickFolder, pickPdfs } from "./api";
import type { PaletteCommand } from "./CommandPalette";
import type { View } from "./Sidebar";
import type { ThemeMode } from "./types";

export interface PaletteHandlers {
  navigate: (view: View) => void;
  onTheme: (theme: ThemeMode) => void;
  toggleSidebar: () => void;
  addPaths: (paths: string[]) => void;
  showWelcome: () => void;
}

const VIEWS: { id: View; label: string }[] = [
  { id: "batch", label: "Lotes" },
  { id: "docs", label: "Ayuda" },
  { id: "profiles", label: "Perfiles" },
  { id: "history", label: "Historial" },
  { id: "settings", label: "Ajustes" },
];
const THEMES: { mode: ThemeMode; label: string }[] = [
  { mode: "light", label: "Claro" },
  { mode: "dark", label: "Oscuro" },
  { mode: "system", label: "Automático" },
];

/** Comandos de la paleta (Ctrl K): navegar, tema, menú, añadir PDFs o una carpeta y la bienvenida. */
export function paletteCommands(h: PaletteHandlers): PaletteCommand[] {
  return [
    ...VIEWS.map((v, i) => ({ id: `view-${v.id}`, label: `Ir a ${v.label}`, keys: `Ctrl ${i + 1}`, run: () => h.navigate(v.id) })),
    ...THEMES.map((t) => ({ id: `theme-${t.mode}`, label: `Tema: ${t.label}`, run: () => h.onTheme(t.mode) })),
    { id: "sidebar", label: "Plegar o expandir el menú lateral", keys: "Ctrl B", run: h.toggleSidebar },
    {
      id: "add-files",
      label: "Añadir PDFs…",
      run: () => void pickPdfs().then((files) => files.length > 0 && h.addPaths(files)),
    },
    {
      id: "add-folder",
      label: "Añadir una carpeta…",
      run: () => void pickFolder().then((dir) => dir && h.addPaths([dir])),
    },
    { id: "welcome", label: "Ver la bienvenida", run: h.showWelcome },
  ];
}
