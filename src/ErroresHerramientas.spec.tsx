// @vitest-environment jsdom
// Errores de qpdf/PDFium: el motivo sale traducido, a nivel de error, y el texto original queda en un «Detalle técnico» plegable.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { changeLanguage } from "./i18n";
import { firstFailure, firstFailureDetail } from "./report";
import { errorFile, errorReason, errorText, fileLabel, techDetail } from "./recut";
import { lotProblem, type HistoryLot } from "./history";
import { ResultLots } from "./ResultLots";
import { ResultSide } from "./ResultSide";
import { TechDetail } from "./TechDetail";
import type { Finished, LotResult } from "./types";

const RAW = "WARNING: enc.pdf: x\nqpdf-x86_64-pc-windows-msvc: enc.pdf: invalid password";
let copied: string[] = [];
beforeEach(() => {
  copied = [];
  changeLanguage("es");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
});
afterEach(cleanup);

const failed = (errorMsg: LotResult["errorMsg"], error: string | null = "texto guardado"): LotResult => ({ n: 2, file: null, pages: 0, bytes: 0, status: "failed", error, errorMsg });
const finished = (r: LotResult): Finished => ({ cancelled: false, error: null, results: [r] });
const side = (f: Finished) => render(<ResultSide finished={f} dest="C:/o" leftOut={[]} originalsMode="keep" onOpen={() => {}} onCopyError={() => {}} />);

describe("TechDetail", () => {
  it("va plegado de entrada: el texto original no está a la vista hasta abrirlo", () => {
    render(<TechDetail raw={RAW} />);
    const trigger = screen.getByRole("button", { name: "Detalle técnico" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("tech-detail-text")).toBeNull();
  });

  it("se abre y se cierra con el teclado (Intro y Espacio) y muestra el texto tal cual, seleccionable y marcado como inglés", async () => {
    const user = userEvent.setup();
    render(<TechDetail raw={RAW} />);
    const trigger = screen.getByRole("button", { name: "Detalle técnico" });
    await user.tab();
    expect(document.activeElement).toBe(trigger);
    await user.keyboard("{Enter}");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const text = screen.getByTestId("tech-detail-text");
    expect(text.textContent).toBe(RAW);
    expect(text.getAttribute("lang")).toBe("en");
    expect(text.getAttribute("tabindex")).toBe("0");
    expect(screen.getByRole("button", { name: "Detalle técnico" }).getAttribute("aria-controls")).toBeTruthy();
    await user.keyboard(" ");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("tech-detail-text")).toBeNull();
  });

  it("el botón copia el texto original completo", async () => {
    render(<TechDetail raw={RAW} />);
    fireEvent.click(screen.getByRole("button", { name: "Detalle técnico" }));
    fireEvent.click(screen.getByRole("button", { name: "Copiar detalle técnico" }));
    await waitFor(() => expect(copied).toEqual([RAW]));
  });

  it("sus textos salen en el idioma activo", () => {
    changeLanguage("en");
    render(<TechDetail raw={RAW} />);
    fireEvent.click(screen.getByRole("button", { name: "Technical detail" }));
    expect(screen.getByRole("button", { name: "Copy technical detail" })).toBeTruthy();
  });
});

describe("un lote que falló por un error conocido de una herramienta", () => {
  const known = failed({ code: "engine.tool.password", params: { raw: RAW } });

  it("el motivo sale traducido en nivel de error (aviso asertivo) y NO lleva el texto de qpdf", () => {
    side(finished(known));
    const reason = screen.getByTestId("failure-reason");
    expect(reason.getAttribute("role")).toBe("alert");
    expect(reason.textContent).toContain("Lote 2: El PDF está protegido: la contraseña falta o no es correcta.");
    expect(reason.textContent).not.toContain("invalid password");
    expect(screen.queryByTestId("tech-detail-text")).toBeNull();
  });

  it("el detalle técnico plegable guarda el texto original", () => {
    side(finished(known));
    fireEvent.click(screen.getByRole("button", { name: "Detalle técnico" }));
    expect(screen.getByTestId("tech-detail-text").textContent).toBe(RAW);
  });

  it("cambia de idioma sin perder el original", () => {
    changeLanguage("en");
    side(finished(known));
    expect(screen.getByTestId("failure-reason").textContent).toContain("Batch 2: The PDF is protected: the password is missing or incorrect.");
    fireEvent.click(screen.getByRole("button", { name: "Technical detail" }));
    expect(screen.getByTestId("tech-detail-text").textContent).toBe(RAW);
  });

  it("la tarjeta del lote también ofrece el detalle técnico", () => {
    render(
      <TooltipProvider>
        <ResultLots results={[known]} onReveal={() => {}} />
      </TooltipProvider>,
    );
    expect(screen.getByText("El PDF está protegido: la contraseña falta o no es correcta.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Detalle técnico" }));
    expect(screen.getByTestId("tech-detail-text").textContent).toBe(RAW);
  });

  it("helpers: el original y el motivo traducido", () => {
    expect(techDetail(known.errorMsg)).toBe(RAW);
    expect(firstFailureDetail(finished(known))).toBe(RAW);
    expect(errorText(known)).toBe("El PDF está protegido: la contraseña falta o no es correcta.");
    expect(firstFailure(finished(known))).toBe("Lote 2: El PDF está protegido: la contraseña falta o no es correcta.");
  });
});

