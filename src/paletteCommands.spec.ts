import { describe, expect, it, vi } from "vitest";
import { paletteCommands } from "./paletteCommands";

vi.mock("./api", () => ({ pickPdfs: vi.fn(async () => ["C:/in/a.pdf"]), pickFolder: vi.fn(async () => "C:/in") }));

const setup = () => {
  const h = { navigate: vi.fn(), onTheme: vi.fn(), toggleSidebar: vi.fn(), addPaths: vi.fn(), showWelcome: vi.fn() };
  return { h, list: paletteCommands(h) };
};
const find = (list: ReturnType<typeof paletteCommands>, id: string) => list.find((c) => c.id === id)!;

describe("paletteCommands", () => {
  it("incluye navegación con sus atajos, tema, menú, añadir y bienvenida", () => {
    const { list } = setup();
    expect(list.map((c) => c.label)).toEqual([
      "Ir a Lotes",
      "Ir a Ayuda",
      "Ir a Perfiles",
      "Ir a Historial",
      "Ir a Ajustes",
      "Ir a Vigilancia",
      "Tema: Claro",
      "Tema: Oscuro",
      "Tema: Automático",
      "Plegar o expandir el menú lateral",
      "Añadir PDFs…",
      "Añadir una carpeta…",
      "Ver la bienvenida",
    ]);
    expect(list.slice(0, 6).map((c) => c.keys)).toEqual(["Ctrl 1", "Ctrl 2", "Ctrl 3", "Ctrl 4", "Ctrl 5", "Ctrl 6"]);
    expect(find(list, "sidebar").keys).toBe("Ctrl B");
  });

  it("las acciones llaman a lo que corresponde", async () => {
    const { h, list } = setup();
    find(list, "view-history").run();
    expect(h.navigate).toHaveBeenCalledWith("history");
    find(list, "theme-dark").run();
    expect(h.onTheme).toHaveBeenCalledWith("dark");
    find(list, "theme-system").run();
    expect(h.onTheme).toHaveBeenLastCalledWith("system");
    find(list, "sidebar").run();
    expect(h.toggleSidebar).toHaveBeenCalled();
    find(list, "welcome").run();
    expect(h.showWelcome).toHaveBeenCalled();
    find(list, "add-files").run();
    await vi.waitFor(() => expect(h.addPaths).toHaveBeenCalledWith(["C:/in/a.pdf"]));
    find(list, "add-folder").run();
    await vi.waitFor(() => expect(h.addPaths).toHaveBeenCalledWith(["C:/in"]));
  });

  it("con onLanguage ofrece Idioma: Automático / Español / English, y sin él no ofrece ninguno", () => {
    const onLanguage = vi.fn();
    const withLang = paletteCommands({ navigate: vi.fn(), onTheme: vi.fn(), toggleSidebar: vi.fn(), addPaths: vi.fn(), showWelcome: vi.fn(), onLanguage });
    const labels = withLang.filter((c) => c.id.startsWith("language-")).map((c) => c.label);
    expect(labels).toEqual(["Idioma: Automático", "Idioma: Español", "Idioma: English"]);
    find(withLang, "language-en").run();
    expect(onLanguage).toHaveBeenCalledWith("en");
    find(withLang, "language-system").run();
    expect(onLanguage).toHaveBeenLastCalledWith("system");
    expect(setup().list.some((c) => c.id.startsWith("language-"))).toBe(false);
  });

  it("«Revisar duplicados…» solo aparece con onReviewDuplicates y lo ejecuta", () => {
    expect(setup().list.some((c) => c.id === "review-duplicates")).toBe(false);
    const onReviewDuplicates = vi.fn();
    const list = paletteCommands({ navigate: vi.fn(), onTheme: vi.fn(), toggleSidebar: vi.fn(), addPaths: vi.fn(), showWelcome: vi.fn(), onReviewDuplicates });
    const cmd = find(list, "review-duplicates");
    expect(cmd.label).toBe("Revisar duplicados…");
    expect(cmd.keys).toBe("Ctrl Shift D");
    cmd.run();
    expect(onReviewDuplicates).toHaveBeenCalledTimes(1);
  });
});
