// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePastedPaths, usePastedPaths } from "./paste";

afterEach(cleanup);

describe("parsePastedPaths (spec §5.1: pegar rutas)", () => {
  it("una ruta por línea, con o sin comillas, sin espacios sobrantes", () => {
    const text = '  C:\\in\\a.pdf  \r\n"C:\\in\\con espacio\\b.pdf"\n\n  \nD:/otra/carpeta\n';
    expect(parsePastedPaths(text)).toEqual(["C:\\in\\a.pdf", "C:\\in\\con espacio\\b.pdf", "D:/otra/carpeta"]);
  });
  it("descarta lo que no es una ruta completa (texto cualquiera, relativas, de red)", () => {
    expect(parsePastedPaths("hola mundo\nfactura.pdf\n..\\x.pdf\n\\\\srv\\c\\a.pdf\nhttps://x.com/a.pdf")).toEqual([]);
  });
  it("quita duplicados conservando el orden", () => {
    expect(parsePastedPaths("C:\\a.pdf\nC:\\b.pdf\nC:\\a.pdf")).toEqual(["C:\\a.pdf", "C:\\b.pdf"]);
  });
});

function Host({ onPaths }: { onPaths: (p: string[]) => void }) {
  usePastedPaths(onPaths);
  return <input aria-label="campo" />;
}
const paste = (target: Element | Document, text: string) => {
  const e = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: { getData: (t: string) => string } };
  e.clipboardData = { getData: () => text };
  target.dispatchEvent(e);
  return e;
};

describe("usePastedPaths", () => {
  it("al pegar rutas fuera de un campo de texto las agrega", () => {
    const onPaths = vi.fn();
    render(<Host onPaths={onPaths} />);
    const e = paste(document.body, "C:\\in\\a.pdf\nC:\\in\\b.pdf");
    expect(onPaths).toHaveBeenCalledWith(["C:\\in\\a.pdf", "C:\\in\\b.pdf"]);
    expect(e.defaultPrevented).toBe(true);
  });
  it("dentro de un campo de texto el pegado es del campo", () => {
    const onPaths = vi.fn();
    render(<Host onPaths={onPaths} />);
    paste(screen.getByLabelText("campo"), "C:\\in\\a.pdf");
    expect(onPaths).not.toHaveBeenCalled();
  });
  it("si lo pegado no son rutas no hace nada ni impide el pegado normal", () => {
    const onPaths = vi.fn();
    render(<Host onPaths={onPaths} />);
    const e = paste(document.body, "hola");
    expect(onPaths).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
  });
  it("deja de escuchar al desmontar", () => {
    const onPaths = vi.fn();
    const { unmount } = render(<Host onPaths={onPaths} />);
    unmount();
    paste(document.body, "C:\\in\\a.pdf");
    expect(onPaths).not.toHaveBeenCalled();
  });
});
