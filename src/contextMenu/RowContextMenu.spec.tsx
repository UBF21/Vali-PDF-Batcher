// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LotList } from "../LotList";
import type { DocInfo, Plan } from "../types";
import type { MenuAction } from "./menuModel";
import { RowContextMenu } from "./RowContextMenu";

afterEach(cleanup);

const d = (name: string, status: DocInfo["status"] = "ok"): DocInfo => ({ path: `C:/in/${name}`, name, size: 1000, pages: 3, status, modified: 0 });
const docs = [d("a.pdf"), d("b.pdf"), d("c.pdf"), d("p.pdf", "needsPassword")];
const plan: Plan = {
  lots: [
    { n: 1, docs: [0, 1], pages: 6, estBytes: 1, exceeds: false },
    { n: 2, docs: [2], pages: 3, estBytes: 1, exceeds: false },
  ],
  pending: [3],
  stats: { lots: 2, pages: 9, fill: 1, estBytes: 1, low: 0, exceeds: 0 },
};

function mount(over: { selected?: string[]; manualOrder?: boolean; dupes?: string[] } = {}) {
  const perform = vi.fn<(a: MenuAction) => void>();
  const selected = new Set(over.selected ?? []);
  render(
    <RowContextMenu docs={docs} plan={plan} selected={selected} manualOrder={over.manualOrder ?? false} inDuplicateGroup={new Set(over.dupes ?? [])} canPreview perform={perform}>
      <LotList docs={docs} plan={plan} maxPages={null} onRemove={() => undefined} selected={selected} onToggle={() => undefined} />
    </RowContextMenu>,
  );
  return { perform };
}
const row = (name: string) => document.querySelector<HTMLElement>(`[data-row][data-path="C:/in/${name}"]`)!;

describe("RowContextMenu con la lista real", () => {
  it("el clic derecho en un documento abre su menú y elegir una entrada la ejecuta", async () => {
    const { perform } = mount();
    fireEvent.contextMenu(row("a.pdf"), { clientX: 10, clientY: 10 });
    expect(await screen.findByRole("menu")).toBeTruthy();
    await userEvent.click(screen.getByRole("menuitem", { name: /Copiar ruta/ }));
    expect(perform).toHaveBeenCalledWith({ type: "copy", text: "C:/in/a.pdf", what: "path" });
  });

  it("la tecla Menú sobre una fila enfocada abre el mismo menú; Escape lo cierra y el foco vuelve a la fila", async () => {
    mount();
    row("b.pdf").focus();
    fireEvent.keyDown(row("b.pdf"), { key: "ContextMenu" });
    expect(await screen.findByRole("menu")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(row("b.pdf")));
  });

  it("Mayús+F10 también abre el menú", async () => {
    mount();
    row("a.pdf").focus();
    fireEvent.keyDown(row("a.pdf"), { key: "F10", shiftKey: true });
    expect(await screen.findByRole("menu")).toBeTruthy();
  });

  it("el chip de lote abre el menú del lote", async () => {
    mount();
    fireEvent.contextMenu(document.querySelector("[data-lot-cut='1']")!);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: /Seleccionar los 2 documentos/ })).toBeTruthy();
  });

  it("con varios marcados, el clic derecho en uno de ellos ofrece las acciones del conjunto", async () => {
    mount({ selected: ["C:/in/a.pdf", "C:/in/b.pdf"] });
    fireEvent.contextMenu(row("a.pdf"));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: /Quitar 2 seleccionados/ })).toBeTruthy();
    expect(within(menu).queryByRole("menuitem", { name: /Abrir PDF/ })).toBeNull();
  });

  it("un pendiente protegido ofrece introducir la contraseña; el encabezado, la común", async () => {
    mount();
    fireEvent.contextMenu(row("p.pdf"));
    expect(await screen.findByRole("menuitem", { name: /Introducir contraseña/ })).toBeTruthy();
  });

  it("sin orden manual «Mover» sale deshabilitada; con él aparecen Subir y Bajar", async () => {
    mount();
    fireEvent.contextMenu(row("a.pdf"));
    const off = await screen.findByRole("menuitem", { name: /requiere orden manual/ });
    expect(off.getAttribute("aria-disabled")).toBe("true");
    cleanup();
    mount({ manualOrder: true });
    fireEvent.contextMenu(row("b.pdf"));
    expect(await screen.findByRole("menuitem", { name: /^Subir/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /^Bajar/ })).toBeTruthy();
  });

  it("fuera de filas con menú no se abre nada", () => {
    mount();
    fireEvent.contextMenu(document.querySelector("ul")!);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("las filas anuncian que tienen menú", () => {
    mount();
    expect(row("a.pdf").getAttribute("aria-haspopup")).toBe("menu");
    expect(row("a.pdf").getAttribute("aria-keyshortcuts")).toContain("Shift+F10");
  });
});
