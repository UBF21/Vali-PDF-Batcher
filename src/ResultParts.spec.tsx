// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FolderInput } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResultActions } from "./ResultActions";
import { ResultHeader } from "./ResultHeader";
import { ResultLots } from "./ResultLots";
import { PathRow, splitPath } from "./ResultPaths";
import { hasSideContent } from "./ResultSide";
import { splitBytes } from "./ResultStats";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { LotResult } from "./types";

afterEach(cleanup);
const lot = (n: number, over: Partial<LotResult> = {}): LotResult => ({ n, file: `Lote_${n}.pdf`, output: `C:/o/Lote_${n}.pdf`, pages: 3, bytes: 2048, status: "sealed", error: null, ...over });

describe("helpers", () => {
  it("splitPath separa el último tramo", () => {
    expect(splitPath("C:/a/b/Procesados")).toEqual(["C:/a/b", "/Procesados"]);
    expect(splitPath("solo")).toEqual(["solo", ""]);
  });
  it("splitBytes elige unidad", () => {
    expect(splitBytes(2048)).toEqual({ value: 2, unit: "KB" });
    expect(splitBytes(10)).toEqual({ value: 10, unit: "B" });
  });
  it("hasSideContent es falso sin nada que mostrar", () => {
    expect(hasSideContent({ results: [lot(1)], cancelled: false, error: null }, 0)).toBe(false);
    expect(hasSideContent({ results: [lot(1)], cancelled: false, error: null }, 1)).toBe(true);
  });
});

describe("piezas del resultado", () => {
  it("la cabecera muestra título y subtítulo", () => {
    render(<ResultHeader state="success" finished={{ results: [lot(1)], cancelled: false, error: null }} leftOutCount={0} />);
    expect(screen.getByRole("heading", { name: "Todo unido correctamente" })).toBeTruthy();
    expect(screen.getByText(/1 lote sellado/)).toBeTruthy();
  });
  it("los lotes ofrecen abrir ubicación solo si están sellados", async () => {
    const onReveal = vi.fn();
    render(
      <TooltipProvider>
        <ResultLots results={[lot(1), lot(2, { status: "failed", output: null, error: "x" })]} onReveal={onReveal} />
      </TooltipProvider>,
    );
    const btns = screen.getAllByRole("button", { name: "Abrir ubicación" });
    expect(btns).toHaveLength(1);
    await userEvent.click(btns[0]);
    expect(onReveal).toHaveBeenCalledWith("C:/o/Lote_1.pdf");
  });
  it("la fila de ruta expone la ruta completa a lectores de pantalla", () => {
    render(
      <TooltipProvider>
        <ul>
          <PathRow icon={FolderInput} label="2 originales movidos" full="2 originales movidos a C:/x/P" path="C:/x/P" onOpen={() => undefined} onCopyError={() => undefined} />
        </ul>
      </TooltipProvider>,
    );
    expect(screen.getByText("2 originales movidos a C:/x/P")).toBeTruthy();
    expect(document.querySelector("[data-vr-mask]")?.textContent).toBe("C:/x/P");
  });
  it("las acciones llaman a sus callbacks", async () => {
    const onNew = vi.fn();
    render(<ResultActions actionError={null} hasResults canRetry={false} onNew={onNew} onReport={() => undefined} onOpenFolder={() => undefined} />);
    await userEvent.click(screen.getByRole("button", { name: "Nuevo lote" }));
    expect(onNew).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Reintentar pendientes" })).toBeNull();
  });
});
