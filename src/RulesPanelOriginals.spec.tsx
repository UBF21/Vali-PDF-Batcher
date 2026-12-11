// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickFolder } from "./api";
import { isOn, pickOption } from "./testUi";
import { RulesPanel } from "./RulesPanel";
import { DEFAULT_SETTINGS as BASE_SETTINGS, RULE_SECTIONS, type Settings } from "./types";

/** Todas las secciones abiertas: estas pruebas ejercitan cada regla. */
const DEFAULT_SETTINGS = { ...BASE_SETTINGS, rulesOpen: [...RULE_SECTIONS] };

vi.mock("./api", () => ({ pickFolder: vi.fn() }));

const setup = (s: Settings = DEFAULT_SETTINGS, disabled = false) => {
  const onChange = vi.fn();
  render(<RulesPanel s={s} onChange={onChange} disabled={disabled} />);
  return onChange;
};

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe("RulesPanel · originales (interacción)", () => {
  it("elegir «Moverlos» cambia solo la opción de originales", async () => {
    const onChange = setup();
    await pickOption(userEvent.setup(), "Qué hacer con los originales", "Moverlos a una carpeta");
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_SETTINGS, originals: "move" });
  });
  it("elegir carpeta de originales usa el selector de carpetas", async () => {
    vi.mocked(pickFolder).mockResolvedValue("D:/Originales");
    const onChange = setup({ ...DEFAULT_SETTINGS, originals: "copy" });
    await userEvent.click(screen.getByRole("button", { name: /Carpeta de originales/ }));
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_SETTINGS, originals: "copy", originalsDir: "D:/Originales" });
  });
  it("si se cancela el selector no cambia nada", async () => {
    vi.mocked(pickFolder).mockResolvedValue(null);
    const onChange = setup({ ...DEFAULT_SETTINGS, originals: "copy" });
    await userEvent.click(screen.getByRole("button", { name: /Carpeta de originales/ }));
    expect(onChange).not.toHaveBeenCalled();
  });
  it("«Usar la predeterminada» vacía la carpeta propia", async () => {
    const onChange = setup({ ...DEFAULT_SETTINGS, originals: "move", originalsDir: "D:/X" });
    await userEvent.click(screen.getByRole("button", { name: "Usar la carpeta predeterminada" }));
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_SETTINGS, originals: "move", originalsDir: "" });
  });
  it("sin carpeta propia no ofrece «Usar la predeterminada»", () => {
    setup({ ...DEFAULT_SETTINGS, originals: "move" });
    expect(screen.queryByRole("button", { name: "Usar la carpeta predeterminada" })).toBeNull();
  });
  it("la casilla de marcadores alterna la opción", async () => {
    const onChange = setup();
    await userEvent.click(screen.getByRole("switch", { name: /Añadir marcadores por documento/ }));
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_SETTINGS, bookmarks: false });
  });
  it("durante la unión todo queda deshabilitado", () => {
    setup({ ...DEFAULT_SETTINGS, originals: "move" }, true);
    expect((screen.getByRole("combobox", { name: "Qué hacer con los originales" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Carpeta de originales/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("switch", { name: /Añadir marcadores/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("RulesPanel · resumen, metadatos y hoja índice (lote B2)", () => {
  const boxes = [
    ["Guardar también un resumen de la corrida", "summary"],
    ["Añadir nombre del lote y fecha como metadatos del PDF", "lotMetadata"],
    ["Añadir hoja índice al inicio de cada lote", "indexSheet"],
  ] as const;
  it.each(boxes)("«%s» viene desactivada y al marcarla cambia solo %s", async (label, key) => {
    const onChange = setup();
    const box = screen.getByRole("switch", { name: new RegExp(label) });
    expect(isOn(box)).toBe(false);
    await userEvent.click(box);
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_SETTINGS, [key]: true });
  });
  it.each(boxes)("«%s» aparece marcada cuando el ajuste está activo", (label, key) => {
    setup({ ...DEFAULT_SETTINGS, [key]: true });
    expect(isOn(screen.getByRole("switch", { name: new RegExp(label) }))).toBe(true);
  });
  it("durante la unión quedan deshabilitadas", () => {
    setup(DEFAULT_SETTINGS, true);
    for (const [label] of boxes) expect((screen.getByRole("switch", { name: new RegExp(label) }) as HTMLButtonElement).disabled).toBe(true);
  });
});
