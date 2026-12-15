// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LotGrid } from "./LotGrid";
import { resetThumbService } from "./thumbs";
import { tooltipOf } from "./testUi";
import type { DocInfo, Plan } from "./types";

const mocked = vi.hoisted(() => ({ thumbnail: vi.fn() }));
vi.mock("./api", () => ({ api: { thumbnail: mocked.thumbnail } }));

const doc = (name: string, status: DocInfo["status"] = "ok", pages = 10): DocInfo => ({
  path: `C:/in/${name}`,
  name,
  size: 2048,
  pages: status === "ok" ? pages : null,
  status,
  modified: 0,
});
const docs = [doc("a.pdf", "ok", 1), doc("b.pdf", "ok", 8), doc("c.pdf", "ok", 20), doc("roto.pdf", "corrupt"), doc("clave.pdf", "needsPassword")];
const plan: Plan = {
  lots: [
    { n: 1, docs: [0, 1], pages: 9, estBytes: 4096, exceeds: false },
    { n: 2, docs: [2], pages: 20, estBytes: 2048, exceeds: false },
  ],
  pending: [3, 4],
  stats: { lots: 2, pages: 29, fill: 1, estBytes: 6144, low: 0, exceeds: 0 },
};

beforeEach(() => {
  resetThumbService();
  URL.createObjectURL = () => "blob:card";
  URL.revokeObjectURL = () => undefined;
  mocked.thumbnail.mockReset();
  mocked.thumbnail.mockImplementation(() => Promise.resolve(new Uint8Array([1]).buffer));
});
afterEach(cleanup);

const show = (over: Partial<Parameters<typeof LotGrid>[0]> = {}) =>
  render(<LotGrid docs={docs} plan={plan} maxPages={50} onRemove={() => undefined} {...over} />);
const card = (name: string) => screen.getByText(name, { selector: "[data-slot=card-name]" }).closest("li")!;

describe("LotGrid: agrupación como la lista", () => {
  it("pendientes arriba con su cabecera, y cada lote bajo su chip de corte con las mismas cifras", () => {
    show();
    const region = screen.getByRole("group", { name: "Documentos por lote" });
    const text = region.textContent ?? "";
    expect(text.indexOf("Pendientes · 2")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Pendientes · 2")).toBeLessThan(text.indexOf("Lote 1"));
    expect(text.indexOf("roto.pdf")).toBeLessThan(text.indexOf("Lote 1"));
    expect(text.indexOf("Lote 1")).toBeLessThan(text.indexOf("a.pdf"));
    expect(text.indexOf("b.pdf")).toBeLessThan(text.indexOf("Lote 2"));
    expect(screen.getByText(/Lote 1 · 9\/50 págs/)).toBeTruthy();
    expect(screen.getByText(/Lote 2 · 20\/50 págs/)).toBeTruthy();
  });

  it("cada lote es una lista de tarjetas con nombre accesible", () => {
    show();
    const lists = screen.getAllByRole("list");
    expect(lists.map((l) => l.getAttribute("aria-label"))).toEqual(["Pendientes", "Lote 1", "Lote 2"]);
    expect(within(lists[1]).getAllByRole("listitem")).toHaveLength(2);
  });

  it("la tarjeta muestra orden, páginas y peso, y el rango de páginas dentro del lote", () => {
    show();
    const b = card("b.pdf");
    expect(within(b).getByText("2")).toBeTruthy(); // orden dentro del lote
    expect(within(b).getByText("8 págs")).toBeTruthy();
    expect(within(b).getByText("2,0 KB")).toBeTruthy();
    expect(within(b).getByText("Págs 2–9")).toBeTruthy();
    expect(within(card("a.pdf")).getByText("Pág 1")).toBeTruthy();
  });

  it("las tarjetas se apilan según las páginas del documento, como en el diseño", () => {
    show();
    expect(card("a.pdf").querySelector("[data-stack]")!.getAttribute("data-stack")).toBe("1");
    expect(card("b.pdf").querySelector("[data-stack]")!.getAttribute("data-stack")).toBe("2");
    expect(card("c.pdf").querySelector("[data-stack]")!.getAttribute("data-stack")).toBe("3");
  });

  it("los pendientes: protegido con candado y su campo de contraseña, dañado con su aviso, ninguno entra en un lote", () => {
    show({ onTryPassword: vi.fn() });
    const locked = card("clave.pdf");
    expect(within(locked).getByLabelText("Protegido: sin miniatura hasta desbloquear")).toBeTruthy();
    expect(within(locked).getByLabelText("Contraseña de clave.pdf")).toBeTruthy();
    expect(within(locked).getByText(/Protegido · no se unirá/)).toBeTruthy();
    expect(within(card("roto.pdf")).getByText(/Dañado · no se unirá/)).toBeTruthy();
  });
});

describe("LotGrid: miniaturas", () => {
  it("pide 240 px solo para los legibles, y no para protegidos ni dañados", async () => {
    show();
    await waitFor(() => expect(mocked.thumbnail).toHaveBeenCalledTimes(3));
    for (const c of mocked.thumbnail.mock.calls) expect(c[1]).toBe(240);
    expect(mocked.thumbnail.mock.calls.map((c) => c[0]).sort()).toEqual(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]);
  });

  it("la miniatura de la tarjeta es un botón «Ampliar miniatura de …»", async () => {
    const onPreview = vi.fn();
    show({ onPreview });
    await userEvent.click(screen.getByRole("button", { name: "Ampliar miniatura de b.pdf" }));
    expect(onPreview).toHaveBeenCalledWith("C:/in/b.pdf", false);
    expect(screen.getByRole("button", { name: "Ampliar miniatura de b.pdf" }).getAttribute("data-preview-trigger")).toBe("C:/in/b.pdf");
  });

  it("«Detalles» por tarjeta, también en los pendientes", async () => {
    const onPreview = vi.fn();
    show({ onPreview });
    await userEvent.click(screen.getByRole("button", { name: "Detalles de a.pdf" }));
    await userEvent.click(screen.getByRole("button", { name: "Detalles de clave.pdf" }));
    expect(onPreview.mock.calls).toEqual([
      ["C:/in/a.pdf", true],
      ["C:/in/clave.pdf", true],
    ]);
  });

  it("un documento desbloqueado pide su miniatura con la contraseña de sesión", async () => {
    show({ passwordFor: (p) => (p.endsWith("c.pdf") ? "clave" : undefined) });
    await waitFor(() => expect(mocked.thumbnail).toHaveBeenCalledTimes(3));
    expect(mocked.thumbnail).toHaveBeenCalledWith("C:/in/c.pdf", 240, "clave");
  });
});

