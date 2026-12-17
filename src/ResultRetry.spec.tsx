// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18next from "i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResultBanner } from "./ResultBanner";
import { retryView } from "./resultRetry";
import type { Finished, LotResult } from "./types";

vi.mock("./api", () => ({
  api: { exportText: vi.fn(), openPath: vi.fn(), revealPath: vi.fn(), openDocument: vi.fn() },
  pickSavePath: vi.fn(),
}));

const doc = { name: "a.pdf", path: "C:/in/a.pdf", pages: 2, startPage: 1, endPage: 2, size: 10 };
const lot = (n: number, status: LotResult["status"], extra: Partial<LotResult> = {}): LotResult => ({
  n,
  file: status === "sealed" ? `Lote_00${n}.pdf` : null,
  output: status === "sealed" ? `C:/out/Lote_00${n}.pdf` : null,
  pages: 2,
  bytes: 1000,
  status,
  error: status === "failed" ? "El documento ya no está." : null,
  docs: [doc],
  ...extra,
});
const fin = (results: LotResult[], extra: Partial<Finished> = {}): Finished => ({ results, cancelled: false, error: null, ...extra });
const t = i18next.t.bind(i18next);

afterEach(cleanup);

describe("retryView", () => {
  it("con lotes fallidos y quien lo ofrece, hay botón con su cuenta", () => {
    const v = retryView(t, fin([lot(1, "sealed"), lot(2, "failed"), lot(3, "failed")]), 0, () => undefined, null);
    expect(v.button).toMatchObject({ count: 2, disabled: false });
    expect(v.note).toBeNull();
    expect(v.summary).toBeNull();
  });
  it("sin quien lo ofrezca o sin lotes fallidos no hay botón", () => {
    expect(retryView(t, fin([lot(1, "failed")]), 0, undefined, null).button).toBeUndefined();
    expect(retryView(t, fin([lot(1, "sealed")]), 0, () => undefined, null).button).toBeUndefined();
  });
  it("cuenta los reintentos hechos; con cinco el botón se deshabilita y se explica por qué", () => {
    const f = fin([lot(1, "failed")]);
    expect(retryView(t, f, 2, () => undefined, null).note).toBe("Reintentos: 2 de 5");
    const spent = retryView(t, f, 5, () => undefined, null);
    expect(spent.button?.disabled).toBe(true);
    expect(spent.note).toBe("Ya reintentaste esta corrida 5 veces. Revisa la causa o vuelve a empezar.");
  });
  it("tras fundir un reintento resume cuántos lotes quedaron sellados y muestra el error de lanzarlo", () => {
    const v = retryView(t, fin([lot(1, "sealed")], { retry: { attempts: 1, requested: 2, sealed: 1 } }), 1, undefined, "motivo");
    expect(v.summary).toBe("Reintento: 1 de 2 lotes sellados.");
    expect(v.error).toBe("No se pudo reintentar: motivo");
  });
});

describe("ResultBanner: reintento de lotes fallidos", () => {
  const failedRun = fin([lot(1, "sealed"), lot(2, "failed"), lot(3, "sealed")]);

  it("ofrece «Reintentar 1 lote fallido» y lo lanza sin volver a la revisión", async () => {
    const onRetryFailed = vi.fn();
    const onRetryPending = vi.fn();
    render(<ResultBanner finished={failedRun} dest="C:/out" onNew={() => undefined} onRetryFailed={onRetryFailed} onRetryPending={onRetryPending} />);
    await userEvent.click(screen.getByRole("button", { name: "Reintentar 1 lote fallido" }));
    expect(onRetryFailed).toHaveBeenCalledTimes(1);
    expect(onRetryPending).not.toHaveBeenCalled();
  });
  it("con varios, el texto va en plural", () => {
    render(<ResultBanner finished={fin([lot(1, "failed"), lot(2, "failed")])} dest="C:/out" onNew={() => undefined} onRetryFailed={() => undefined} />);
    expect(screen.getByRole("button", { name: "Reintentar 2 lotes fallidos" })).toBeTruthy();
  });
  it("sin la función no hay botón nuevo (el de volver a la revisión sigue como siempre)", () => {
    render(<ResultBanner finished={failedRun} dest="C:/out" onNew={() => undefined} onRetryPending={() => undefined} />);
    expect(screen.queryByRole("button", { name: /Reintentar \d+ lote/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Reintentar lotes fallidos" })).toBeTruthy();
  });
  it("tras el reintento cada lote reintentado lleva «(reintentado)» y se lee el resumen", () => {
    const merged = fin([lot(1, "sealed"), lot(2, "sealed", { retried: true }), lot(3, "sealed")], { retry: { attempts: 1, requested: 1, sealed: 1 } });
    render(<ResultBanner finished={merged} dest="C:/out" onNew={() => undefined} onRetryFailed={() => undefined} retryAttempts={1} />);
    expect(screen.getAllByTestId("retried-badge")).toHaveLength(1);
    expect(screen.getByText("(reintentado)")).toBeTruthy();
    expect(screen.getByTestId("retry-summary").textContent).toBe("Reintento: 1 de 1 lotes sellados.");
    expect(screen.queryByRole("button", { name: /Reintentar \d+ lote/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Todo unido correctamente" })).toBeTruthy();
  });
  it("con los cinco reintentos gastados el botón está deshabilitado y se explica el límite", () => {
    render(<ResultBanner finished={failedRun} dest="C:/out" onNew={() => undefined} onRetryFailed={() => undefined} retryAttempts={5} />);
    expect((screen.getByRole("button", { name: "Reintentar 1 lote fallido" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Ya reintentaste esta corrida 5 veces/)).toBeTruthy();
  });
  it("si el reintento no pudo lanzarse lo dice junto a las acciones", () => {
    render(<ResultBanner finished={failedRun} dest="C:/out" onNew={() => undefined} onRetryFailed={() => undefined} retryError="El disco no responde." />);
    expect(screen.getByText("No se pudo reintentar: El disco no responde.")).toBeTruthy();
  });
});
