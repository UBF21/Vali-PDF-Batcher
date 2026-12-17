import { describe, expect, it } from "vitest";
import { countSteps, saveStepAt, saveSteps, type SaveOptions } from "./runSaveSteps";

const move: SaveOptions = { originals: "move", bookmarks: true, indexSheet: false };
const states = (phase: string | null, closing?: "saved" | "done") => saveSteps(phase, closing, move).map((s) => s.state);

describe("saveSteps (verificaciones de «Guardar», §11.2 punto 6)", () => {
  it("siguen las fases reales del motor: save → originals → reports → terminado", () => {
    expect(states("save")).toEqual(["active", "pending", "pending"]);
    expect(states("originals")).toEqual(["done", "active", "pending"]);
    expect(states("reports")).toEqual(["done", "done", "active"]);
    expect(states("reports", "saved")).toEqual(["done", "done", "done"]);
  });
  it("conservando los originales el motor salta de save a reports: originales y lotes se marcan a la vez", () => {
    const keep = { ...move, originals: "keep" as const };
    expect(saveSteps("save", null, keep).map((s) => s.state)).toEqual(["active", "pending", "pending"]);
    expect(saveSteps("reports", null, keep).map((s) => s.state)).toEqual(["done", "done", "active"]);
    expect(saveSteps("reports", null, keep)[1].label).toBe("Originales intactos en su carpeta");
  });
  it("los textos dicen lo que de verdad se escribió", () => {
    expect(saveSteps("save", null, move).map((s) => s.label)).toEqual(["Marcadores creados en cada lote", "Originales movidos a la carpeta de procesados", "Reporte de trazabilidad (CSV) guardado"]);
    expect(saveSteps("save", null, { ...move, originals: "copy" })[1].label).toBe("Originales copiados a la carpeta de procesados");
    expect(saveSteps("save", null, { ...move, indexSheet: true })[0].label).toBe("Marcadores y hoja índice en cada lote");
    expect(saveSteps("save", null, { ...move, bookmarks: false, indexSheet: true })[0].label).toBe("Hoja índice al inicio de cada lote");
    expect(saveSteps("save", null, { ...move, bookmarks: false })[0].label).toBe("Lotes guardados en la carpeta de destino");
  });
  it("una fase anterior o desconocida deja la primera en curso; el cierre lo marca todo", () => {
    expect(saveStepAt("merge")).toBe(0);
    expect(saveStepAt(null)).toBe(0);
    expect(saveStepAt("reports", "done")).toBe(3);
  });
});

describe("countSteps (contador grande del cierre)", () => {
  it("26 lotes cuentan 6, 12, 18, 24 y 26, como la referencia", () => {
    expect(countSteps(26)).toEqual([6, 12, 18, 24, 26]);
  });
  it("pocos lotes no repiten valores y siempre acaban en el total", () => {
    expect(countSteps(3)).toEqual([1, 2, 3]);
    expect(countSteps(1)).toEqual([1]);
    expect(countSteps(0)).toEqual([0]);
  });
});
