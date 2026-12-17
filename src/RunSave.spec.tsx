// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunDone, RunSaveList } from "./RunSave";
import { saveSteps } from "./runSaveSteps";

// NumberFlow anima en un elemento propio que jsdom no completa: se sustituye por el número en texto (como en i18nAppEn.spec).
vi.mock("@number-flow/react", () => ({ default: ({ value }: { value: number }) => <span>{String(value)}</span> }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("RunSaveList", () => {
  it("es una lista de texto accesible: cada verificación dice su estado, no solo con un icono", () => {
    render(<RunSaveList steps={saveSteps("originals", null, { originals: "move", bookmarks: true, indexSheet: false })} />);
    const list = screen.getByRole("list", { name: "Guardando resultados" });
    const items = list.querySelectorAll("li");
    expect([...items].map((li) => li.textContent)).toEqual([
      "Marcadores creados en cada lote · hecho",
      "Originales movidos a la carpeta de procesados · en curso",
      "Reporte de trazabilidad (CSV) guardado · pendiente",
    ]);
    expect([...items].map((li) => li.getAttribute("data-state"))).toEqual(["done", "active", "pending"]);
    expect(list.closest("[aria-live]")).toBeNull();
  });
  it("la verificación hecha entra con la marca animada (popi); la pendiente no lleva marca", () => {
    render(<RunSaveList steps={saveSteps("reports", null, { originals: "keep", bookmarks: false, indexSheet: false })} />);
    const [lots, , report] = screen.getAllByRole("listitem");
    expect(lots.querySelector(".run-popi")).not.toBeNull();
    expect(report.querySelector(".run-popi")).toBeNull();
  });
});

describe("RunDone", () => {
  it("cuenta hasta el número de lotes en pasos de 70 ms (5 cambios para 26 lotes)", () => {
    vi.useFakeTimers();
    render(<RunDone lots={26} reduced={false} />);
    const big = screen.getByTestId("run-big-lots");
    expect(big.getAttribute("data-value")).toBe("0");
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      act(() => void vi.advanceTimersByTime(70));
      seen.push(big.getAttribute("data-value") ?? "");
    }
    expect(seen).toEqual(["6", "12", "18", "24", "26"]);
    expect(screen.getByText("lotes unidos y guardados en tu carpeta de destino")).toBeTruthy();
  });
  it("con movimiento reducido muestra el total al instante, con la misma leyenda e insignia", () => {
    render(<RunDone lots={3} reduced />);
    expect(screen.getByTestId("run-big-lots").getAttribute("data-value")).toBe("3");
    expect(screen.getByTestId("run-burst").className).toMatch(/run-burst/);
    expect(screen.getByText("lotes unidos y guardados en tu carpeta de destino")).toBeTruthy();
  });
  it("un solo lote usa el singular", () => {
    render(<RunDone lots={1} reduced />);
    expect(screen.getByText("lote unido y guardado en tu carpeta de destino")).toBeTruthy();
  });
});
