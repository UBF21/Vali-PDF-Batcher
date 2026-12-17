// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { HistoryView } from "./HistoryView";
import { buildEntry, type HistoryEntry } from "./history";
import { DEFAULT_SETTINGS, type Finished, type LotResult } from "./types";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("./api", () => ({ api: { openPath: vi.fn(), revealPath: vi.fn() } }));
const mocked = vi.mocked(api);

const lot = (n: number, over: Partial<LotResult> = {}): LotResult => ({
  n,
  file: `C:/out/Lote_00${n}.pdf`,
  pages: 10,
  bytes: 2048,
  status: "sealed",
  error: null,
  docs: [{ name: "a.pdf", path: "C:/in/a.pdf", pages: 10, startPage: 1, endPage: 10, size: 1 }],
  ...over,
});
const make = (id: string, startedAt: number, f: Partial<Finished> = {}, extra: { dest?: string; profile?: string | null; leftOut?: boolean } = {}): HistoryEntry =>
  buildEntry(
    { results: [lot(1), lot(2)], cancelled: false, error: null, reports: { dir: "C:/out", files: [{ kind: "report", path: "C:/out/Reporte_1.csv" }], errors: [] }, ...f },
    {
      id,
      startedAt,
      durationMs: 65_000,
      settings: { ...DEFAULT_SETTINGS, destination: extra.dest ?? "C:/out" },
      profile: { id: extra.profile === null ? null : "p", name: extra.profile === null ? null : (extra.profile ?? "Facturas"), modified: false },
      leftOut: extra.leftOut ? [{ path: "C:/in/p.pdf", name: "p.pdf", status: "needsPassword" }] : [],
    },
  );

const ok = make("ok", 3000);
const warn = make("warn", 2000, {}, { leftOut: true, profile: "Mensual", dest: "D:/mensual" });
const cancelled = make("can", 1000, { cancelled: true }, { profile: null });

