// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LabTabs } from "./LabTabs";

afterEach(cleanup);

describe("LabTabs", () => {
  it("muestra las 5 pestañas en orden y marca la activa", () => {
    render(<LabTabs tab="peso" onTab={() => {}} onSuggest={() => {}} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((x) => x.textContent)).toEqual(["Por páginas", "Por peso", "Adelantar", "Documento grande", "Último lote"]);
    expect(screen.getByRole("tab", { name: "Por peso" }).getAttribute("aria-selected")).toBe("true");
  });
  it("elegir una pestaña avisa con su id", async () => {
    const onTab = vi.fn();
    render(<LabTabs tab="paginas" onTab={onTab} onSuggest={() => {}} />);
    await userEvent.click(screen.getByRole("tab", { name: "Documento grande" }));
    expect(onTab).toHaveBeenCalledWith("grande");
  });
  it("la sugerencia es un botón con el texto de la pestaña activa, borde discontinuo, redondo y de al menos 40 px", () => {
    const onSuggest = vi.fn();
    render(<LabTabs tab="ultimo" onTab={() => {}} onSuggest={onSuggest} />);
    const btn = screen.getByRole("button", { name: /Pon el tope en 20/ });
    expect(btn.className).toContain("rounded-full");
    expect(btn.className).toContain("border-dashed");
    expect(btn.className).toContain("min-h-10");
    fireEvent.click(btn);
    expect(onSuggest).toHaveBeenCalledTimes(1);
  });
});
