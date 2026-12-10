// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, pickSavePath } from "./api";
import { ResultBanner } from "./ResultBanner";
import type { Finished, LeftOut, LotResult } from "./types";

vi.mock("./api", () => ({
  api: { exportText: vi.fn(), openPath: vi.fn() },
  pickSavePath: vi.fn(),
}));

const lot = (n: number, status: LotResult["status"], error: string | null = null): LotResult => ({
  n,
  file: status === "sealed" ? `Lote_00${n}.pdf` : null,
  pages: 10,
  bytes: 1000,
  status,
  error,
});
const fin = (over: Partial<Finished>): Finished => ({ results: [], cancelled: false, error: null, ...over });

const show = (f: Finished, onNew = () => undefined) => render(<ResultBanner finished={f} dest="C:/out" onNew={onNew} />);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.exportText).mockResolvedValue(undefined);
  vi.mocked(api.openPath).mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("ResultBanner: estados", () => {
  it("éxito", () => {
    show(fin({ results: [lot(1, "sealed"), lot(2, "sealed")] }));
    expect(screen.getByRole("heading", { name: "Todo unido correctamente" })).toBeTruthy();
    expect(screen.getByText(/2 lotes sellados/)).toBeTruthy();
  });
  it("avisos: algún lote falló y muestra el motivo del primero", () => {
    show(fin({ results: [lot(1, "sealed"), lot(2, "failed", "Disco lleno")] }));
    expect(screen.getByRole("heading", { name: "Unión terminada con avisos" })).toBeTruthy();
    expect(screen.getByText("Lote 2: Disco lleno")).toBeTruthy();
    expect(screen.getByText(/1 falló/)).toBeTruthy();
  });
  it("error interno: muestra el error y cuántos lotes se sellaron antes", () => {
    show(fin({ results: [lot(1, "sealed")], error: "Se perdió el motor." }));
    expect(screen.getByRole("heading", { name: "La unión no se pudo completar" })).toBeTruthy();
    expect(screen.getByText("Se perdió el motor.")).toBeTruthy();
    expect(screen.getByText(/Antes del fallo se sellaron 1 lote\./)).toBeTruthy();
  });
  it("todos los lotes fallidos se presenta como error, no como éxito", () => {
    show(fin({ results: [lot(1, "failed", "x")] }));
    expect(screen.getByRole("heading", { name: "La unión no se pudo completar" })).toBeTruthy();
  });
  it("cancelado", () => {
    show(fin({ cancelled: true, results: [lot(1, "sealed")] }));
    expect(screen.getByRole("heading", { name: "Unión cancelada" })).toBeTruthy();
  });
  it("vacío: sin lotes no ofrece reporte ni resumen", () => {
    show(fin({}));
    expect(screen.getByRole("heading", { name: "No se creó ningún lote" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reporte" })).toBeNull();
    expect(screen.queryByText(/lotes? sellados?/)).toBeNull();
  });
});

describe("ResultBanner: acciones", () => {
  it("Reporte guarda el CSV con el estado y los motivos de cada lote", async () => {
    vi.mocked(pickSavePath).mockResolvedValue("C:/out/Reporte.csv");
    show(fin({ results: [lot(1, "sealed"), lot(2, "failed", "Disco lleno")] }));
    await userEvent.click(screen.getByRole("button", { name: "Reporte" }));
    await waitFor(() => expect(api.exportText).toHaveBeenCalledTimes(1));
    const [path, csv] = vi.mocked(api.exportText).mock.calls[0];
    expect(path).toBe("C:/out/Reporte.csv");
    expect(csv).toContain("Lote_001.pdf");
    expect(csv).toContain("Sellado");
    expect(csv).toContain("Falló");
    expect(csv).toContain("Disco lleno");
  });
  it("si se cancela el diálogo de guardado no escribe nada ni avisa", async () => {
    vi.mocked(pickSavePath).mockResolvedValue(null);
    show(fin({ results: [lot(1, "sealed")] }));
    await userEvent.click(screen.getByRole("button", { name: "Reporte" }));
    await waitFor(() => expect(pickSavePath).toHaveBeenCalled());
    expect(api.exportText).not.toHaveBeenCalled();
    expect(screen.queryByText("No se pudo guardar el reporte.")).toBeNull();
  });
  it("si exportar falla lo dice", async () => {
    vi.mocked(pickSavePath).mockResolvedValue("C:/out/R.csv");
    vi.mocked(api.exportText).mockRejectedValue(new Error("denegado"));
    show(fin({ results: [lot(1, "sealed")] }));
    await userEvent.click(screen.getByRole("button", { name: "Reporte" }));
    expect(await screen.findByText("No se pudo guardar el reporte.")).toBeTruthy();
  });
  it("Abrir carpeta abre el destino y avisa si falla", async () => {
    vi.mocked(api.openPath).mockRejectedValueOnce(new Error("x"));
    show(fin({ results: [lot(1, "sealed")] }));
    await userEvent.click(screen.getByRole("button", { name: /Abrir carpeta/ }));
    expect(api.openPath).toHaveBeenCalledWith("C:/out");
    expect(await screen.findByText("No se pudo abrir la carpeta.")).toBeTruthy();
  });
  it("Nuevo lote llama a onNew", async () => {
    const onNew = vi.fn();
    show(fin({ results: [lot(1, "sealed")] }), onNew);
    await userEvent.click(screen.getByRole("button", { name: "Nuevo lote" }));
    expect(onNew).toHaveBeenCalledTimes(1);
  });
});

describe("ResultBanner: pendientes que quedaron fuera", () => {
  const left: LeftOut[] = [
    { path: "C:/in/clave.pdf", name: "clave.pdf", status: "needsPassword" },
    { path: "C:/in/roto.pdf", name: "roto.pdf", status: "corrupt" },
  ];
  const withLeft = (onRetry = () => undefined, f = fin({ results: [lot(1, "sealed")] })) =>
    render(<ResultBanner finished={f} dest="C:/out" onNew={() => undefined} leftOut={left} onRetryPending={onRetry} />);

  it("no dice «Todo unido correctamente»: es «Unión terminada con avisos» y lista cuáles y por qué", () => {
    withLeft();
    expect(screen.getByRole("heading", { name: "Unión terminada con avisos" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Todo unido correctamente" })).toBeNull();
    expect(screen.getByText(/2 pendientes quedaron fuera/)).toBeTruthy();
    const list = screen.getByRole("list", { name: "Pendientes que quedaron fuera" });
    const items = list.querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("clave.pdf");
    expect(items[0].textContent).toContain("Protegido");
    expect(items[1].textContent).toContain("roto.pdf");
    expect(items[1].textContent).toContain("Dañado");
  });
  it("«Reintentar pendientes» llama a onRetryPending", async () => {
    const onRetry = vi.fn();
    withLeft(onRetry);
    await userEvent.click(screen.getByRole("button", { name: "Reintentar pendientes" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
  it("sin pendientes: texto de éxito, sin lista ni botón de reintento", () => {
    show(fin({ results: [lot(1, "sealed")] }));
    expect(screen.getByRole("heading", { name: "Todo unido correctamente" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Pendientes que quedaron fuera" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reintentar pendientes" })).toBeNull();
  });
  it("el reporte incluye los pendientes", async () => {
    vi.mocked(pickSavePath).mockResolvedValue("C:/out/R.csv");
    withLeft();
    await userEvent.click(screen.getByRole("button", { name: "Reporte" }));
    await waitFor(() => expect(api.exportText).toHaveBeenCalledTimes(1));
    const csv = vi.mocked(api.exportText).mock.calls[0][1];
    expect(csv).toContain("clave.pdf");
    expect(csv).toContain("Pendiente");
    expect(csv).toContain("Protegido: no se unió");
  });
  it("con pendientes y sin ningún lote creado: «No se creó ningún lote», pero se listan y se puede reintentar", () => {
    withLeft(() => undefined, fin({}));
    expect(screen.getByRole("heading", { name: "No se creó ningún lote" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar pendientes" })).toBeTruthy();
  });
});
