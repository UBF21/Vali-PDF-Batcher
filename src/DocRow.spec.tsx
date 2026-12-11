// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocRow, slotAttrs, slotBorder, type Slot } from "./DocRow";
import { resetThumbService } from "./thumbs";
import type { DocInfo } from "./types";

vi.mock("./api", () => ({ api: { thumbnail: vi.fn(async () => new Uint8Array([1]).buffer) } }));

const doc = (status: DocInfo["status"] = "ok"): DocInfo => ({ path: "C:/in/a.pdf", name: "a.pdf", size: 2048, pages: 3, status, modified: 0 });
const base = { doc: doc(), pending: false, duplicate: false, checked: false, password: undefined, onRemove: vi.fn() };

beforeEach(() => {
  resetThumbService();
  URL.createObjectURL = () => "blob:fila";
  URL.revokeObjectURL = () => undefined;
});
afterEach(cleanup);

const list = (ui: React.ReactElement) => render(<ul>{ui}</ul>);

describe("DocRow", () => {
  it("una fila normal muestra nombre, páginas y peso y sus acciones", () => {
    list(<DocRow {...base} onToggle={() => undefined} onPreview={() => undefined} onReveal={() => undefined} />);
    expect(screen.getByText("a.pdf")).toBeTruthy();
    expect(screen.getByText(/3 págs · 2,0 KB/)).toBeTruthy();
    for (const n of ["Seleccionar a.pdf", "Detalles de a.pdf", "Abrir ubicación de a.pdf", "Quitar a.pdf"]) expect(screen.getByLabelText(n)).toBeTruthy();
  });

  it("un pendiente dice por qué no se une y no ofrece subir ni bajar", () => {
    list(<DocRow {...base} doc={doc("cloudOnly")} pending onMove={() => undefined} />);
    expect(screen.getByText(/Solo en la nube · no se unirá/)).toBeTruthy();
    expect(screen.queryByLabelText("Subir a.pdf")).toBeNull();
  });

  it("el teclado actúa sobre la fila enfocada: Supr quita, Espacio marca", () => {
    const onRemove = vi.fn();
    const onToggle = vi.fn();
    list(<DocRow {...base} onRemove={onRemove} onToggle={onToggle} />);
    const row = document.querySelector("[data-row]") as HTMLElement;
    fireEvent.keyDown(row, { key: "Delete" });
    fireEvent.keyDown(row, { key: " " });
    expect(onRemove).toHaveBeenCalledWith("C:/in/a.pdf");
    expect(onToggle).toHaveBeenCalledWith("C:/in/a.pdf");
  });

  it("Inicio y Fin se los queda primero el salto de la lista virtualizada", () => {
    const onJump = vi.fn(() => true);
    list(<DocRow {...base} onJump={onJump} />);
    fireEvent.keyDown(document.querySelector("[data-row]") as HTMLElement, { key: "End" });
    expect(onJump).toHaveBeenCalled();
  });
});

describe("posición en la lista virtualizada", () => {
  const slot: Slot = { index: 4, top: 208, setSize: 501, measure: () => undefined, last: false };
  it("la fila queda absoluta, en su sitio y con su lugar accesible", () => {
    const a = slotAttrs(slot);
    expect(a["data-index"]).toBe(4);
    expect(a["aria-posinset"]).toBe(5);
    expect(a["aria-setsize"]).toBe(501);
    expect(a.style).toMatchObject({ position: "absolute", transform: "translateY(208px)" });
    list(<DocRow {...base} slot={slot} />);
    expect(document.querySelector("[data-row]")?.getAttribute("aria-posinset")).toBe("5");
  });
  it("sin virtualizar no lleva atributos de posición, y solo la última virtualizada se queda sin filete", () => {
    expect(slotAttrs(undefined)).toEqual({});
    expect(slotBorder(undefined)).toBe("");
    expect(slotBorder(slot)).toBe("border-b");
    expect(slotBorder({ ...slot, last: true })).toBe("");
  });
});
