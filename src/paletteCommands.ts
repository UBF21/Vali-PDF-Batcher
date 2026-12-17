import { pickFolder, pickPdfs } from "./api";
import type { PaletteCommand } from "./CommandPalette";
import type { View } from "./Sidebar";
import i18next, { type ParseKeys } from "i18next";
import { LOCALES } from "./i18n/resources";
import type { LanguagePref, ThemeMode } from "./types";

export interface PaletteHandlers {
  navigate: (view: View) => void;
  onTheme: (theme: ThemeMode) => void;
  toggleSidebar: () => void;
  addPaths: (paths: string[]) => void;
  showWelcome: () => void;
  /** Cambia el idioma de la interfaz; si falta, la paleta no ofrece los comandos de idioma. */
  onLanguage?: (pref: LanguagePref) => void;
  /** Abre la revisión de duplicados; si falta (no hay grupos), la paleta no ofrece el comando. */
  onReviewDuplicates?: () => void;
}

const VIEWS = [
  { id: "batch", label: "nav.batch" },
  { id: "docs", label: "nav.docs" },
  { id: "profiles", label: "nav.profiles" },
  { id: "history", label: "nav.history" },
  { id: "settings", label: "nav.settings" },
  { id: "watch", label: "nav.watch" },
] as const satisfies readonly { id: View; label: ParseKeys }[];
const THEMES = [
  { mode: "light", label: "theme.light" },
  { mode: "dark", label: "theme.dark" },
  { mode: "system", label: "theme.system" },
] as const satisfies readonly { mode: ThemeMode; label: ParseKeys }[];

/** Comandos de la paleta (Ctrl K): navegar, tema, menú, añadir PDFs o una carpeta y la bienvenida. */
export function paletteCommands(h: PaletteHandlers): PaletteCommand[] {
  return [
    ...VIEWS.map((v, i) => ({ id: `view-${v.id}`, label: i18next.t("palette.goTo", { view: i18next.t(v.label) }), keys: `Ctrl ${i + 1}`, run: () => h.navigate(v.id) })),
    ...THEMES.map((t) => ({ id: `theme-${t.mode}`, label: i18next.t("palette.theme", { theme: i18next.t(t.label) }), run: () => h.onTheme(t.mode) })),
    { id: "sidebar", label: i18next.t("palette.sidebar"), keys: "Ctrl B", run: h.toggleSidebar },
    {
      id: "add-files",
      label: i18next.t("palette.addFiles"),
      run: () => void pickPdfs().then((files) => files.length > 0 && h.addPaths(files)),
    },
    {
      id: "add-folder",
      label: i18next.t("palette.addFolder"),
      run: () => void pickFolder().then((dir) => dir && h.addPaths([dir])),
    },
    { id: "welcome", label: i18next.t("palette.welcome"), run: h.showWelcome },
    ...(h.onReviewDuplicates ? [{ id: "review-duplicates", label: i18next.t("dupes.cmd"), keys: "Ctrl Shift D", run: h.onReviewDuplicates }] : []),
    ...languageCommands(h),
  ];
}

/** «Idioma: Automático / Español / English», como los comandos de tema. Los nombres de idioma van en su propio idioma. */
function languageCommands(h: PaletteHandlers): PaletteCommand[] {
  const { onLanguage } = h;
  if (!onLanguage) return [];
  const label = (language: string) => i18next.t("settings.language.command", { language });
  return [
    { id: "language-system", label: label(i18next.t("settings.language.system")), run: () => onLanguage("system") },
    ...LOCALES.map((l) => ({ id: `language-${l.code}`, label: label(l.endonym), run: () => onLanguage(l.code) })),
  ];
}
