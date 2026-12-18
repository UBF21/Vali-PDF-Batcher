// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ExamplesLab } from "./ExamplesLab";

vi.mock("@number-flow/react", () => ({ default: ({ value }: { value: number }) => <span>{String(value)}</span> }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

const lab = () => screen.getByRole("region", { name: /Laboratorio de ejemplos de lotes/ });
const press = (key: string, target: Element = lab()) => fireEvent.keyDown(target, { key });

describe("ExamplesLab: composición", () => {
  it("es una tarjeta enfocable con las secciones de la spec en su orden", () => {
    render(<ExamplesLab />);
    expect(lab().tabIndex).toBe(0);
    for (const c of ["rounded-xl", "border", "bg-card", "p-4", "gap-4"]) expect(lab().className).toContain(c);
    const marks = [
      screen.getByRole("tablist", { name: "Escenarios" }),
      screen.getByText("La regla."),
      screen.getByRole("group", { name: "Tope de páginas" }),
      screen.getByRole("group", { name: "Escenario: cola de documentos y lotes" }),
      screen.getByRole("button", { name: "Reproducir" }),
      screen.getByRole("status"),
      screen.getByText("Relleno"),
    ];
    marks.slice(1).forEach((el, i) => expect(marks[i]!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy());
  });
  it("empieza en el paso 0 con la invitación, sin resultado, y el resumen del escenario", () => {
    render(<ExamplesLab />);
    expect(screen.getByRole("status").textContent).toContain("Pulsa Reproducir");
    expect(screen.queryByText(/^Resultado:/)).toBeNull();
    expect(screen.getByText("el resto no tiene por qué llegar al tope")).toBeTruthy();
  });
  it("cambiar de pestaña cambia la regla y la barra de controles", async () => {
    render(<ExamplesLab />);
    await userEvent.click(screen.getByRole("tab", { name: "Por peso" }));
    expect(screen.getByText(/^Igual que por páginas, pero con MB/)).toBeTruthy();
    expect(screen.getByRole("group", { name: "Tope de peso" })).toBeTruthy();
  });
  it("en «Adelantar» la cuarta tarjeta es «Mejora» y existe el interruptor", async () => {
    render(<ExamplesLab />);
    await userEvent.click(screen.getByRole("tab", { name: "Adelantar" }));
    expect(screen.getByText("Mejora")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Adelantar documentos" })).toBeTruthy();
  });
  it("tocar un documento lo selecciona y muestra su editor", async () => {
    render(<ExamplesLab />);
    await userEvent.click(screen.getByRole("button", { name: "Documento B, 8 páginas" }));
    expect(screen.getByRole("group", { name: "Documento B" })).toBeTruthy();
  });
});

describe("ExamplesLab: teclado local", () => {
  it("Espacio reproduce y pausa", () => {
    render(<ExamplesLab />);
    press(" ");
    expect(screen.getByRole("button", { name: "Pausar" })).toBeTruthy();
    press(" ");
    expect(screen.getByRole("button", { name: "Reproducir" })).toBeTruthy();
  });
  it("→ y ← avanzan y retroceden un paso; Fin y Inicio saltan al final y al principio", () => {
    render(<ExamplesLab />);
    press("ArrowRight");
    expect(screen.getByRole("status").textContent).toContain("Paso 1 /");
    press("ArrowLeft");
    expect(screen.getByRole("status").textContent).toContain("Paso 0 /");
    press("End");
    expect(screen.getByText(/^Resultado: \d+ archivos?$/)).toBeTruthy();
    press("Home");
    expect(screen.queryByText(/^Resultado:/)).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Paso 0 /");
  });
  it("Espacio no actúa con el foco en un botón; las flechas sí", () => {
    render(<ExamplesLab />);
    const forward = screen.getByRole("button", { name: "Paso adelante" });
    press(" ", forward);
    expect(screen.getByRole("button", { name: "Reproducir" })).toBeTruthy();
    press("ArrowRight", forward);
    expect(screen.getByRole("status").textContent).toContain("Paso 1 /");
  });
  it("Espacio no actúa con el foco en el interruptor «Adelantar»", async () => {
    render(<ExamplesLab />);
    await userEvent.click(screen.getByRole("tab", { name: "Adelantar" }));
    press(" ", screen.getByRole("switch", { name: "Adelantar documentos" }));
    expect(screen.getByRole("button", { name: "Reproducir" })).toBeTruthy();
  });
  it("las teclas gestionadas no llegan a los atajos globales (window) y las demás sí", () => {
    const onWindow = vi.fn();
    window.addEventListener("keydown", onWindow);
    render(<ExamplesLab />);
    press(" ");
    press("ArrowRight");
    expect(onWindow).not.toHaveBeenCalled();
    press("k");
    expect(onWindow).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", onWindow);
  });
});
