// @vitest-environment jsdom
// Bloque «Tamaño de página» del panel de reglas: opciones, accesibilidad y el aviso único de «Rellenar».
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "./i18n";
import { clearSizeCache } from "./pageSizes";
import { RulesPanel } from "./RulesPanel";
import { isOn, pickOption } from "./testUi";
import { DEFAULT_SETTINGS as BASE, RULE_SECTIONS, type DocInfo, type Settings } from "./types";

vi.mock("./api", () => ({ api: { pageSizes: vi.fn(async () => [[595.28, 841.89] as [number, number], [612, 792] as [number, number]]) } }));
const S: Settings = { ...BASE, rulesOpen: [...RULE_SECTIONS] };
const on: Settings = { ...S, normalizeSize: true };
const docs: DocInfo[] = [{ path: "C:/in/a.pdf", name: "a.pdf", size: 1, pages: 2, status: "ok", modified: 1 }];
const sw = () => screen.getByRole("switch", { name: "Tamaño de página" });

beforeEach(() => {
  changeLanguage("es");
  clearSizeCache();
});
afterEach(cleanup);

describe("«Tamaño de página» en Extras", () => {
  it("viene apagado: el interruptor tiene nombre y no se ven las opciones", () => {
    render(<RulesPanel s={S} onChange={() => undefined} disabled={false} />);
    expect(isOn(sw())).toBe(false);
    expect(screen.queryByTestId("size-options")).toBeNull();
    expect(screen.getByRole("button", { name: /tamaño de página/i })).toBeTruthy();
  });

  it("se enciende con el teclado (Espacio) y avisa del cambio", async () => {
    const onChange = vi.fn();
    render(<RulesPanel s={S} onChange={onChange} disabled={false} />);
    sw().focus();
    await userEvent.keyboard(" ");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ normalizeSize: true }));
  });

  it("encendido muestra Tamaño, Modo y Orientación con sus opciones y la vista previa con el recuento", async () => {
    render(<RulesPanel s={on} onChange={() => undefined} disabled={false} docs={docs} />);
    const group = screen.getByRole("group", { name: "Tamaño de página" });
    expect(group).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Tamaño" }).textContent).toBe("A4");
    expect(screen.getByRole("combobox", { name: "Modo" }).textContent).toBe("Ajustar (sin recortar)");
    expect(screen.getByRole("combobox", { name: "Orientación" }).textContent).toBe("Respetar la orientación de cada página");
    expect((await screen.findByTestId("size-count")).textContent).toBe("Se ajustarán 1 de 2 páginas.");
  });

  it("ofrece A4, Carta y la primera página; elegir una cambia el ajuste", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RulesPanel s={on} onChange={onChange} disabled={false} />);
    await user.click(screen.getByRole("combobox", { name: "Tamaño" }));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["A4", "Carta", "El de la primera página del lote"]);
    await user.click(screen.getByRole("option", { name: "Carta" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ normalizeTarget: "letter" }));
  });

  it("«Forzar vertical» desactiva respetar la orientación", async () => {
    const onChange = vi.fn();
    render(<RulesPanel s={on} onChange={onChange} disabled={false} />);
    await pickOption(userEvent.setup(), "Orientación", "Forzar vertical");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ normalizeKeepOrientation: false }));
  });

  it("deshabilitado (unión en curso) bloquea el interruptor y los tres desplegables", () => {
    render(<RulesPanel s={on} onChange={() => undefined} disabled />);
    expect((sw() as HTMLButtonElement).disabled).toBe(true);
    for (const name of ["Tamaño", "Modo", "Orientación"]) expect((screen.getByRole("combobox", { name }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("el resumen de Extras plegado la nombra", () => {
    render(<RulesPanel s={{ ...on, rulesOpen: [] }} onChange={() => undefined} disabled={false} />);
    expect(screen.getByText(/tamaño de página: A4 \(ajustar\)/)).toBeTruthy();
  });
});

describe("«Rellenar»: confirmación única", () => {
  it("la primera vez pide confirmar y solo al aceptar cambia el modo y recuerda el aviso", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RulesPanel s={on} onChange={onChange} disabled={false} />);
    await pickOption(user, "Modo", "Rellenar (puede recortar)");
    expect(onChange).not.toHaveBeenCalled();
    expect(await screen.findByRole("alertdialog", { name: "Rellenar puede recortar" })).toBeTruthy();
    expect(screen.getByText("Las páginas que no tengan la misma proporción perderán parte de los bordes en la salida.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Rellenar" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ normalizeMode: "fill", fillAck: true }));
  });

  it("cancelar deja el modo anterior sin cambiar nada", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RulesPanel s={on} onChange={onChange} disabled={false} />);
    await pickOption(user, "Modo", "Rellenar (puede recortar)");
    await user.click(await screen.findByRole("button", { name: "Ahora no" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Modo" }).textContent).toBe("Ajustar (sin recortar)");
  });

  it("Escape también cancela", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RulesPanel s={on} onChange={onChange} disabled={false} />);
    await pickOption(user, "Modo", "Rellenar (puede recortar)");
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("con el aviso ya aceptado cambia de modo sin preguntar, y volver a «Ajustar» tampoco pregunta", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<RulesPanel s={{ ...on, fillAck: true }} onChange={onChange} disabled={false} />);
    await pickOption(user, "Modo", "Rellenar (puede recortar)");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ normalizeMode: "fill" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    rerender(<RulesPanel s={{ ...on, fillAck: false, normalizeMode: "fill" }} onChange={onChange} disabled={false} />);
    await pickOption(user, "Modo", "Ajustar (sin recortar)");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ normalizeMode: "fit" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
