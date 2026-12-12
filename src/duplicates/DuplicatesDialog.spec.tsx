// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocInfo } from "../types";
import { DuplicatesDialog } from "./DuplicatesDialog";

vi.mock("../DocThumb", () => ({ DocThumb: () => <span data-testid="thumb" /> }));

// jsdom no mide: el cuerpo desplazable da 520 px de alto y cada tarjeta 172.
const realRect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const h = this.hasAttribute("data-index") ? 172 : 520;
    return { x: 0, y: 0, top: 0, left: 0, bottom: h, right: 900, width: 900, height: h, toJSON: () => ({}) };
  };
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return this.hasAttribute("data-index") ? 172 : 520; } });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 900 });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return this.hasAttribute("data-index") ? 172 : 520; } });
});
afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = realRect;
  Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
  Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
});

const d = (path: string, modified: number): DocInfo => ({ path, name: path.split("/").pop()!, size: 2048, pages: 2, status: "ok", modified });
const docs = [d("C:/A/a.pdf", 1_700_000_000), d("C:/B/a.pdf", 1_700_100_000), d("C:/A/b.pdf", 1_700_200_000), d("C:/C/b.pdf", 1_700_050_000), d("C:/D/b.pdf", 1_700_060_000)];
const groups = [
  ["C:/A/a.pdf", "C:/B/a.pdf"],
  ["C:/A/b.pdf", "C:/C/b.pdf", "C:/D/b.pdf"],
];

function mount(over: Partial<React.ComponentProps<typeof DuplicatesDialog>> = {}) {
  const onConfirm = vi.fn();
  const onOpenChange = vi.fn();
  const ui = (p: Partial<React.ComponentProps<typeof DuplicatesDialog>> = {}) => (
    <DuplicatesDialog open onOpenChange={onOpenChange} groups={groups} docs={docs} lotOf={() => 1} passwordFor={() => undefined} onConfirm={onConfirm} {...over} {...p} />
  );
  const r = render(ui());
  return { onConfirm, onOpenChange, rerender: (p: Partial<React.ComponentProps<typeof DuplicatesDialog>>) => r.rerender(ui(p)) };
}
const checked = (group: string) => within(document.querySelector(`[data-dupe-group="${group}"]`)!).getByRole("radio", { checked: true }).getAttribute("aria-label");
const radio = (group: string, folder: string) => within(document.querySelector(`[data-dupe-group="${group}"]`)!).getAllByRole("radio").find((r) => (r.getAttribute("aria-label") ?? "").endsWith(`(${folder})`))!;

describe("DuplicatesDialog", () => {
  it("pinta un grupo por conjunto de copias con un solo radio marcado (el primero) y el resumen", () => {
    mount();
    expect(screen.getByRole("dialog", { name: "Revisar duplicados" })).toBeTruthy();
    expect(document.querySelectorAll("[data-dupe-group]")).toHaveLength(2);
    expect(checked("C:/A/a.pdf")).toBe("a.pdf (C:/A)");
    expect(screen.getByTestId("dupes-summary").textContent).toBe("2 grupos · 5 documentos · se quitarán 3");
    expect(screen.getByRole("button", { name: "Quitar 3 duplicados" })).toBeTruthy();
  });

  it("marcar otro radio cambia lo que se conserva y el resumen", async () => {
    const { onConfirm } = mount();
    await userEvent.click(radio("C:/A/b.pdf", "C:/D"));
    expect(checked("C:/A/b.pdf")).toBe("b.pdf (C:/D)");
    await userEvent.click(screen.getByRole("button", { name: /Quitar 3 duplicados/ }));
    expect(onConfirm).toHaveBeenCalledWith(["C:/B/a.pdf", "C:/A/b.pdf", "C:/C/b.pdf"]);
  });

  it("«Conservar todos» deshabilita el botón principal; confirmar quita solo lo elegido y cierra", async () => {
    const { onConfirm, onOpenChange } = mount();
    await userEvent.click(screen.getByRole("combobox", { name: "Conservar" }));
    await userEvent.click(await screen.findByRole("option", { name: "Conservar todos" }));
    expect((screen.getByRole("button", { name: /Quitar 0 duplicados/ }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole("combobox", { name: "Conservar" }));
    await userEvent.click(await screen.findByRole("option", { name: "El más reciente" }));
    await userEvent.click(screen.getByRole("button", { name: /Quitar 3 duplicados/ }));
    expect(onConfirm).toHaveBeenCalledWith(["C:/A/a.pdf", "C:/C/b.pdf", "C:/D/b.pdf"]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("«Aplicar a todos» con ajustes manuales pide confirmación antes de descartarlos", async () => {
    mount();
    await userEvent.click(radio("C:/A/a.pdf", "C:/B"));
    expect(checked("C:/A/a.pdf")).toBe("a.pdf (C:/B)");
    await userEvent.click(screen.getByRole("button", { name: "Aplicar a todos los grupos" }));
    expect(await screen.findByText("Se perderán tus ajustes por grupo.")).toBeTruthy();
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Aplicar a todos los grupos" }));
    await vi.waitFor(() => expect(checked("C:/A/a.pdf")).toBe("a.pdf (C:/A)"));
  });

  it("Ctrl+Intro confirma y Esc cierra sin cambios", async () => {
    const { onConfirm, onOpenChange } = mount();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Enter", ctrlKey: true });
    expect(onConfirm).toHaveBeenCalledWith(["C:/B/a.pdf", "C:/C/b.pdf", "C:/D/b.pdf"]);
    onOpenChange.mockClear();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("los grupos con más de 6 copias muestran 6 y «Mostrar las N restantes»", async () => {
    const many = Array.from({ length: 9 }, (_, i) => d(`C:/F${i}/x.pdf`, 1000 + i));
    mount({ docs: many, groups: [many.map((x) => x.path)] });
    expect(screen.getAllByRole("radio")).toHaveLength(6);
    await userEvent.click(screen.getByRole("button", { name: "Mostrar las 3 restantes" }));
    expect(screen.getAllByRole("radio")).toHaveLength(9);
  });

  it("marca el más antiguo y el más reciente con texto, no solo con color", () => {
    mount();
    const second = within(document.querySelector('[data-dupe-group="C:/A/b.pdf"]')!);
    expect(second.getByText("más reciente")).toBeTruthy();
    expect(second.getByText("más antiguo")).toBeTruthy();
  });

  it("si desaparece el último grupo con el panel abierto, se cierra", () => {
    const { onOpenChange, rerender } = mount();
    rerender({ groups: [] });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("con más de 30 grupos se virtualiza: no pinta todas las tarjetas", async () => {
    const pairs = Array.from({ length: 80 }, (_, i) => [d(`C:/A/${i}.pdf`, 1), d(`C:/B/${i}.pdf`, 2)]);
    mount({ docs: pairs.flat(), groups: pairs.map((p) => p.map((x) => x.path)) });
    await vi.waitFor(() => expect(document.querySelectorAll("[data-dupe-group]").length).toBeGreaterThan(0));
    const cards = document.querySelectorAll("[data-dupe-group]").length;
    expect(cards).toBeLessThan(20);
    expect(screen.getByTestId("dupes-summary").textContent).toBe("80 grupos · 160 documentos · se quitarán 80");
  });
});
