// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LabDocEditor } from "./LabDocEditor";
import { SCENARIOS } from "./scenarios";

vi.mock("@number-flow/react", () => ({ default: ({ value }: { value: number }) => <span>{String(value)}</span> }));

afterEach(cleanup);

const props = { def: SCENARIOS.paginas, vals: [10, 8, 9], onStep: vi.fn(), onRemove: vi.fn() };

describe("LabDocEditor", () => {
  it("sin selección muestra la pista", () => {
    render(<LabDocEditor {...props} index={null} />);
    expect(screen.getByText("Toca un documento de la cola para cambiar su tamaño")).toBeTruthy();
    expect(screen.queryByRole("group")).toBeNull();
  });
  it("con un índice fuera de rango también muestra la pista", () => {
    render(<LabDocEditor {...props} index={7} />);
    expect(screen.getByText("Toca un documento de la cola para cambiar su tamaño")).toBeTruthy();
  });
  it("con selección muestra nombre, valor y los tres botones, que avisan con el índice", () => {
    const onStep = vi.fn();
    const onRemove = vi.fn();
    render(<LabDocEditor {...props} index={1} onStep={onStep} onRemove={onRemove} />);
    expect(screen.getByRole("group", { name: "Documento B" })).toBeTruthy();
    expect(screen.getByText("8")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Menos en el documento B" }));
    fireEvent.click(screen.getByRole("button", { name: "Más en el documento B" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar el documento B" }));
    expect(onStep.mock.calls).toEqual([[1, -1], [1, 1]]);
    expect(onRemove).toHaveBeenCalledWith(1);
  });
  it("respeta los límites: mínimo de un paso, máximo 999 y no se puede quitar el último documento", () => {
    const { rerender } = render(<LabDocEditor {...props} vals={[1]} index={0} />);
    expect((screen.getByRole("button", { name: "Menos en el documento A" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Quitar el documento A" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<LabDocEditor {...props} vals={[999, 3]} index={0} />);
    expect((screen.getByRole("button", { name: "Más en el documento A" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("los botones son de 40 px (size-10) y llevan nombre accesible", () => {
    render(<LabDocEditor {...props} index={0} />);
    for (const b of screen.getAllByRole("button")) {
      expect(b.className).toContain("size-10");
      expect(b.getAttribute("aria-label")).toBeTruthy();
    }
  });
});
