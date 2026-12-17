// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocRow, sameRowProps, sameSlot, slotAttrs, slotBorder, type Slot } from "./DocRow";
import { formatPages } from "./format";
import { resetThumbService } from "./thumbs";
import type { DocInfo } from "./types";

vi.mock("./api", () => ({ api: { thumbnail: vi.fn(async () => new Uint8Array([1]).buffer) } }));
// Se espía (sin cambiar lo que hace) para contar cuántas veces se renderiza la fila.
vi.mock("./format", async (orig) => {
  const m = await orig<typeof import("./format")>();
  return { ...m, formatPages: vi.fn(m.formatPages) };
});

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

  it("con las asas de arrastre, una fila de lote muestra la suya (y la levantada se atenúa); un pendiente no", () => {
    const drag = { onPointerDown: vi.fn(), onKeyDown: vi.fn() };
    list(<DocRow {...base} drag={drag} />);
    const handle = screen.getByLabelText("Arrastrar para reordenar «a.pdf»");
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1 });
    expect(drag.onPointerDown).toHaveBeenCalledWith(expect.anything(), "C:/in/a.pdf");
    fireEvent.keyDown(handle, { key: " " });
    expect(drag.onKeyDown).toHaveBeenCalledWith(expect.anything(), "C:/in/a.pdf");
    expect(document.querySelector("[data-row]")?.hasAttribute("data-lifted")).toBe(false);
    cleanup();
    list(<DocRow {...base} drag={drag} lifted />);
    expect(document.querySelector("[data-row]")?.hasAttribute("data-lifted")).toBe(true);
    cleanup();
    list(<DocRow {...base} doc={doc("cloudOnly")} pending drag={drag} />);
    expect(screen.queryByLabelText(/Arrastrar para reordenar/)).toBeNull();
  });

  it("memo: un Slot nuevo con los mismos campos no vuelve a renderizar la fila; otro lugar o cualquier otra propiedad, sí", () => {
    const props = { ...base, slot };
    expect(sameSlot(slot, { ...slot })).toBe(true);
    expect(sameSlot(undefined, undefined)).toBe(true);
    expect(sameRowProps(props, { ...props, slot: { ...slot } })).toBe(true);
    for (const s of [{ ...slot, top: 260 }, { ...slot, index: 5 }, { ...slot, last: true }, { ...slot, setSize: 9 }, { ...slot, measure: () => undefined }, undefined]) {
      expect(sameRowProps(props, { ...props, slot: s })).toBe(false);
    }
    expect(sameRowProps(props, { ...props, lifted: true })).toBe(false);
    expect(sameRowProps(props, { ...props, doc: doc() })).toBe(false);
    expect(sameRowProps({ ...base }, { ...base, onToggle: vi.fn() })).toBe(false);
  });

  it("la lista vuelve a pintarse con Slots nuevos y la fila no se renderiza de nuevo", () => {
    const { rerender } = list(<DocRow {...base} slot={slot} />);
    const renders = vi.mocked(formatPages).mock.calls.length;
    rerender(<ul><DocRow {...base} slot={{ ...slot }} /></ul>);
    expect(vi.mocked(formatPages).mock.calls.length).toBe(renders);
    rerender(<ul><DocRow {...base} slot={{ ...slot, top: 260 }} /></ul>);
    expect(vi.mocked(formatPages).mock.calls.length).toBe(renders + 1);
    expect((document.querySelector("[data-row]") as HTMLElement).style.transform).toBe("translateY(260px)");
  });

  it("el espacio dentro del asa no marca la fila (el teclado del asa es del arrastre)", () => {
    const onToggle = vi.fn();
    list(<DocRow {...base} onToggle={onToggle} drag={{ onPointerDown: vi.fn(), onKeyDown: vi.fn() }} />);
    fireEvent.keyDown(screen.getByLabelText("Arrastrar para reordenar «a.pdf»"), { key: " " });
    expect(onToggle).not.toHaveBeenCalled();
  });
});
