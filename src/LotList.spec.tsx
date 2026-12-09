// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LotList } from "./LotList";
import type { DocInfo, Plan } from "./types";

const doc = (name: string, status: DocInfo["status"] = "ok"): DocInfo => ({
  path: `C:/in/${name}`,
  name,
  size: 2048,
  pages: status === "ok" ? 10 : null,
  status,
  modified: 0,
});
const docs = [doc("a.pdf"), doc("roto.pdf", "corrupt"), doc("clave.pdf", "needsPassword"), doc("mala.pdf", "wrongPassword"), doc("vacio.pdf", "zeroPages")];
const plan: Plan = {
  lots: [{ n: 1, docs: [0], pages: 10, estBytes: 2048, exceeds: false }],
  pending: [1, 2, 3, 4],
  stats: { lots: 1, pages: 10, fill: 1, estBytes: 2048, low: 0, exceeds: 0 },
};

afterEach(cleanup);
const show = (onRemove = () => undefined) => render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={onRemove} />);
const status = (text: RegExp) => screen.getByText(text).closest("span")!;

describe("LotList", () => {
  it("separa los lotes y marca los pendientes", () => {
    show();
    expect(screen.getByText(/Lote 1 · 10\/50 págs/)).toBeTruthy();
    expect(screen.getAllByText(/no se unirá/)).toHaveLength(4);
  });
  it("«Dañado» usa tinta neutra, no el ámbar de los protegidos", () => {
    show();
    const dañado = status(/Dañado/);
    expect(dañado.className).toContain("text-muted-foreground");
    expect(dañado.className).not.toContain("text-warn");
    expect(status(/0 páginas/).className).not.toContain("text-warn");
  });
  it("los protegidos (sin contraseña o contraseña errónea) conservan el ámbar", () => {
    show();
    for (const el of screen.getAllByText(/Protegido/)) expect(el.closest("span")!.className).toContain("text-warn");
  });
  it("el icono de un documento dañado tampoco es ámbar", () => {
    show();
    const row = screen.getByTitle("C:/in/roto.pdf").closest("li")!;
    expect(row.querySelector("svg")!.getAttribute("class")).not.toContain("text-warn");
  });
  it("Quitar llama a onRemove con la ruta", async () => {
    const onRemove = vi.fn();
    show(onRemove);
    await userEvent.click(screen.getByRole("button", { name: "Quitar a.pdf" }));
    expect(onRemove).toHaveBeenCalledWith("C:/in/a.pdf");
  });
  it("el botón Quitar tiene objetivo de al menos 40 px y foco visible", () => {
    show();
    const cls = screen.getByRole("button", { name: "Quitar a.pdf" }).className;
    expect(cls).toContain("min-h-10");
    expect(cls).toContain("min-w-10");
    expect(cls).toContain("focus-visible:ring");
  });
  it("con el foco en una fila, Supr la quita", async () => {
    const onRemove = vi.fn();
    show(onRemove);
    const row = screen.getByTitle("C:/in/roto.pdf").closest("li")!;
    row.focus();
    expect(document.activeElement).toBe(row);
    await userEvent.keyboard("{Delete}");
    expect(onRemove).toHaveBeenCalledWith("C:/in/roto.pdf");
  });
  it("otras teclas no quitan nada y los cortes de lote no son enfocables", async () => {
    const onRemove = vi.fn();
    show(onRemove);
    screen.getByTitle("C:/in/a.pdf").closest("li")!.focus();
    await userEvent.keyboard("a{Enter}");
    expect(onRemove).not.toHaveBeenCalled();
    expect(screen.getByText(/Lote 1 ·/).closest("li")!.hasAttribute("tabindex")).toBe(false);
  });
});

describe("LotList · archivo ilegible", () => {
  it("un archivo que no se pudo abrir no se llama «Dañado»", () => {
    const d = [doc("a.pdf"), doc("enuso.pdf", "unreadable")];
    const p: Plan = { ...plan, pending: [1] };
    render(<LotList docs={d} plan={p} maxPages={50} onRemove={() => undefined} />);
    expect(screen.getByText(/No se pudo abrir/)).toBeTruthy();
    expect(screen.queryByText(/Dañado/)).toBeNull();
    cleanup();
  });
});
