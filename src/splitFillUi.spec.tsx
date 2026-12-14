// @vitest-environment jsdom
// Interfaz del modo dividir y de optimizar relleno: interruptores, diálogo único, campo k, fila de pieza y ganancia.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "./i18n";
import { DocRow } from "./DocRow";
import { RulesPanel } from "./RulesPanel";
import { StatsStrip } from "./StatsStrip";
import { isOn } from "./testUi";
import { resetThumbService } from "./thumbs";
import { DEFAULT_SETTINGS as BASE, RULE_SECTIONS, type DocInfo, type Plan, type Settings } from "./types";

vi.mock("./api", () => ({ api: { thumbnail: vi.fn(async () => new Uint8Array([1]).buffer) } }));
const S: Settings = { ...BASE, rulesOpen: [...RULE_SECTIONS] };
beforeEach(() => {
  changeLanguage("es");
  resetThumbService();
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => undefined;
});
afterEach(cleanup);
const sw = (n: RegExp) => screen.getByRole("switch", { name: n });

describe("dividir: interruptor y confirmación única", () => {
  it("la primera vez pide confirmar y solo al aceptar enciende y recuerda el aviso", async () => {
    const onChange = vi.fn();
    render(<RulesPanel s={S} onChange={onChange} disabled={false} />);
    expect(isOn(sw(/Dividir los documentos/))).toBe(false);
    await userEvent.click(sw(/Dividir los documentos/));
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Activar" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ splitOversized: true, splitAck: true }));
  });
  it("«Ahora no» no cambia nada", async () => {
    const onChange = vi.fn();
    render(<RulesPanel s={S} onChange={onChange} disabled={false} />);
    await userEvent.click(sw(/Dividir los documentos/));
    await userEvent.click(await screen.findByRole("button", { name: "Ahora no" }));
    expect(onChange).not.toHaveBeenCalled();
  });
  it("con el aviso ya aceptado enciende y apaga sin preguntar", async () => {
    const onChange = vi.fn();
    render(<RulesPanel s={{ ...S, splitAck: true }} onChange={onChange} disabled={false} />);
    await userEvent.click(sw(/Dividir los documentos/));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ splitOversized: true }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("optimizar relleno: interruptor y campo", () => {
  it("apagado no muestra el campo; encendido muestra k y acepta 1–20", () => {
    const onChange = vi.fn();
    const { rerender } = render(<RulesPanel s={S} onChange={onChange} disabled={false} />);
    expect(screen.queryByLabelText("Documentos que se miran hacia adelante")).toBeNull();
    rerender(<RulesPanel s={{ ...S, fillOptimize: true }} onChange={onChange} disabled={false} />);
    const k = screen.getByLabelText("Documentos que se miran hacia adelante") as HTMLInputElement;
    expect(k.value).toBe("5");
    fireEvent.change(k, { target: { value: "12" } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ fillLookahead: 12 }));
    fireEvent.change(k, { target: { value: "99" } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ fillLookahead: 20 }));
  });
  it("con orden manual el interruptor queda deshabilitado", () => {
    render(<RulesPanel s={{ ...S, order: "manual", fillOptimize: true }} onChange={() => undefined} disabled={false} />);
    expect((sw(/Optimizar relleno/) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByLabelText("Documentos que se miran hacia adelante")).toBeNull();
  });
  it("sin documentos adelantados dice que el orden ya era el más compacto", () => {
    const stats = { lots: 2, pages: 70, fill: 0.7, estBytes: 1, low: 0, exceeds: 0, advanced: 0 };
    render(<RulesPanel s={{ ...S, fillOptimize: true }} onChange={() => undefined} disabled={false} stats={stats} />);
    expect(screen.getByTestId("fill-no-change")).toBeTruthy();
  });
});

describe("fila de pieza y adelantado", () => {
  const piece: DocInfo = { path: "C:/in/informe.pdf", name: "informe_parte2.pdf", size: 400, pages: 40, status: "ok", modified: 0, piece: { n: 2, total: 3, from: 41, to: 80, originalPages: 120, originalSize: 1200 } };
  const base = { pending: false, duplicate: false, checked: false, password: undefined, onRemove: vi.fn() };
  const row = (ui: React.ReactElement) => render(<ul>{ui}</ul>);
  it("una pieza muestra su rango, usa la clave con rango y quitar dice «documento completo»", () => {
    row(<DocRow {...base} doc={piece} />);
    expect(screen.getByText("Pieza 2/3 · págs 41–80 de 120")).toBeTruthy();
    expect(document.querySelector("[data-row]")!.getAttribute("data-path")).toBe("C:/in/informe.pdf#41-80");
    expect(screen.getByLabelText("Quitar el documento completo informe.pdf")).toBeTruthy();
  });
  it("un adelantado lleva el icono accesible con su posición original, en español e inglés", () => {
    const d: DocInfo = { ...piece, piece: undefined, name: "c.pdf", path: "C:/in/c.pdf" };
    const { unmount } = row(<DocRow {...base} doc={d} advancedFrom={3} />);
    expect(screen.getByRole("img", { name: "Adelantado desde la posición 3" })).toBeTruthy();
    unmount();
    changeLanguage("en");
    row(<DocRow {...base} doc={d} advancedFrom={3} />);
    expect(screen.getByRole("img", { name: "Moved ahead from position 3" })).toBeTruthy();
  });
  it("una fila normal no lleva ni pieza ni flecha", () => {
    row(<DocRow {...base} doc={{ ...piece, piece: undefined }} />);
    expect(document.querySelector("[data-piece]")).toBeNull();
    expect(document.querySelector("[data-advanced]")).toBeNull();
  });
});

describe("ganancia de relleno", () => {
  const plan = (advanced: number): Plan => ({ lots: [{ n: 1, docs: [0], pages: 45, estBytes: 1, exceeds: false }], pending: [], stats: { lots: 1, pages: 45, fill: 0.9, estBytes: 1, low: 0, exceeds: 0, fillBefore: 0.6, advanced } });
  it("muestra «a % → b %» solo si hubo adelantados", () => {
    const { unmount } = render(<StatsStrip plan={plan(2)} maxPages={50} />);
    expect(screen.getByTestId("fill-gain").textContent).toBe("Relleno optimizado: 60 % → 90 %");
    unmount();
    render(<StatsStrip plan={plan(0)} maxPages={50} />);
    expect(screen.queryByTestId("fill-gain")).toBeNull();
  });
});
