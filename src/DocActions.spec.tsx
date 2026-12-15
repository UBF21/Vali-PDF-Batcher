// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DetailsButton, DocFlags, isProtected, PendingStatus, PreviewTrigger } from "./DocActions";
import { tooltipOf } from "./testUi";
import type { DocInfo } from "./types";

const doc = (status: DocInfo["status"] = "ok"): DocInfo => ({ path: "C:/in/a.pdf", name: "a.pdf", size: 1, pages: 1, status, modified: 0 });
afterEach(cleanup);

describe("DocActions (piezas comunes de Lista y Miniaturas)", () => {
  it("solo los protegidos con contraseña usan el ámbar", () => {
    expect(isProtected(doc("needsPassword"))).toBe(true);
    expect(isProtected(doc("wrongPassword"))).toBe(true);
    expect(isProtected(doc("corrupt"))).toBe(false);
    render(<PendingStatus doc={doc("corrupt")} />);
    expect(screen.getByText(/Dañado · no se unirá/).className).not.toContain("text-warn");
  });

  it("PreviewTrigger solo es botón para un documento legible con destino", async () => {
    const onPreview = vi.fn();
    const { rerender } = render(
      <PreviewTrigger doc={doc()} onPreview={onPreview}>
        <span>miniatura</span>
      </PreviewTrigger>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Ampliar miniatura de a.pdf" }));
    expect(onPreview).toHaveBeenCalledWith("C:/in/a.pdf", false);
    rerender(
      <PreviewTrigger doc={doc("corrupt")} onPreview={onPreview}>
        <span>miniatura</span>
      </PreviewTrigger>,
    );
    expect(screen.queryByRole("button")).toBeNull();
    rerender(
      <PreviewTrigger doc={doc()}>
        <span>miniatura</span>
      </PreviewTrigger>,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("DetailsButton pide abrir con el detalle desplegado", async () => {
    const onPreview = vi.fn();
    render(<DetailsButton doc={doc()} onPreview={onPreview} />);
    await userEvent.click(screen.getByRole("button", { name: "Detalles de a.pdf" }));
    expect(onPreview).toHaveBeenCalledWith("C:/in/a.pdf", true);
  });

  it("DocFlags marca solo lectura y duplicado", () => {
    render(<DocFlags doc={{ ...doc(), readOnly: true }} duplicate />);
    expect(screen.getByText("Solo lectura")).toBeTruthy();
    expect(screen.getByText("Duplicado")).toBeTruthy();
  });
});

describe("DocFlags: insignia «Duplicado» clicable", () => {
  it("es el Button de shadcn (no un button a mano), conserva data-dupe-badge y aria-label, y su consejo es un tooltip", async () => {
    const onShow = vi.fn();
    render(<DocFlags doc={doc()} duplicate onShowDuplicates={onShow} />);
    const badge = screen.getByRole("button", { name: /a\.pdf/ });
    expect(badge.getAttribute("data-slot")).toBe("button");
    expect(badge.hasAttribute("data-dupe-badge")).toBe(true);
    expect(badge.hasAttribute("title")).toBe(false);
    expect(await tooltipOf(userEvent, badge)).toMatch(/.+/);
    await userEvent.click(badge);
    expect(onShow).toHaveBeenCalledWith("C:/in/a.pdf");
  });
});

describe("PendingStatus: solo en la nube", () => {
  it("dice «Solo en la nube», que no se unirá y cómo resolverlo", async () => {
    render(<PendingStatus doc={{ path: "C:/in/n.pdf", name: "n.pdf", size: 1, pages: null, status: "cloudOnly", modified: 0 }} />);
    const el = screen.getByText(/Solo en la nube · no se unirá/);
    expect(el.hasAttribute("title")).toBe(false);
    expect(el.tabIndex).toBe(0); // enfocable: el consejo también se lee con el teclado
    expect(await tooltipOf(userEvent, el)).toMatch(/Mantener siempre en este dispositivo/);
  });
});

describe("PendingStatus: en uso por otro programa", () => {
  it("dice «En uso · no se unirá» y cómo resolverlo", async () => {
    render(<PendingStatus doc={{ path: "C:/in/u.pdf", name: "u.pdf", size: 1, pages: null, status: "inUse", modified: 0 }} />);
    const el = screen.getByText(/En uso · no se unirá/);
    expect(el.hasAttribute("title")).toBe(false);
    expect(await tooltipOf(userEvent, el)).toMatch(/Otro programa tiene este archivo abierto/);
  });
});
