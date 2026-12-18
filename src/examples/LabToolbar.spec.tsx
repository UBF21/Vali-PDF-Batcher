// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LabToolbar, type LabToolbarProps } from "./LabToolbar";
import { SCENARIOS, defaultData, type ScenarioId } from "./scenarios";

vi.mock("@number-flow/react", () => ({ default: ({ value }: { value: number }) => <span>{String(value)}</span> }));

afterEach(cleanup);

function setup(id: ScenarioId = "paginas", extra: Partial<LabToolbarProps> = {}) {
  const fns = { onStepCap: vi.fn(), onSetCap: vi.fn(), onLook: vi.fn(), onStepDoc: vi.fn(), onRemoveDoc: vi.fn(), onAdd: vi.fn(), onRandom: vi.fn(), onReset: vi.fn() };
  const props: LabToolbarProps = { def: SCENARIOS[id], data: defaultData(id), selected: null, seed: 3, ...fns, ...extra };
  render(<LabToolbar {...props} />);
  return fns;
}

describe("LabToolbar: tope", () => {
  it("muestra el tope, sus atajos y marca el atajo igual al tope", () => {
    setup();
    expect(screen.getByRole("group", { name: "Tope de páginas" })).toBeTruthy();
    expect(screen.getByText("25")).toBeTruthy();
    expect(screen.getByRole("button", { name: "25 pág." }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "15 pág." }).getAttribute("aria-pressed")).toBe("false");
  });
  it("− y + avisan con la dirección y los atajos con su valor", () => {
    const f = setup();
    fireEvent.click(screen.getByRole("button", { name: "Bajar el tope" }));
    fireEvent.click(screen.getByRole("button", { name: "Subir el tope" }));
    fireEvent.click(screen.getByRole("button", { name: "50 pág." }));
    expect(f.onStepCap.mock.calls).toEqual([[-1], [1]]);
    expect(f.onSetCap).toHaveBeenCalledWith(50);
  });
  it("el − se desactiva en el mínimo (2 pasos) y el + en 999", () => {
    const data = { ...defaultData("paginas"), cap: 10 };
    setup("paginas", { data });
    expect((screen.getByRole("button", { name: "Bajar el tope" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    setup("paginas", { data: { ...data, cap: 999 } });
    expect((screen.getByRole("button", { name: "Subir el tope" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("en «Por peso» usa el título y los atajos en MB", () => {
    setup("peso");
    expect(screen.getByRole("group", { name: "Tope de peso" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "24 MB" })).toBeTruthy();
  });
});

describe("LabToolbar: interruptor y acciones", () => {
  it("el interruptor «Adelantar» solo existe en esa pestaña y avisa del cambio", () => {
    setup("paginas");
    expect(screen.queryByRole("switch")).toBeNull();
    cleanup();
    const f = setup("adelantar");
    const sw = screen.getByRole("switch", { name: "Adelantar documentos" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(sw);
    expect(f.onLook).toHaveBeenCalledWith(false);
  });
  it("«Añadir», «Aleatorio» (con su semilla) y «Restablecer» avisan", () => {
    const f = setup();
    fireEvent.click(screen.getByRole("button", { name: "Añadir" }));
    fireEvent.click(screen.getByRole("button", { name: /Aleatorio/ }));
    fireEvent.click(screen.getByRole("button", { name: "Restablecer" }));
    expect(screen.getByText("semilla 3")).toBeTruthy();
    expect([f.onAdd, f.onRandom, f.onReset].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
  });
  it("«Añadir» se desactiva con 8 documentos", () => {
    setup("paginas", { data: { ...defaultData("paginas"), vals: [1, 2, 3, 4, 5, 6, 7, 8] } });
    expect((screen.getByRole("button", { name: "Añadir" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("LabToolbar: documento seleccionado", () => {
  it("sin selección muestra la pista y con selección el editor (con «Quitar»)", () => {
    setup();
    expect(screen.getByText("Toca un documento de la cola para cambiar su tamaño")).toBeTruthy();
    cleanup();
    const f = setup("paginas", { selected: 2 });
    fireEvent.click(screen.getByRole("button", { name: "Más en el documento C" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar el documento C" }));
    expect(f.onStepDoc).toHaveBeenCalledWith(2, 1);
    expect(f.onRemoveDoc).toHaveBeenCalledWith(2);
  });
  it("todos los controles miden al menos 40 px (h-10 / size-10) y la barra hace wrap", () => {
    setup("adelantar", { selected: 0 });
    for (const b of screen.getAllByRole("button")) expect(b.className).toMatch(/\b(h-10|size-10)\b/);
    expect(screen.getByRole("group", { name: "Tope de páginas" }).parentElement?.className).toContain("flex-wrap");
  });
});
