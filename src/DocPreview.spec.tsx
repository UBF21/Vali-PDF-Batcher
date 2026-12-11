// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockIO } from "./ioMock";
import type { DocInfo, DocumentDetails } from "./types";

const mocked = vi.hoisted(() => ({ thumbnail: vi.fn(), documentDetails: vi.fn() }));
vi.mock("./api", () => ({ api: { thumbnail: mocked.thumbnail, documentDetails: mocked.documentDetails } }));

import { DocPreview, type PreviewTarget } from "./DocPreview";
import { resetThumbService } from "./thumbs";

const doc = (name: string, status: DocInfo["status"] = "ok"): DocInfo => ({ path: `C:/in/${name}`, name, size: 1536, pages: status === "ok" ? 1 : null, status, modified: 7 });
const docs = [doc("a.pdf"), doc("b.pdf"), doc("c.pdf", "needsPassword")];
const details: DocumentDetails = {
  pages: 1,
  pageWidthPt: 595.3,
  pageHeightPt: 841.9,
  pageFormat: "A4",
  pdfVersion: "1.4",
  encrypted: false,
  encryption: null,
  locked: false,
  problem: null,
  size: 1536,
  modified: 1_700_000_000,
};

function setup(target: PreviewTarget | null, extra: Partial<Parameters<typeof DocPreview>[0]> = {}) {
  const onTarget = vi.fn();
  const onClose = vi.fn();
  const view = render(<DocPreview docs={docs} target={target} onTarget={onTarget} onClose={onClose} passwordFor={() => undefined} {...extra} />);
  return { onTarget, onClose, ...view };
}

