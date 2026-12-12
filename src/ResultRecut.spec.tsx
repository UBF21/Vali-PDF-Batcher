// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { changeLanguage } from "./i18n";
import { addEntry, buildEntry, parseHistory } from "./history";
import { ResultHeader } from "./ResultHeader";
import { ResultLots } from "./ResultLots";
import { ResultSide, hasSideContent } from "./ResultSide";
import { bannerState, buildReportRows, lotWarnings } from "./report";
import { DEFAULT_SETTINGS, type Finished, type LotResult, type RecutInfo } from "./types";
import { TooltipProvider } from "@/components/ui/tooltip";

afterEach(cleanup);

const info = (over: Partial<RecutInfo> = {}): RecutInfo => ({ firstBytes: 11_953_766, limitBytes: 10_485_760, attempts: 1, head: true, parts: 2, ...over });
const lot = (n: number, part: number, over: Partial<LotResult> = {}): LotResult => ({
  n,
  part,
  file: `Lote_${String(n).padStart(3, "0")}${part > 1 ? "b" : ""}.pdf`,
  output: `C:/o/Lote_${n}.pdf`,
  pages: 5,
  bytes: 6_000_000,
  status: "sealed",
  error: null,
  ...over,
});
const recutFinished = (): Finished => ({
  cancelled: false,
  error: null,
  results: [
    lot(1, 1),
    lot(2, 1, { recut: info(), bytes: 7_000_000, docs: [{ name: "a.pdf", path: "C:/in/a.pdf", pages: 3, startPage: 1, endPage: 3, size: 100 }] }),
    lot(2, 2, { recut: info({ head: false }), bytes: 5_000_000, docs: [{ name: "b.pdf", path: "C:/in/b.pdf", pages: 2, startPage: 1, endPage: 2, size: 100 }] }),
  ],
});

describe("un re-corte exitoso", () => {
  it("NO convierte el resultado en «con avisos»", () => {
    expect(bannerState(recutFinished())).toBe("success");
    expect(lotWarnings(recutFinished())).toEqual([]);
  });

  it("pero lo anuncia en el subtítulo de la cabecera", () => {
    render(<ResultHeader state="success" finished={recutFinished()} leftOutCount={0} />);
    expect(screen.getByRole("heading", { name: "Todo unido correctamente" })).toBeTruthy();
    expect(screen.getByText(/1 lote re-cortado por peso/)).toBeTruthy();
  });

  it("las tarjetas llevan «Re-cortado por peso», la división, el peso de cada parte frente al límite y la explicación", () => {
    render(
      <TooltipProvider>
        <ResultLots results={recutFinished().results} onReveal={() => {}} />
      </TooltipProvider>,
    );
    const cards = screen.getAllByRole("listitem");
    expect(cards).toHaveLength(3);
    expect(within(cards[0]!).queryByText("Re-cortado por peso")).toBeNull();
    expect(within(cards[1]!).getByText("Re-cortado por peso")).toBeTruthy();
    expect(within(cards[2]!).getByText("Re-cortado por peso")).toBeTruthy();
    expect(within(cards[1]!).getByText("Lote 2 → 2 y 2b")).toBeTruthy();
    expect(within(cards[1]!).getByText("6,7 MB de 10,0 MB")).toBeTruthy();
    expect(within(cards[2]!).getByText("4,8 MB de 10,0 MB")).toBeTruthy();
    expect(within(cards[1]!).getByText(/Pesaba 11,4 MB y el límite es 10,0 MB: se dividió el lote y se volvió a unir/)).toBeTruthy();
    // La explicación larga solo en la parte inicial.
    expect(within(cards[2]!).queryByText(/Pesaba/)).toBeNull();
    expect(within(cards[1]!).getByText("Sellado")).toBeTruthy();
  });

  it("en inglés todo el bloque cambia y los pesos usan punto", () => {
    changeLanguage("en");
    render(
      <TooltipProvider>
        <ResultLots results={recutFinished().results} onReveal={() => {}} />
      </TooltipProvider>,
    );
    expect(screen.getAllByText("Re-cut by weight")).toHaveLength(2);
    expect(screen.getAllByText("Batch 2 → 2 and 2b")).toHaveLength(2);
    expect(screen.getByText("6.7 MB of 10.0 MB")).toBeTruthy();
  });

  it("la columna lateral lista los re-cortes y cuenta como contenido", () => {
    const f = recutFinished();
    expect(hasSideContent(f, 0)).toBe(true);
    render(<ResultSide finished={f} dest="C:/o" leftOut={[]} originalsMode="keep" onOpen={() => {}} onCopyError={() => {}} />);
    expect(screen.getByRole("heading", { name: "Re-cortes por peso" })).toBeTruthy();
    expect(screen.getByText("Lote 2 → 2 y 2b (11,4 MB > 10,0 MB)")).toBeTruthy();
  });
});

