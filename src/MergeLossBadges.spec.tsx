// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { changeLanguage } from "./i18n";
import { MergeLossBadges, MergeLossNotice } from "./MergeLossBadges";
import type { DocInfo } from "./types";

const doc = (extra: Partial<DocInfo> = {}): DocInfo => ({ path: "C:/in/a.pdf", name: "a.pdf", size: 1, pages: 1, status: "ok", modified: 0, ...extra });
afterEach(async () => {
  cleanup();
  await changeLanguage("es");
});

describe("MergeLossBadges", () => {
  it("un PDF normal (o de un historial antiguo, sin los campos) no pinta nada", () => {
    const { container } = render(<MergeLossBadges doc={doc({ signed: false })} />);
    expect(container.firstChild).toBeNull();
  });

  it("una insignia por caso, con icono y texto (no solo color) y la explicación en su nombre accesible", () => {
    const { container } = render(<MergeLossBadges doc={doc({ signed: true, xfa: true, layers: true })} />);
    expect([...container.querySelectorAll("[data-loss]")].map((b) => b.getAttribute("data-loss"))).toEqual(["signed", "xfa", "layers"]);
    const signed = screen.getByRole("img", { name: /^Firmado: Tiene una firma digital\. Al unir, la firma se copia pero deja de ser válida/ });
    expect(signed.textContent).toBe("Firmado");
    expect(signed.querySelector("svg")).toBeTruthy();
    expect(screen.getByRole("img", { name: /^XFA: .*se descarta la parte XFA/ })).toBeTruthy();
    expect(screen.getByRole("img", { name: /^Capas: .*también lo que estaba oculto/ })).toBeTruthy();
    expect(container.querySelector("[title]")).toBeNull();
  });

  it("se enfoca con el teclado y el tooltip explica qué pasará al unir", async () => {
    render(<MergeLossBadges doc={doc({ layers: true })} />);
    const badge = screen.getByRole("img", { name: /^Capas:/ });
    expect(badge.getAttribute("tabindex")).toBe("0");
    await userEvent.tab();
    expect(document.activeElement).toBe(badge);
    expect((await screen.findByRole("tooltip")).textContent).toContain("Al unir se pierde la configuración de capas");
  });

  it("en inglés", async () => {
    await changeLanguage("en");
    render(<MergeLossBadges doc={doc({ signed: true })} />);
    expect(screen.getByRole("img", { name: /^Signed: It has a digital signature\. Merging copies the signature but it stops being valid/ })).toBeTruthy();
  });
});

describe("MergeLossNotice", () => {
  it("sin nada que avisar no pinta nada", () => {
    const { container } = render(<MergeLossNotice docs={[doc(), undefined]} />);
    expect(container.firstChild).toBeNull();
  });
  it("resume en un estado accesible cuántos documentos del plan pierden algo al unir, con icono", () => {
    render(<MergeLossNotice docs={[doc({ path: "C:/in/f.pdf", signed: true }), doc({ path: "C:/in/c.pdf", layers: true }), doc()]} />);
    const notice = screen.getByRole("status");
    expect(notice.textContent).toBe(
      "2 documentos tienen algo que la unión no conserva (1 firmado: la firma deja de ser válida y 1 con capas: las ocultas pasan a verse). Si lo necesitas, conserva los originales.",
    );
    expect(notice.querySelector("svg")).toBeTruthy();
  });
});