beforeEach(() => {
  vi.resetAllMocks();
  mocked.openPath.mockResolvedValue(undefined);
  mocked.revealPath.mockResolvedValue(undefined);
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

function setup(entries: HistoryEntry[], over: Partial<{ limit: number; issue: "corrupt" | null }> = {}) {
  const handlers = { onRemove: vi.fn(), onClear: vi.fn(), onSetLimit: vi.fn() };
  render(
    <TooltipProvider>
      <HistoryView entries={entries} limit={over.limit ?? 200} issue={over.issue ?? null} {...handlers} />
    </TooltipProvider>,
  );
  return { ...handlers, user: userEvent.setup() };
}
const list = () => screen.getByRole("list", { name: "Ejecuciones" });
const pickEntry = (user: ReturnType<typeof userEvent.setup>, text: RegExp) => user.click(within(list()).getByRole("button", { name: text }));

describe("HistoryView", () => {
  it("sin ejecuciones explica que aparecerán aquí", () => {
    setup([]);
    expect(screen.getByRole("heading", { level: 1, name: "Historial" })).toBeTruthy();
    expect(screen.getByText(/Todavía no hay uniones registradas/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Vaciar historial" })).toBeNull();
  });

  it("lista las ejecuciones con su resultado, perfil y resumen", () => {
    setup([ok, warn, cancelled]);
    const items = within(list()).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toContain("Correcta");
    expect(items[0].textContent).toContain("Facturas");
    expect(items[0].textContent).toContain("2 lotes · 2 documentos · 20 págs");
    expect(items[1].textContent).toContain("Con avisos");
    expect(items[2].textContent).toContain("Cancelada");
    expect(items[2].textContent).toContain("Reglas manuales");
  });

  it("el detalle de la primera muestra destino, duración, lotes con su archivo y estado", () => {
    setup([ok]);
    const detail = screen.getByRole("region", { name: "Detalle de la ejecución" });
    expect(detail.textContent).toContain("C:/out");
    expect(detail.textContent).toContain("01:05");
    const lots = within(detail).getByRole("list", { name: "Lotes" });
    expect(lots.textContent).toContain("Lote_001.pdf");
    expect(lots.textContent).toContain("Lote_002.pdf");
    expect(lots.textContent).toContain("Sellado");
  });

  it("fechas, duración y destino se marcan como regiones dinámicas (data-vr-mask); el resultado y los lotes no", () => {
    setup([ok]);
    const masked = [...document.querySelectorAll("[data-vr-mask]")].map((e) => e.textContent);
    expect(masked).toContain("C:/out");
    expect(masked).toContain("01:05");
    expect(masked.length).toBe(4);
    expect(masked.some((m) => m?.includes("Lote_001.pdf"))).toBe(false);
  });

  it("muestra los pendientes con su causa y las notas de una ejecución fallida", async () => {
    const failed = make("f", 500, { results: [], error: "Se perdió el disco." });
    const { user } = setup([warn, failed]);
    expect(within(screen.getByRole("list", { name: "Pendientes" })).getByText(/p\.pdf/).closest("li")?.textContent).toContain("Protegido");
    await pickEntry(user, /Fallida/);
    expect(screen.getByRole("region", { name: "Detalle de la ejecución" }).textContent).toContain("Se perdió el disco.");
  });

  it("«Abrir carpeta de destino» abre el destino de esa ejecución", async () => {
    const { user } = setup([warn]);
    await user.click(screen.getByRole("button", { name: "Abrir carpeta de destino" }));
    expect(mocked.openPath).toHaveBeenCalledWith("D:/mensual");
  });

  it("si no se puede abrir la carpeta lo dice, sin romper", async () => {
    mocked.openPath.mockRejectedValue("La carpeta ya no existe");
    const { user } = setup([ok]);
    await user.click(screen.getByRole("button", { name: "Abrir carpeta de destino" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No se pudo abrir la carpeta");
  });

  it("«Abrir ubicación» de un lote usa reveal_path con su archivo; los lotes sin archivo no la ofrecen", async () => {
    const e = make("x", 9, { results: [lot(1), lot(2, { file: null, status: "failed", error: "No cupo" })] });
    const { user } = setup([e]);
    const buttons = screen.getAllByRole("button", { name: /Abrir ubicación/ });
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0]);
    expect(mocked.revealPath).toHaveBeenCalledWith("C:/out/Lote_001.pdf");
    expect(screen.getByRole("list", { name: "Lotes" }).textContent).toContain("No cupo");
  });

  it("un archivo que ya no existe se avisa con claridad", async () => {
    mocked.revealPath.mockRejectedValue("El archivo no existe");
    const { user } = setup([ok]);
    await user.click(screen.getAllByRole("button", { name: /Abrir ubicación/ })[0]);
    expect((await screen.findByRole("alert")).textContent).toMatch(/No se pudo abrir la ubicación/);
  });

  it("«Ver reporte» muestra el CSV en su carpeta", async () => {
    const { user } = setup([ok]);
    await user.click(screen.getByRole("button", { name: "Ver reporte" }));
    expect(mocked.revealPath).toHaveBeenCalledWith("C:/out/Reporte_1.csv");
  });

  it("buscar y filtrar por resultado acota la lista; sin coincidencias lo dice", async () => {
    const { user } = setup([ok, warn, cancelled]);
    await user.type(screen.getByRole("searchbox", { name: "Buscar en el historial" }), "mensual");
    expect(within(list()).getAllByRole("listitem")).toHaveLength(1);
    await user.clear(screen.getByRole("searchbox", { name: "Buscar en el historial" }));
    await user.click(screen.getByRole("combobox", { name: "Resultado" }));
    await user.click(await screen.findByRole("option", { name: "Cancelada" }));
    expect(within(list()).getAllByRole("listitem")).toHaveLength(1);
    expect(list().textContent).toContain("Cancelada");
    await user.type(screen.getByRole("searchbox", { name: "Buscar en el historial" }), "zzzz");
    expect(screen.getByText(/Ninguna ejecución coincide/)).toBeTruthy();
  });

  it("borrar una ejecución pide confirmación", async () => {
    const { user, onRemove } = setup([ok, warn]);
    await user.click(screen.getByRole("button", { name: "Borrar esta ejecución" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Conservar" }));
    expect(onRemove).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Borrar esta ejecución" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Borrar" }));
    expect(onRemove).toHaveBeenCalledWith("ok");
  });

  it("vaciar el historial pide confirmación y no toca los archivos", async () => {
    const { user, onClear } = setup([ok]);
    await user.click(screen.getByRole("button", { name: "Vaciar historial" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toMatch(/no se tocan/i);
    await user.click(within(dialog).getByRole("button", { name: "Conservar" }));
    expect(onClear).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Vaciar historial" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Vaciar" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("el límite se elige entre opciones y por defecto es 200", async () => {
    const { user, onSetLimit } = setup([ok]);
    const select = screen.getByRole("combobox", { name: "Ejecuciones que se conservan" }) ;
    expect(select.textContent).toContain("200");
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "500" }));
    expect(onSetLimit).toHaveBeenCalledWith(500);
  });

  it("bajar el límite por debajo de lo guardado pide confirmación porque borra las más antiguas", async () => {
    const many = Array.from({ length: 60 }, (_, i) => make(`e${i}`, 10_000 - i));
    const { user, onSetLimit } = setup(many);
    await user.click(screen.getByRole("combobox", { name: "Ejecuciones que se conservan" }));
    await user.click(await screen.findByRole("option", { name: "50" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toMatch(/10 ejecuciones más antiguas/);
    expect(onSetLimit).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Recortar" }));
    await waitFor(() => expect(onSetLimit).toHaveBeenCalledWith(50));
  });

  it("avisa si el archivo del historial estaba dañado", () => {
    setup([], { issue: "corrupt" });
    expect(screen.getByRole("status").textContent).toMatch(/dañado/);
  });
});