beforeEach(() => {
  MockIO.install();
  resetThumbService();
  let n = 0;
  URL.createObjectURL = () => `blob:zoom-${++n}`;
  URL.revokeObjectURL = () => undefined;
  mocked.thumbnail.mockReset();
  mocked.thumbnail.mockImplementation(() => Promise.resolve(new Uint8Array([1]).buffer));
  mocked.documentDetails.mockReset();
  mocked.documentDetails.mockResolvedValue(details);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DocPreview: miniatura ampliada", () => {
  it("no muestra nada sin objetivo", () => {
    setup(null);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocked.thumbnail).not.toHaveBeenCalled();
  });

  it("abre un diálogo con el nombre, la página 1 a mayor tamaño y texto alternativo", async () => {
    setup({ path: "C:/in/a.pdf", details: false });
    const dialog = await screen.findByRole("dialog", { name: "a.pdf" });
    const img = await within(dialog).findByRole("img", { name: "Página 1 de a.pdf" });
    expect(img.getAttribute("src")).toMatch(/^blob:zoom-/);
    expect(mocked.thumbnail).toHaveBeenCalledWith("C:/in/a.pdf", 900, undefined);
    expect(within(dialog).getByText("1 de 3")).toBeTruthy();
  });

  it("Esc cierra y avisa", async () => {
    const { onClose } = setup({ path: "C:/in/a.pdf", details: false });
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("el botón Cerrar también cierra", async () => {
    const { onClose } = setup({ path: "C:/in/a.pdf", details: false });
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("las flechas del teclado y los botones navegan entre documentos", async () => {
    const { onTarget } = setup({ path: "C:/in/a.pdf", details: false });
    await screen.findByRole("dialog");
    await userEvent.keyboard("{ArrowRight}");
    expect(onTarget).toHaveBeenLastCalledWith({ path: "C:/in/b.pdf", details: false });
    await userEvent.click(screen.getByRole("button", { name: "Documento siguiente" }));
    expect(onTarget).toHaveBeenCalledTimes(2);
    // En el primero no hay anterior: el botón está desactivado y la flecha no hace nada.
    expect((screen.getByRole("button", { name: "Documento anterior" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.keyboard("{ArrowLeft}");
    expect(onTarget).toHaveBeenCalledTimes(2);
  });

  it("en el último, siguiente está desactivado; la flecha izquierda vuelve al anterior", async () => {
    const { onTarget } = setup({ path: "C:/in/c.pdf", details: false });
    await screen.findByRole("dialog");
    expect((screen.getByRole("button", { name: "Documento siguiente" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.keyboard("{ArrowLeft}");
    expect(onTarget).toHaveBeenCalledWith({ path: "C:/in/b.pdf", details: false });
  });

  it("un protegido sin desbloquear no pide miniatura y explica qué hacer", async () => {
    setup({ path: "C:/in/c.pdf", details: false });
    const dialog = await screen.findByRole("dialog", { name: "c.pdf" });
    expect(within(dialog).getByText(/Protegido con contraseña/)).toBeTruthy();
    expect(mocked.thumbnail).not.toHaveBeenCalled();
  });

  it("al devolver el foco, lo lleva al botón del documento que se estaba viendo", async () => {
    const trigger = document.createElement("button");
    trigger.setAttribute("data-preview-trigger", "C:/in/b.pdf");
    document.body.appendChild(trigger);
    const { rerender, onClose, onTarget } = setup({ path: "C:/in/b.pdf", details: false });
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    rerender(<DocPreview docs={docs} target={null} onTarget={onTarget} onClose={onClose} passwordFor={() => undefined} />);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    trigger.remove();
  });

  it("si no hay botón de miniatura, devuelve el foco al elemento que abrió la ampliada (p. ej. «Detalles»)", async () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    const { rerender, onClose, onTarget } = setup(null);
    rerender(<DocPreview docs={docs} target={{ path: "C:/in/a.pdf", details: true }} onTarget={onTarget} onClose={onClose} passwordFor={() => undefined} />);
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    rerender(<DocPreview docs={docs} target={null} onTarget={onTarget} onClose={onClose} passwordFor={() => undefined} />);
    await waitFor(() => expect(document.activeElement).toBe(opener));
    opener.remove();
  });
});

describe("DocPreview: panel de detalle", () => {
  it("empieza cerrado con «Detalles» y no pide nada hasta abrirlo", async () => {
    setup({ path: "C:/in/a.pdf", details: false });
    const toggle = await screen.findByRole("button", { name: "Detalles" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(mocked.documentDetails).not.toHaveBeenCalled();
  });

  it("al abrirlo muestra páginas, tamaño de página con formato, versión, cifrado, fecha y peso", async () => {
    const { onTarget } = setup({ path: "C:/in/a.pdf", details: true });
    const panel = await screen.findByRole("region", { name: "Detalles de a.pdf" });
    await within(panel).findByText("1 pág");
    expect(within(panel).getByText("595 × 842 pt (A4)")).toBeTruthy();
    expect(within(panel).getByText("1.4")).toBeTruthy();
    expect(within(panel).getByText("No")).toBeTruthy();
    expect(within(panel).getByText("1,5 KB")).toBeTruthy();
    expect(within(panel).getByText(/2023/)).toBeTruthy();
    expect(within(panel).getByText("C:/in/a.pdf")).toBeTruthy();
    expect(mocked.documentDetails).toHaveBeenCalledWith("C:/in/a.pdf", undefined);
    await userEvent.click(screen.getByRole("button", { name: "Detalles" }));
    expect(onTarget).toHaveBeenCalledWith({ path: "C:/in/a.pdf", details: false });
  });

  it("un cifrado desbloqueado indica el algoritmo y manda la contraseña; sin ella dice que requiere contraseña", async () => {
    mocked.documentDetails.mockResolvedValueOnce({ ...details, encrypted: true, encryption: "AES-256" });
    const first = setup({ path: "C:/in/a.pdf", details: true }, { passwordFor: () => "clave" });
    const panel = await screen.findByRole("region", { name: "Detalles de a.pdf" });
    await within(panel).findByText("Sí · AES-256");
    expect(mocked.documentDetails).toHaveBeenCalledWith("C:/in/a.pdf", "clave");
    first.unmount();
    mocked.documentDetails.mockResolvedValueOnce({ ...details, pages: null, pageWidthPt: null, pageHeightPt: null, pageFormat: null, pdfVersion: null, encrypted: true, encryption: "AES-256", locked: true });
    setup({ path: "C:/in/c.pdf", details: true });
    const locked = await screen.findByRole("region", { name: "Detalles de c.pdf" });
    await within(locked).findByText("Sí · AES-256 · requiere contraseña");
    expect(within(locked).getAllByText("—").length).toBeGreaterThanOrEqual(3);
  });

  it("si el documento está dañado muestra el motivo en vez de datos inventados", async () => {
    mocked.documentDetails.mockResolvedValueOnce({ ...details, pages: null, pageWidthPt: null, pageHeightPt: null, pageFormat: null, pdfVersion: null, problem: "PDF dañado: formato inválido" });
    setup({ path: "C:/in/a.pdf", details: true });
    const panel = await screen.findByRole("region", { name: "Detalles de a.pdf" });
    await within(panel).findByText(/PDF dañado/);
  });

  it("si el motor falla lo dice sin romper el diálogo", async () => {
    mocked.documentDetails.mockRejectedValueOnce("el archivo ya no existe");
    setup({ path: "C:/in/a.pdf", details: true });
    const panel = await screen.findByRole("region", { name: "Detalles de a.pdf" });
    await within(panel).findByText(/No se pudieron leer los detalles/);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
