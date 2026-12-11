// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, pickSavePath } from "./api";
import { ResultBanner } from "./ResultBanner";
import type { Finished, LeftOut, LotDoc, LotResult } from "./types";

vi.mock("./api", () => ({
  api: { exportText: vi.fn(), openPath: vi.fn(), revealPath: vi.fn() },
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
  it("con un lote fallido que tiene documentos: el botón pasa a «Reintentar lotes fallidos» y llama a onRetryPending", async () => {
    const onRetry = vi.fn();
    const failed = { ...lot(2, "failed", "No se pudo escribir"), docs: [{ name: "a.pdf", path: "C:/a.pdf", pages: 1, startPage: 1, endPage: 1, size: 10 }] };
    render(<ResultBanner finished={fin({ results: [lot(1, "sealed"), failed] })} dest="C:/out" onNew={() => undefined} onRetryPending={onRetry} />);
    await userEvent.click(screen.getByRole("button", { name: "Reintentar lotes fallidos" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Reintentar pendientes" })).toBeNull();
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

describe("ResultBanner: originales y marcadores", () => {
  const withDocs = (originals: Finished["originals"], docs: LotDoc[], extra: Partial<LotResult> = {}): Finished =>
    fin({ originals, results: [{ ...lot(1, "sealed"), docs, ...extra }] });
  const d = (name: string, original: LotDoc["original"]): LotDoc => ({ name, path: `C:/in/${name}`, pages: 1, startPage: 1, endPage: 1, size: 10, original });
  const ok = (name: string) => d(name, { target: `C:/out/Procesados/${name}`, error: null });

  it("dice cuántos originales se movieron y a dónde", () => {
    show(withDocs({ mode: "move", dir: "C:/out/Procesados" }, [ok("a.pdf"), ok("b.pdf")]));
    expect(screen.getByText("2 originales movidos a C:/out/Procesados")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Todo unido correctamente" })).toBeTruthy();
  });
  it("singular y copia", () => {
    show(withDocs({ mode: "copy", dir: "D:/P" }, [ok("a.pdf")]));
    expect(screen.getByText("1 original copiado a D:/P")).toBeTruthy();
  });
  it("con los originales dejados no dice nada de ellos", () => {
    show(withDocs(null, [d("a.pdf", null)]));
    expect(screen.queryByText(/original/i)).toBeNull();
  });
  it("un fallo parcial es un aviso: lista cuáles se quedaron donde estaban y por qué", () => {
    const f = withDocs({ mode: "move", dir: "C:/out/Procesados" }, [ok("a.pdf"), d("b.pdf", { target: null, error: "«b.pdf» cambió desde el análisis: no se tocó." })]);
    show(f);
    expect(screen.getByRole("heading", { name: "Unión terminada con avisos" })).toBeTruthy();
    expect(screen.getByText("1 original movido a C:/out/Procesados")).toBeTruthy();
    expect(screen.getByText(/1 original no se pudo mover y se quedó donde estaba/)).toBeTruthy();
    const list = screen.getByRole("list", { name: "Originales que no se pudieron mover" });
    expect(list.textContent).toContain("b.pdf");
    expect(list.textContent).toContain("cambió desde el análisis");
  });
  it("si falló copiar, el verbo es copiar", () => {
    show(withDocs({ mode: "copy", dir: "D:/P" }, [d("a.pdf", { target: null, error: "sin espacio" })]));
    expect(screen.getByText(/1 original no se pudo copiar y se quedó donde estaba/)).toBeTruthy();
  });
  it("un lote sellado sin marcadores muestra su aviso", () => {
    show(withDocs(null, [], { warning: "Se unió sin marcadores: qpdf no pudo" }));
    expect(screen.getByRole("heading", { name: "Unión terminada con avisos" })).toBeTruthy();
    expect(screen.getByText("Lote 1: Se unió sin marcadores: qpdf no pudo")).toBeTruthy();
  });
  it("al cancelar con copiar o mover elegido, avisa de que no se tocó ningún original", () => {
    render(<ResultBanner finished={fin({ cancelled: true, results: [lot(1, "sealed")] })} dest="C:/out" onNew={() => undefined} originalsMode="move" />);
    expect(screen.getByText("Los originales no se tocaron.")).toBeTruthy();
  });
  it("al cancelar con «dejar» también dice que los originales no se tocaron", () => {
    render(<ResultBanner finished={fin({ cancelled: true, results: [lot(1, "sealed")] })} dest="C:/out" onNew={() => undefined} originalsMode="keep" />);
    expect(screen.getByText("Los originales no se tocaron.")).toBeTruthy();
  });
  it("el reporte lleva el destino de cada original", async () => {
    vi.mocked(pickSavePath).mockResolvedValue("C:/out/R.csv");
    show(withDocs({ mode: "move", dir: "C:/out/Procesados" }, [ok("a.pdf")]));
    await userEvent.click(screen.getByRole("button", { name: "Reporte" }));
    await waitFor(() => expect(api.exportText).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.exportText).mock.calls[0][1]).toContain("C:/out/Procesados/a.pdf");
  });
});

describe("ResultBanner: reportes automáticos (spec §8.1)", () => {
  const file = (kind: "report" | "pending" | "summary", name: string) => ({ kind, path: `C:/out/${name}` });
  const withReports = (reports: Finished["reports"]) => show(fin({ results: [lot(1, "sealed")], reports }));

  it("dice dónde quedó el reporte", () => {
    withReports({ dir: "C:/out", files: [file("report", "Reporte_2026-12-08_09-05.csv")], errors: [] });
    expect(screen.getByText("Reporte guardado en C:/out: Reporte_2026-12-08_09-05.csv")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Todo unido correctamente" })).toBeTruthy();
  });
  it("lista todos los archivos escritos: reporte, pendientes y resumen", () => {
    withReports({
      dir: "C:/out",
      files: [file("report", "Reporte_x.csv"), file("pending", "Pendientes_x.csv"), file("summary", "Resumen_x.csv")],
      errors: [],
    });
    expect(screen.getByText("Reportes guardados en C:/out: Reporte_x.csv, Pendientes_x.csv, Resumen_x.csv")).toBeTruthy();
  });
  it("un reporte que no se pudo escribir es un aviso, no un fallo de la unión", () => {
    withReports({ dir: "C:/out", files: [], errors: ["No se pudo crear Reporte_x.csv: Acceso denegado."] });
    expect(screen.getByRole("heading", { name: "Unión terminada con avisos" })).toBeTruthy();
    expect(screen.getByText("Reporte automático: No se pudo crear Reporte_x.csv: Acceso denegado.")).toBeTruthy();
    expect(screen.queryByText(/Reportes? guardados? en/)).toBeNull();
    expect(screen.getByText(/1 lote sellado/)).toBeTruthy();
    // El botón «Reporte» sigue ofreciendo guardarlo a mano.
    expect(screen.getByRole("button", { name: "Reporte" })).toBeTruthy();
  });
  it("con algunos archivos escritos y otros no, muestra los dos", () => {
    withReports({ dir: "C:/out", files: [file("summary", "Resumen_x.csv")], errors: ["No se pudo crear Reporte_x.csv: Acceso denegado."] });
    expect(screen.getByText("Reporte guardado en C:/out: Resumen_x.csv")).toBeTruthy();
    expect(screen.getByText(/Reporte automático: No se pudo crear/)).toBeTruthy();
  });
  it("sin información de reportes (p. ej. ningún lote sellado) no dice nada", () => {
    show(fin({ results: [lot(1, "sealed")] }));
    expect(screen.queryByText(/guardados? en/)).toBeNull();
  });
});
