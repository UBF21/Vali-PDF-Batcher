// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockIO } from "./ioMock";
import { tooltipOf } from "./testUi";
import type { DocInfo } from "./types";

const mocked = vi.hoisted(() => ({ thumbnail: vi.fn() }));
vi.mock("./api", () => ({ api: { thumbnail: mocked.thumbnail } }));

import { DocThumb } from "./DocThumb";
import { resetThumbService } from "./thumbs";

const doc = (name: string, status: DocInfo["status"] = "ok"): DocInfo => ({ path: `C:/in/${name}`, name, size: 2048, pages: status === "ok" ? 1 : null, status, modified: 7 });
const png = () => new Uint8Array([137, 80, 78, 71]).buffer;
const cell = (name: string) => screen.getByTestId(`thumb-${name}`);

beforeEach(() => {
  MockIO.install();
  resetThumbService();
  let n = 0;
  URL.createObjectURL = () => `blob:thumb-${++n}`;
  URL.revokeObjectURL = () => undefined;
  mocked.thumbnail.mockReset();
  mocked.thumbnail.mockImplementation(() => Promise.resolve(png()));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DocThumb: carga diferida", () => {
  it("no pide nada hasta que entra en la vista, y entonces pide el ancho de su variante", async () => {
    render(<DocThumb doc={doc("a.pdf")} variant="row" />);
    expect(mocked.thumbnail).not.toHaveBeenCalled();
    expect(cell("a.pdf").getAttribute("data-state")).toBe("idle");
    MockIO.show(cell("a.pdf"));
    await waitFor(() => expect(cell("a.pdf").getAttribute("data-state")).toBe("ready"));
    expect(mocked.thumbnail).toHaveBeenCalledTimes(1);
    expect(mocked.thumbnail).toHaveBeenCalledWith("C:/in/a.pdf", 120, undefined);
    const img = cell("a.pdf").querySelector("img")!;
    expect(img.getAttribute("src")).toMatch(/^blob:thumb-/);
    expect(img.getAttribute("alt")).toBe("");
  });

  it("la tarjeta pide 240 px y la ampliada 900", async () => {
    render(
      <>
        <DocThumb doc={doc("t.pdf")} variant="card" />
        <DocThumb doc={doc("z.pdf")} variant="zoom" />
      </>,
    );
    MockIO.show(cell("t.pdf"), cell("z.pdf"));
    await waitFor(() => expect(mocked.thumbnail).toHaveBeenCalledTimes(2));
    expect(mocked.thumbnail.mock.calls.map((c) => c[1]).sort()).toEqual([240, 900]);
  });

  it("anticipa un poco el desplazamiento (margen del observador)", () => {
    render(<DocThumb doc={doc("a.pdf")} variant="row" />);
    expect(MockIO.options.some((o) => /px/.test(String(o.rootMargin)))).toBe(true);
  });

  it("solo hay 3 peticiones a la vez y lo que sale de vista antes de empezar se cancela", async () => {
    const resolvers: (() => void)[] = [];
    mocked.thumbnail.mockImplementation(() => new Promise<ArrayBuffer>((res) => resolvers.push(() => res(png()))));
    const names = ["a", "b", "c", "d", "e"].map((n) => `${n}.pdf`);
    render(
      <>
        {names.map((n) => (
          <DocThumb key={n} doc={doc(n)} variant="row" />
        ))}
      </>,
    );
    MockIO.show(...names.map(cell));
    expect(mocked.thumbnail).toHaveBeenCalledTimes(3);
    MockIO.hide(cell("d.pdf"));
    resolvers[0]();
    await waitFor(() => expect(mocked.thumbnail).toHaveBeenCalledTimes(4));
    expect(mocked.thumbnail.mock.calls.map((c) => c[0])).toEqual(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf", "C:/in/e.pdf"]);
    expect(cell("d.pdf").getAttribute("data-state")).toBe("idle");
  });

  it("una miniatura ya cargada no se vuelve a pedir al volver a montar la fila (cambio de vista)", async () => {
    const first = render(<DocThumb doc={doc("a.pdf")} variant="row" />);
    MockIO.show(cell("a.pdf"));
    await waitFor(() => expect(cell("a.pdf").getAttribute("data-state")).toBe("ready"));
    first.unmount();
    render(<DocThumb doc={doc("a.pdf")} variant="row" />);
    MockIO.show(cell("a.pdf"));
    await waitFor(() => expect(cell("a.pdf").getAttribute("data-state")).toBe("ready"));
    expect(mocked.thumbnail).toHaveBeenCalledTimes(1);
  });
});

describe("DocThumb: estados", () => {
  it("mientras carga muestra un esqueleto que respeta el movimiento reducido", () => {
    mocked.thumbnail.mockImplementation(() => new Promise(() => undefined));
    render(<DocThumb doc={doc("a.pdf")} variant="card" />);
    MockIO.show(cell("a.pdf"));
    expect(cell("a.pdf").getAttribute("data-state")).toBe("loading");
    const sk = cell("a.pdf").querySelector("[data-slot=skeleton]")!;
    expect(sk.className).toContain("motion-reduce:animate-none");
  });

  it("si el motor falla muestra el icono de documento con el motivo y no rompe", async () => {
    mocked.thumbnail.mockRejectedValue("PDF dañado: formato inválido");
    render(<DocThumb doc={doc("a.pdf")} variant="row" />);
    MockIO.show(cell("a.pdf"));
    await waitFor(() => expect(cell("a.pdf").getAttribute("data-state")).toBe("error"));
    expect(cell("a.pdf").querySelector("img")).toBeNull();
    expect(cell("a.pdf").hasAttribute("title")).toBe(false);
    const tip = await tooltipOf(userEvent, cell("a.pdf"));
    expect(tip).toContain("No se pudo generar la miniatura");
    expect(tip).toContain("dañado");
  });

  it("un protegido muestra el candado, sin pedir nada, y avisa que no hay miniatura hasta desbloquear", () => {
    for (const status of ["needsPassword", "wrongPassword"] as const) {
      const { unmount } = render(<DocThumb doc={doc("p.pdf", status)} variant="card" />);
      MockIO.show(cell("p.pdf"));
      expect(cell("p.pdf").getAttribute("data-state")).toBe("locked");
      expect(screen.getByLabelText("Protegido: sin miniatura hasta desbloquear")).toBeTruthy();
      expect(mocked.thumbnail).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("un dañado o vacío muestra el icono de error sin pedir nada", () => {
    for (const status of ["corrupt", "unreadable", "zeroPages"] as const) {
      const { unmount } = render(<DocThumb doc={doc("x.pdf", status)} variant="row" />);
      MockIO.show(cell("x.pdf"));
      expect(cell("x.pdf").getAttribute("data-state")).toBe("unavailable");
      unmount();
    }
    expect(mocked.thumbnail).not.toHaveBeenCalled();
  });

  it("al desbloquear (pasa a ok y llega la contraseña) se pide la miniatura con ella", async () => {
    const { rerender } = render(<DocThumb doc={doc("p.pdf", "needsPassword")} variant="card" />);
    MockIO.show(cell("p.pdf"));
    expect(mocked.thumbnail).not.toHaveBeenCalled();
    rerender(<DocThumb doc={doc("p.pdf", "ok")} password="clave" variant="card" />);
    MockIO.show(cell("p.pdf"));
    await waitFor(() => expect(cell("p.pdf").getAttribute("data-state")).toBe("ready"));
    expect(mocked.thumbnail).toHaveBeenCalledWith("C:/in/p.pdf", 240, "clave");
  });

  it("la zona ampliada (zoom) pide en cuanto se monta, sin esperar al observador", async () => {
    render(<DocThumb doc={doc("a.pdf")} variant="zoom" alt="Página 1 de a.pdf" />);
    await waitFor(() => expect(cell("a.pdf").getAttribute("data-state")).toBe("ready"));
    expect(cell("a.pdf").querySelector("img")!.getAttribute("alt")).toBe("Página 1 de a.pdf");
  });
});
