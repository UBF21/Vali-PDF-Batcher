// @vitest-environment jsdom
// Vista previa de «Tamaño de página»: tarjetas, cálculo bajo demanda, «Calculando…», carreras, caché y fallo.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "./i18n";
import { clearSizeCache, type PageSize } from "./pageSizes";
import { afterPages, SizePreview } from "./SizePreview";
import type { DocInfo } from "./types";

const pageSizes = vi.fn<(path: string, password?: string) => Promise<PageSize[]>>();
vi.mock("./api", () => ({ api: { pageSizes: (p: string, pw?: string) => pageSizes(p, pw) } }));

const A4: PageSize = [595.28, 841.89];
const LETTER: PageSize = [612, 792];
const doc = (name: string, extra: Partial<DocInfo> = {}): DocInfo => ({ path: `C:/in/${name}`, name, size: 10, pages: 2, status: "ok", modified: 1, ...extra });
const view = (docs: DocInfo[], over: Partial<React.ComponentProps<typeof SizePreview>> = {}) => (
  <SizePreview docs={docs} target="a4" mode="fit" keepOrientation {...over} />
);

beforeEach(() => {
  changeLanguage("es");
  clearSizeCache();
  pageSizes.mockReset();
});
afterEach(cleanup);

describe("SizePreview", () => {
  it("muestra las tarjetas «Antes» y «Después» y el aviso de la hoja índice", () => {
    pageSizes.mockResolvedValue([A4]);
    render(view([doc("a.pdf")]));
    expect(screen.getByRole("group", { name: "Antes" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Después" })).toBeTruthy();
    expect(screen.getByText("La hoja índice usará el mismo tamaño.")).toBeTruthy();
  });

  it("el dibujo «Después» respeta la orientación: la hoja apaisada sigue apaisada, y con «Forzar vertical» sale vertical", () => {
    pageSizes.mockResolvedValue([A4]);
    const landscape = () => screen.getAllByTestId("after-page").map((g) => g.getAttribute("data-landscape"));
    const { rerender } = render(view([doc("a.pdf")]));
    expect(landscape()).toEqual(["false", "true", "false"]);
    rerender(view([doc("a.pdf")], { keepOrientation: false }));
    expect(landscape()).toEqual(["false", "false", "false"]);
  });

  it("las hojas del dibujo caben en el lienzo de 96 × 56 y no se pisan", () => {
    for (const keep of [true, false]) {
      const pages = afterPages(keep);
      for (const [x, y, w, h] of pages) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(x + w).toBeLessThanOrEqual(96);
        expect(y + h).toBeLessThanOrEqual(56);
      }
      pages.slice(1).forEach(([x], i) => expect(x).toBeGreaterThanOrEqual(pages[i][0] + pages[i][2]));
    }
  });

  it("dice «Calculando…» y luego cuántas páginas se ajustarán", async () => {
    pageSizes.mockResolvedValue([A4, LETTER]);
    render(view([doc("a.pdf"), doc("b.pdf")]));
    expect(screen.getByRole("status").textContent).toContain("Calculando…");
    expect((await screen.findByTestId("size-count")).textContent).toBe("Se ajustarán 2 de 4 páginas.");
    expect(screen.queryByText("Calculando…")).toBeNull();
  });

  it("en inglés usa el texto en inglés", async () => {
    changeLanguage("en");
    pageSizes.mockResolvedValue([A4, LETTER]);
    render(view([doc("a.pdf")]));
    expect((await screen.findByTestId("size-count")).textContent).toBe("1 of 2 pages will be adjusted.");
    expect(screen.getByRole("group", { name: "Before" })).toBeTruthy();
  });

  it("si todas las páginas ya tienen el tamaño lo dice en vez de «0 de N»", async () => {
    pageSizes.mockResolvedValue([A4, A4]);
    render(view([doc("a.pdf")]));
    expect((await screen.findByTestId("size-count")).textContent).toBe("Todas las páginas ya tienen ese tamaño.");
  });

  it("cambiar el tamaño o el modo recalcula sin volver a leer los documentos (caché por ruta, peso y fecha)", async () => {
    pageSizes.mockResolvedValue([A4, LETTER]);
    const docs = [doc("a.pdf")];
    const { rerender } = render(view(docs));
    await screen.findByTestId("size-count");
    rerender(view(docs, { target: "letter" }));
    expect((await screen.findByTestId("size-count")).textContent).toBe("Se ajustarán 1 de 2 páginas.");
    rerender(view([doc("a.pdf")], { mode: "fill" }));
    await screen.findByTestId("size-count");
    expect(pageSizes).toHaveBeenCalledTimes(1);
    // Si el archivo cambia (otra fecha), se vuelve a leer.
    rerender(view([doc("a.pdf", { modified: 2 })]));
    await screen.findByTestId("size-count");
    expect(pageSizes).toHaveBeenCalledTimes(2);
  });

  it("ignora la respuesta vieja si la lista cambió mientras tanto (carrera)", async () => {
    let late!: (v: PageSize[]) => void;
    pageSizes.mockImplementationOnce(() => new Promise<PageSize[]>((r) => (late = r)));
    pageSizes.mockResolvedValueOnce([LETTER, LETTER, LETTER]);
    const { rerender } = render(view([doc("a.pdf")]));
    rerender(view([doc("b.pdf")]));
    expect((await screen.findByTestId("size-count")).textContent).toBe("Se ajustarán 3 de 3 páginas.");
    await act(async () => late([A4]));
    expect(screen.getByTestId("size-count").textContent).toBe("Se ajustarán 3 de 3 páginas.");
  });

  it("pasa la contraseña de sesión solo de ese documento", async () => {
    pageSizes.mockResolvedValue([A4]);
    render(view([doc("a.pdf")], { passwords: { "C:/in/a.pdf": "clave", "C:/in/otro.pdf": "x" } }));
    await screen.findByTestId("size-count");
    expect(pageSizes).toHaveBeenCalledWith("C:/in/a.pdf", "clave");
  });

  it("descuenta las páginas omitidas y no cuenta los documentos con problemas", async () => {
    pageSizes.mockResolvedValue([A4, LETTER]);
    render(view([doc("a.pdf", { omitPages: [2] }), doc("roto.pdf", { status: "corrupt" })]));
    expect((await screen.findByTestId("size-count")).textContent).toBe("Todas las páginas ya tienen ese tamaño.");
    expect(pageSizes).toHaveBeenCalledTimes(1);
  });

  it("si el cálculo falla oculta la cifra y el resto de la vista sigue", async () => {
    pageSizes.mockRejectedValue("no se pudo leer");
    render(view([doc("a.pdf")]));
    await act(async () => undefined);
    expect(screen.queryByTestId("size-count")).toBeNull();
    expect(screen.queryByText("Calculando…")).toBeNull();
    expect(screen.getByRole("group", { name: "Después" })).toBeTruthy();
    expect(screen.getByText("La hoja índice usará el mismo tamaño.")).toBeTruthy();
  });

  it("sin documentos no pide nada ni muestra cifra", () => {
    render(view([]));
    expect(pageSizes).not.toHaveBeenCalled();
    expect(screen.queryByTestId("size-count")).toBeNull();
    expect(screen.queryByText("Calculando…")).toBeNull();
  });
});
