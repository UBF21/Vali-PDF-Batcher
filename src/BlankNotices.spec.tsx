// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BlankPages } from "./hooks/useBlankPages";
import type { DocInfo } from "./types";

vi.mock("./BlankSheet", () => ({ BlankSheet: ({ open }: { open: boolean }) => (open ? <div data-testid="sheet-open" /> : null) }));
const { BlankNotices } = await import("./BlankNotices");

const doc: DocInfo = { path: "a.pdf", name: "a.pdf", size: 1, pages: 9, status: "ok", modified: 0 };
const blank = (extra: Partial<BlankPages> = {}): BlankPages => ({
  detected: {}, detectedCount: 0, searching: false, progress: null, failed: 0, error: null, omitted: {}, marked: {}, confirmed: {}, confirm: () => undefined, applyTo: (d) => d, ...extra,
});
const show = (b: BlankPages, action: "none" | "mark" | "omit", noReview = false) =>
  render(<BlankNotices blank={b} action={action} noReview={noReview} docs={[doc]} passwordFor={() => undefined} />);
afterEach(cleanup);

describe("BlankNotices", () => {
  it("apagado no pinta nada", () => {
    const { container } = show(blank({ detectedCount: 3 }), "none");
    expect(container.firstChild).toBeNull();
  });

  it("muestra el progreso de la búsqueda", () => {
    show(blank({ searching: true, progress: { done: 3, total: 10 } }), "mark");
    expect(screen.getAllByText("Buscando páginas en blanco… 3/10").length).toBeGreaterThan(0);
  });

  it("con «marcar» dice cuántas hay y no ofrece revisar", () => {
    show(blank({ detectedCount: 3 }), "mark");
    expect(screen.getByText("3 páginas en blanco detectadas (solo marcadas, no se omiten).")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("con «omitir» pide revisar y abre la hoja", async () => {
    show(blank({ detectedCount: 3 }), "omit");
    expect(screen.getByText(/no se omite ninguna hasta que las confirmes/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Revisar páginas en blanco (3)" }));
    expect(screen.getByTestId("sheet-open")).toBeTruthy();
  });

  it("sin revisar no ofrece la hoja y dice cuántas se omitirán", () => {
    show(blank({ detectedCount: 3, omitted: { "a.pdf": [2, 5] } }), "omit", true);
    expect(screen.getByText("Se omitirán 2 páginas en blanco de la unión.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("avisa de los documentos que no se pudieron revisar", () => {
    show(blank({ failed: 2 }), "mark");
    expect(screen.getByText("2 documentos no se pudieron revisar en busca de páginas en blanco.")).toBeTruthy();
  });
});
