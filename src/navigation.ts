import type { ShortcutMap } from "./shortcuts";
import type { View } from "./Sidebar";

const ORDER: View[] = ["batch", "docs", "profiles", "history", "settings", "watch"];

/** Ctrl+1 a Ctrl+6: saltan entre las secciones (Ajustes sigue en Ctrl+5; la Vigilancia, la más nueva, en Ctrl+6). */
export function shortcutsFor(navigate: (view: View) => void): ShortcutMap {
  return Object.fromEntries(ORDER.map((view, i) => [`ctrl+${i + 1}`, () => navigate(view)]));
}
