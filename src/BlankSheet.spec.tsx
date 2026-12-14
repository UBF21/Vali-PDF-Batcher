// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BlankPage, DocInfo } from "./types";

vi.mock("./PageThumb", () => ({ PageThumb: ({ page }: { page: number }) => <div data-testid={`thumb-${page}`} /> }));
const { BlankSheet, chosenPages, initialChoices } = await import("./BlankSheet");

const doc: DocInfo = { path: "C:/in/a.pdf", name: "a.pdf", size: 1, pages: 9, status: "ok", modified: 0 };
const detected: Record<string, BlankPage[]> = {
  [doc.path]: [
    { page: 2, kind: "blank", inkPpm: 0 },
    { page: 5, kind: "blank", inkPpm: 0 },
    { page: 7, kind: "almostAnnots", inkPpm: 0 },
  ],
};
afterEach(cleanup);

function open(onApply = vi.fn(), confirmed: Record<string, number[]> = {}) {
  render(<BlankSheet open onOpenChange={() => undefined} docs={[doc]} detected={detected} confirmed={confirmed} passwordFor={() => undefined} onApply={onApply} />);
  return onApply;
}

describe("BlankSheet", () => {
  it("de entrada solo marca las páginas en blanco, no las casi en blanco", () => {
    expect(initialChoices(detected, {})[doc.path]).toEqual(new Set([2, 5]));
    expect(initialChoices(detected, { [doc.path]: [7] })[doc.path]).toEqual(new Set([7]));
  });

  it("chosenPages ordena y descarta lo que ya no está detectado", () => {
    expect(chosenPages({ [doc.path]: new Set([5, 99, 2]) }, detected)).toEqual({ [doc.path]: [2, 5] });
  });

  it("muestra una miniatura por página, su motivo y la casilla marcada solo en las seguras", () => {
    open();
    expect(screen.getByTestId("thumb-2")).toBeTruthy();
    expect(screen.getByTestId("thumb-7")).toBeTruthy();
    expect(screen.getByText("Casi en blanco · tiene anotaciones")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Omitir página 2" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "Omitir página 7" }).getAttribute("aria-checked")).toBe("false");
  });

  it("al terminar entrega lo marcado", async () => {
    const onApply = open();
    await userEvent.click(screen.getByRole("checkbox", { name: "Omitir página 7" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Omitir página 2" }));
    await userEvent.click(screen.getByRole("button", { name: "Listo" }));
    expect(onApply).toHaveBeenCalledWith({ [doc.path]: [5, 7] });
  });

  it("«No omitir ninguna» y «Omitir todas las seguras» cambian todas las casillas", async () => {
    const onApply = open();
    await userEvent.click(screen.getByRole("button", { name: "No omitir ninguna" }));
    expect(screen.getByRole("checkbox", { name: "Omitir página 2" }).getAttribute("aria-checked")).toBe("false");
    await userEvent.click(screen.getByRole("button", { name: "Omitir todas las seguras" }));
    await userEvent.click(screen.getByRole("button", { name: "Listo" }));
    expect(onApply).toHaveBeenCalledWith({ [doc.path]: [2, 5] });
  });

  it("«Ver página» alterna y la lista está dentro de la sección del documento", async () => {
    open();
    const section = screen.getByRole("region", { name: "a.pdf" });
    const [first] = within(section).getAllByRole("button", { name: "Ver página" });
    await userEvent.click(first!);
    expect(within(section).getByRole("button", { name: "Reducir" }).getAttribute("aria-pressed")).toBe("true");
  });
});