describe("un error que no se reconoce conserva el comportamiento de siempre", () => {
  it("texto crudo tal cual, sin control de detalle técnico", () => {
    const raw = failed({ code: "engine.raw", params: { text: "error raro de la herramienta 42" } });
    side(finished(raw));
    expect(screen.getByTestId("failure-reason").textContent).toContain("error raro de la herramienta 42");
    expect(screen.queryByRole("button", { name: "Detalle técnico" })).toBeNull();
    expect(firstFailureDetail(finished(raw))).toBeNull();
  });

  it("un error sin mensaje con código (entrada antigua) usa su texto guardado y no inventa detalle", () => {
    const old = failed(undefined, "PDF dañado: texto antiguo");
    side(finished(old));
    expect(screen.getByTestId("failure-reason").textContent).toContain("PDF dañado: texto antiguo");
    expect(screen.queryByRole("button", { name: "Detalle técnico" })).toBeNull();
    expect(techDetail(null)).toBeNull();
    expect(techDetail({ code: "engine.tool.damaged", params: { raw: "  " } })).toBeNull();
  });

  it("un mensaje propio del motor con su detalle de herramienta en otro parámetro no se confunde", () => {
    const own = failed({ code: "engine.detail.tempDir", params: { detail: "disco lleno" } });
    expect(techDetail(own.errorMsg)).toBeNull();
  });
});

describe("el PDF que falló se ve sin abrir el detalle técnico", () => {
  const named = failed({ code: "engine.tool.notPdf", params: { raw: RAW, file: "a2_factura.pdf" } });

  it("el motivo del resumen termina en «Archivo: nombre» y el original sigue plegado", () => {
    side(finished(named));
    const text = screen.getByTestId("failure-reason").textContent ?? "";
    expect(text).toContain("el archivo no es un PDF válido");
    expect(text).toContain("Archivo: a2_factura.pdf");
    expect(screen.queryByTestId("tech-detail-text")).toBeNull();
  });

  it("la tarjeta del lote lo muestra en su propia línea y en inglés cambia la etiqueta", () => {
    const { rerender } = render(
      <TooltipProvider>
        <ResultLots results={[named]} onReveal={() => {}} />
      </TooltipProvider>,
    );
    expect(screen.getByTestId("lot-error-file").textContent).toBe("Archivo: a2_factura.pdf");
    changeLanguage("en");
    rerender(
      <TooltipProvider>
        <ResultLots results={[named]} onReveal={() => {}} />
      </TooltipProvider>,
    );
    expect(screen.getByTestId("lot-error-file").textContent).toBe("File: a2_factura.pdf");
  });

  it("el historial lo conserva", () => {
    const lot = { n: 2, part: 1, recut: null, file: null, pages: 0, bytes: 0, status: "failed", error: "x", errorMsg: named.errorMsg } as unknown as HistoryLot;
    expect(lotProblem(lot)).toMatch(/Archivo: a2_factura\.pdf$/);
  });

  it("helpers: sin nombre no se añade nada", () => {
    expect(errorFile(named.errorMsg)).toBe("a2_factura.pdf");
    expect(fileLabel(named.errorMsg)).toBe("Archivo: a2_factura.pdf");
    expect(errorText(named)).toBe(`${errorReason(named)} · Archivo: a2_factura.pdf`);
    const none = failed({ code: "engine.tool.notPdf", params: { raw: RAW } });
    expect(errorFile(none.errorMsg)).toBeNull();
    expect(errorText(none)).toBe(errorReason(none));
    expect(errorFile({ code: "x", params: { file: " " } })).toBeNull();
    side(finished(none));
    expect(screen.getByTestId("failure-reason").textContent).not.toContain("Archivo:");
  });
});