describe("LotGrid: las mismas acciones que la lista", () => {
  it("casilla de selección con nombre accesible y estado", async () => {
    const onToggle = vi.fn();
    show({ selected: new Set(["C:/in/a.pdf"]), onToggle });
    expect(screen.getByRole("checkbox", { name: "Seleccionar a.pdf" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "Seleccionar b.pdf" }).getAttribute("aria-checked")).toBe("false");
    await userEvent.click(screen.getByRole("checkbox", { name: "Seleccionar b.pdf" }));
    expect(onToggle).toHaveBeenCalledWith("C:/in/b.pdf");
    expect(screen.getAllByRole("checkbox")).toHaveLength(5);
  });

  it("quitar (papelera) y abrir ubicación por tarjeta, con objetivo de 40 px y tooltip", async () => {
    const onRemove = vi.fn();
    const onReveal = vi.fn();
    show({ onRemove, onReveal });
    const trash = screen.getByRole("button", { name: "Quitar c.pdf" });
    expect(trash.hasAttribute("title")).toBe(false);
    expect(await tooltipOf(userEvent, trash)).toBe("Quitar c.pdf");
    expect(trash.className).toContain("size-10");
    await userEvent.click(trash);
    expect(onRemove).toHaveBeenCalledWith("C:/in/c.pdf");
    await userEvent.click(screen.getByRole("button", { name: "Abrir ubicación de c.pdf" }));
    expect(onReveal).toHaveBeenCalledWith("C:/in/c.pdf");
  });

  it("con la tarjeta enfocada, Supr la quita; dentro del campo de contraseña no", async () => {
    const onRemove = vi.fn();
    show({ onRemove, onTryPassword: vi.fn() });
    await userEvent.type(screen.getByLabelText("Contraseña de clave.pdf"), "ab{Delete}");
    expect(onRemove).not.toHaveBeenCalled();
    card("b.pdf").focus();
    await userEvent.keyboard("{Delete}");
    expect(onRemove).toHaveBeenCalledWith("C:/in/b.pdf");
  });

  it("las tarjetas son enfocables y los duplicados y solo lectura se marcan", () => {
    const d = [{ ...doc("a.pdf"), readOnly: true }, doc("b.pdf")];
    const p: Plan = { lots: [{ n: 1, docs: [0, 1], pages: 20, estBytes: 1, exceeds: true }], pending: [], stats: plan.stats };
    render(<LotGrid docs={d} plan={p} maxPages={50} onRemove={() => undefined} duplicates={new Set(["C:/in/b.pdf"])} />);
    expect(card("a.pdf").tabIndex).toBe(0);
    expect(within(card("a.pdf")).getByText("Solo lectura")).toBeTruthy();
    expect(within(card("b.pdf")).getByText("Duplicado")).toBeTruthy();
    expect(screen.getByText(/excede el límite/)).toBeTruthy();
  });

  it("las acciones que aparecen al pasar el ratón también aparecen con el foco del teclado", () => {
    show({ onReveal: () => undefined, onPreview: () => undefined });
    const actions = card("a.pdf").querySelector("[data-slot=card-actions]")!;
    expect(actions.className).toContain("group-focus-within:opacity-100");
    expect(actions.className).toContain("group-hover:opacity-100");
  });

  it("con el orden manual las tarjetas de un lote ofrecen Subir y Bajar", async () => {
    const onMove = vi.fn();
    show({ onMove });
    await userEvent.click(within(card("a.pdf")).getByRole("button", { name: "Bajar a.pdf" }));
    expect(onMove).toHaveBeenCalledWith("C:/in/a.pdf", 1);
  });

  it("las acciones no se superponen a la miniatura: van en su propia fila, fuera de la hoja", () => {
    show({ onReveal: () => undefined, onPreview: () => undefined });
    const c = card("a.pdf");
    const actions = c.querySelector("[data-slot=card-actions]")!;
    expect(actions.className).not.toMatch(/(^|s)absolute(s|$)/);
    expect(c.querySelector("[data-slot=card-sheet]")!.contains(actions)).toBe(false);
    // Siguen siendo tres botones con nombre, operables con el teclado.
    expect(within(actions as HTMLElement).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Detalles de a.pdf",
      "Abrir ubicación de a.pdf",
      "Quitar a.pdf",
    ]);
  });
});
