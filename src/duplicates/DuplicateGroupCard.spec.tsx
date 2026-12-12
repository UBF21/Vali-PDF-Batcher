// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DuplicateGroupCard, MEMBERS_SHOWN, shortFolder } from "./DuplicateGroupCard";
import { groupKey } from "./groups";
import type { DocInfo } from "../types";

vi.mock("../DocThumb", () => ({ DocThumb: () => <span /> }));
afterEach(cleanup);

const doc = (folder: string, name = "f.pdf", modified = 1000): DocInfo => ({ path: `C:/${folder}/${name}`, name, size: 2048, pages: 2, status: "ok", modified });
const group = [doc("A", "f.pdf", 1000), doc("B", "f.pdf", 2000), doc("C", "f.pdf", 3000)];

function mount(over: Partial<React.ComponentProps<typeof DuplicateGroupCard>> = {}) {
  const props = { index: 0, group, keeper: group[0]!.path, lotOf: () => null, passwordFor: () => undefined, adjusted: false, focused: false, onKeep: vi.fn(), onReset: vi.fn(), ...over };
  render(<DuplicateGroupCard {...props} />);
  return props;
}

describe("shortFolder", () => {
  it("deja intactas las carpetas cortas y abrevia con «…» las largas conservando el principio y el final", () => {
    expect(shortFolder("C:/a/b")).toBe("C:/a/b");
    const long = `C:/${"x".repeat(80)}/final`;
    const s = shortFolder(long, 30);
    expect(s.length).toBe(30);
    expect(s).toContain("…");
    expect(s.endsWith("final")).toBe(true);
    expect(s.startsWith("C:/")).toBe(true);
  });
});

describe("DuplicateGroupCard", () => {
  it("un radio por miembro, con el elegido marcado, nombre y carpeta accesibles", () => {
    mount();
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(3);
    expect(screen.getByRole("radio", { name: "f.pdf (C:/A)" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "f.pdf (C:/B)" }).getAttribute("aria-checked")).toBe("false");
  });

  it("elegir otro miembro avisa con la clave del grupo y la ruta elegida", () => {
    const p = mount();
    fireEvent.click(screen.getByRole("radio", { name: "f.pdf (C:/C)" }));
    expect(p.onKeep).toHaveBeenCalledWith(groupKey(group), "C:/C/f.pdf");
  });

  it("marca el más antiguo y el más reciente y el que se conserva o se quita", () => {
    mount();
    expect(screen.getByText("más antiguo")).toBeTruthy();
    expect(screen.getByText("más reciente")).toBeTruthy();
    expect(screen.getAllByText("se conserva")).toHaveLength(1);
    expect(screen.getAllByText("se quitará")).toHaveLength(2);
  });

  it("solo ofrece volver al criterio cuando hay un ajuste manual", () => {
    mount();
    expect(screen.queryByRole("button", { name: /Aplicar el criterio a este grupo/ })).toBeNull();
    cleanup();
    const p = mount({ adjusted: true });
    fireEvent.click(screen.getByRole("button", { name: /criterio/i }));
    expect(p.onReset).toHaveBeenCalledWith(groupKey(group));
  });

  it("con más de MEMBERS_SHOWN miembros, muestra los primeros y «Mostrar las N restantes» despliega el resto", () => {
    const many = Array.from({ length: MEMBERS_SHOWN + 3 }, (_, i) => doc(`D${i}`));
    mount({ group: many, keeper: many[0]!.path });
    expect(screen.getAllByRole("radio")).toHaveLength(MEMBERS_SHOWN);
    fireEvent.click(screen.getByRole("button", { name: /restantes|restante/ }));
    expect(screen.getAllByRole("radio")).toHaveLength(MEMBERS_SHOWN + 3);
  });

  it("el grupo del documento desde el que se abrió lleva data-focused", () => {
    mount({ focused: true });
    expect(document.querySelector("[data-dupe-group]")!.hasAttribute("data-focused")).toBe(true);
  });
});
