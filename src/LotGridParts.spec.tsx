// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardOf, sectionLabel, SectionHeader, type GridShared } from "./LotGridParts";
import type { Item } from "./LotGridSections";
import type { DocInfo, Lot } from "./types";
import i18next from "i18next";

vi.mock("./DocThumb", () => ({ DocThumb: () => <span /> }));
afterEach(cleanup);

const lot: Lot = { n: 3, docs: [0], pages: 12, estBytes: 4_000_000, exceeds: false };
const doc: DocInfo = { path: "C:/in/a.pdf", name: "a.pdf", size: 10, pages: 2, status: "ok", modified: 0 };

describe("SectionHeader", () => {
  it("el chip de un lote lleva data-lot-cut con su número (el menú contextual lo usa) y el texto de corte", () => {
    render(<SectionHeader header={{ kind: "lot", lot }} maxPages={50} flashing={false} />);
    const el = document.querySelector("[data-lot-cut]")!;
    expect(el.getAttribute("data-lot-cut")).toBe("3");
    expect(el.textContent).toContain("Lote 3");
    expect(el.hasAttribute("data-flash")).toBe(false);
  });
  it("destella cuando se pide y el encabezado de pendientes lleva su marca", () => {
    render(<SectionHeader header={{ kind: "lot", lot }} maxPages={null} flashing />);
    expect(document.querySelector("[data-lot-cut]")!.hasAttribute("data-flash")).toBe(true);
    cleanup();
    render(<SectionHeader header={{ kind: "pending", count: 2 }} maxPages={null} flashing={false} aria={{ role: "listitem", "aria-posinset": 1, "aria-setsize": 9 }} />);
    const p = document.querySelector("[data-pending-header]")!;
    expect(p.textContent).toContain("2");
    expect(p.getAttribute("role")).toBe("listitem");
    expect(p.getAttribute("aria-setsize")).toBe("9");
  });
});

describe("sectionLabel", () => {
  it("«Pendientes» o «Lote N»", () => {
    expect(sectionLabel(i18next.t, { kind: "pending", count: 2 })).toBe("Pendientes");
    expect(sectionLabel(i18next.t, { kind: "lot", lot })).toBe("Lote 3");
  });
});

describe("CardOf", () => {
  it("toma de la rejilla lo que le toca: selección, duplicado y contraseña de ese documento", () => {
    const shared = {
      props: { docs: [doc], plan: {} as never, maxPages: null, onRemove: () => undefined, selected: new Set([doc.path]), duplicates: new Set([doc.path]), onToggle: () => undefined },
      caps: { toggle: true, preview: false, reveal: false, duplicates: false, move: false, password: false },
      api: { remove: vi.fn(), toggle: vi.fn(), preview: vi.fn(), reveal: vi.fn(), showDuplicates: vi.fn(), move: vi.fn(), tryPassword: vi.fn(), navigate: vi.fn(() => false), focused: vi.fn() },
      nav: { current: () => false },
      onFocused: { current: () => undefined },
      dragging: () => false,
    } as unknown as GridShared;
    const item: Item = { doc, order: 1, range: { from: 1, to: 2 } };
    render(
      <ul>
        <CardOf item={item} shared={shared} />
      </ul>,
    );
    expect(screen.getByRole("checkbox", { name: "Seleccionar a.pdf" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Duplicado")).toBeTruthy();
  });
});
