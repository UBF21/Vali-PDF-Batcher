// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockIO } from "./ioMock";
import type { DocInfo, DocumentDetails } from "./types";

const mocked = vi.hoisted(() => ({ thumbnail: vi.fn(), documentDetails: vi.fn(), revealPath: vi.fn() }));
vi.mock("./api", () => ({ api: mocked }));

import { DocPreview } from "./DocPreview";
import { resetThumbService } from "./thumbs";

const doc = (name: string, status: DocInfo["status"] = "ok"): DocInfo => ({ path: `C:/in/${name}`, name, size: 1536, pages: status === "ok" ? 2 : null, status, modified: 7 });
const details: DocumentDetails = {
  pages: 2, pageWidthPt: 842, pageHeightPt: 595, pageFormat: "A4", pdfVersion: "1.7", encrypted: false, encryption: null,
  locked: false, problem: null, size: 1536, modified: 1_700_000_000, title: "Informe", author: "Ana",
};

function setup(d: DocInfo, extra: Partial<Parameters<typeof DocPreview>[0]> = {}) {
  return render(<DocPreview docs={[d]} target={{ path: d.path, details: true }} onTarget={vi.fn()} onClose={vi.fn()} passwordFor={() => undefined} {...extra} />);
}

beforeEach(() => {
  MockIO.install();
  resetThumbService();
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => undefined;
  mocked.thumbnail.mockReset().mockResolvedValue(new Uint8Array([1]).buffer);
  mocked.documentDetails.mockReset().mockResolvedValue(details);
  mocked.revealPath.mockReset();
});
afterEach(cleanup);

describe("DocPreview: información agrupada", () => {
  it("muestra orientación, bytes y metadatos del PDF cuando existen", async () => {
    setup(doc("a.pdf"));
    const panel = await screen.findByRole("region", { name: "Detalles de a.pdf" });
    await within(panel).findByText("Horizontal");
    expect(within(panel).getByText("1.536 bytes")).toBeTruthy();
    expect(within(panel).getByText("Informe")).toBeTruthy();
    expect(within(panel).getByText("Ana")).toBeTruthy();
  });

  it("la pestaña Lote indica posición, páginas y cortes; sin plan dice que no se unirá", async () => {
    const placement = { lot: 3, order: 2, inLot: 4, startPage: 5, endPage: 6, opensLot: false, closesLot: true };
    setup(doc("a.pdf"), { placementFor: () => placement });
    const panel = await screen.findByRole("region", { name: "Detalles de a.pdf" });
    await userEvent.click(await within(panel).findByRole("tab", { name: "Lote" }));
    expect(within(panel).getByText("2 de 4")).toBeTruthy();
    expect(within(panel).getByText("5–6")).toBeTruthy();
    expect(within(panel).getByText("Cierra el lote 3")).toBeTruthy();
    expect(screen.getByText("Sellado en Lote 3")).toBeTruthy();
    cleanup();
    setup(doc("a.pdf"));
    await userEvent.click(await screen.findByRole("tab", { name: "Lote" }));
    expect(screen.getByText(/no se unirá/)).toBeTruthy();
  });

  it("un error de detalles se puede reintentar", async () => {
    mocked.documentDetails.mockRejectedValueOnce("fallo");
    setup(doc("a.pdf"));
    await userEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    await screen.findByText("Horizontal");
    expect(mocked.documentDetails).toHaveBeenCalledTimes(2);
  });
});

describe("DocPreview: protegido y visor", () => {
  it("un protegido permite escribir la contraseña en el propio visor", async () => {
    const onUnlock = vi.fn();
    setup(doc("c.pdf", "needsPassword"), { onUnlock });
    await userEvent.type(await screen.findByLabelText("Contraseña de c.pdf"), "clave");
    await userEvent.click(screen.getByRole("button", { name: "Desbloquear" }));
    expect(onUnlock).toHaveBeenCalledWith("C:/in/c.pdf", "clave");
    expect(screen.getAllByText("Cifrado").length).toBeGreaterThan(0);
  });

  it("un dañado lo explica y marca Dañado", async () => {
    setup(doc("d.pdf", "corrupt"));
    expect(await screen.findByText("Dañado")).toBeTruthy();
    expect(screen.getByText(/no se pudo leer/)).toBeTruthy();
  });

  it("el zoom cambia con los botones y las teclas + − 0", async () => {
    setup(doc("a.pdf"));
    await screen.findByRole("dialog");
    await userEvent.click(screen.getByRole("button", { name: "Acercar" }));
    expect(screen.getByText("150 %")).toBeTruthy();
    await userEvent.keyboard("-");
    expect(screen.getByText("100 %")).toBeTruthy();
    await userEvent.keyboard("+0");
    expect(screen.getByText("100 %")).toBeTruthy();
  });

  it("las flechas no cambian de documento mientras se escribe la contraseña", async () => {
    const onTarget = vi.fn();
    setup(doc("c.pdf", "needsPassword"), { onUnlock: vi.fn(), onTarget, docs: [doc("b.pdf"), doc("c.pdf", "needsPassword")], target: { path: "C:/in/c.pdf", details: false } });
    await userEvent.type(await screen.findByLabelText("Contraseña de c.pdf"), "{ArrowLeft}");
    expect(onTarget).not.toHaveBeenCalled();
  });
});