describe("re-corte que no se pudo (sin éxito pleno)", () => {
  const sealed = (): Finished => ({
    cancelled: false,
    error: null,
    results: [lot(1, 1, { warning: "x", warningMsgs: [{ code: "engine.recut.singleDoc", params: { real: "11953766", max: "10485760" } }] })],
  });
  it("sí es «con avisos» y el aviso sale con la letra del lote en el idioma actual", () => {
    expect(bannerState(sealed())).toBe("warnings");
    expect(lotWarnings(sealed())).toEqual(["Lote 1: Pesa 11,4 MB y el límite es 10,0 MB, pero tiene un solo documento y no se parte."]);
    changeLanguage("en");
    expect(lotWarnings(sealed())).toEqual(["Batch 1: It weighs 11.4 MB and the limit is 10.0 MB, but it has a single document and is not split."]);
  });
});

describe("reporte CSV", () => {
  it("la columna lote lleva 2b y la nota explica el re-corte (mismo texto que el motor)", () => {
    const rows = buildReportRows(recutFinished());
    expect(rows.slice(1).map((r) => r[0])).toEqual(["1", "2", "2b"]);
    const note = "re-cortado por peso: lote 2 → 2 y 2b (primer intento 11,4 MB > límite 10,0 MB; esta parte 6,7 MB)";
    expect(rows[2]![12]).toBe(note);
    expect(rows[3]![12]).toContain("esta parte 4,8 MB)");
  });
  it("en inglés la nota va en inglés", () => {
    changeLanguage("en");
    const rows = buildReportRows(recutFinished());
    expect(rows[2]![12]).toMatch(/^re-cut by weight: batch 2 → 2 and 2b \(first attempt 11\.4 MB > limit 10\.0 MB; this part 6\.7 MB\)/);
    expect(rows[2]![11]).toBe("Sealed");
  });
});

const serialized = (e: unknown) => ({ schemaVersion: 1, limit: 200, entries: [e] });

describe("historial", () => {
  const ctx = { id: "h1", startedAt: 1, durationMs: 1000, profile: { id: null, name: null, modified: false }, settings: { ...DEFAULT_SETTINGS, destination: "C:/o" }, leftOut: [] };
  it("guarda la parte y el re-corte de cada lote, y los tolera ausentes en entradas antiguas", () => {
    const e = buildEntry(recutFinished(), ctx);
    expect(e.lots.map((l) => [l.n, l.part, l.recut?.parts ?? null])).toEqual([
      [1, 1, null],
      [2, 1, 2],
      [2, 2, 2],
    ]);
    const old = parseHistory({ ...serialized(e), entries: [{ ...e, lots: [{ n: 4, file: null, pages: 1, bytes: 1, status: "sealed", error: null, warning: null, docs: 1 }] }] });
    expect(old.entries[0]?.lots[0]).toMatchObject({ n: 4, part: 1, recut: null });
    expect(addEntry([], e, 5)).toHaveLength(1);
  });
});
