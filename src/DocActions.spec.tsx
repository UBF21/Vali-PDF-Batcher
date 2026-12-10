// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DetailsButton, DocFlags, isProtected, PendingStatus, PreviewTrigger } from "./DocActions";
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
