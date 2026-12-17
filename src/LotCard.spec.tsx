// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Card, type CardApi, type CardCaps } from "./LotCard";
import type { Item } from "./LotGridSections";
import type { DocInfo } from "./types";

const thumbRenders = vi.fn();
vi.mock("./DocThumb", () => ({
  DocThumb: ({ doc }: { doc: DocInfo }) => {
    thumbRenders(doc.path);
    return <span data-testid="thumb" />;
  },
}));

afterEach(() => {
  cleanup();
  thumbRenders.mockClear();
});

const doc: DocInfo = { path: "C:/in/a.pdf", name: "a.pdf", size: 2048, pages: 3, status: "ok", modified: 0 };
const item: Item = { doc, order: 1, range: { from: 1, to: 3 } };
const caps: CardCaps = { toggle: true, preview: true, reveal: true, duplicates: false, move: true, password: false, drag: false };
const makeApi = (): CardApi => ({
  remove: vi.fn(),
  toggle: vi.fn(),
  preview: vi.fn(),
  reveal: vi.fn(),
  showDuplicates: vi.fn(),
  move: vi.fn(),
  tryPassword: vi.fn(async () => "ok" as const),
  navigate: vi.fn(() => false),
  focused: vi.fn(),
  drag: { onPointerDown: vi.fn(), onKeyDown: vi.fn() },
});
const mount = (api = makeApi(), slot?: Parameters<typeof Card>[0]["slot"], over: Partial<CardCaps> = {}, lifted = false) =>
  render(
    <ul>
      <Card item={item} selected={false} duplicate={false} password={undefined} caps={{ ...caps, ...over }} api={api} slot={slot} lifted={lifted} />
    </ul>,
  );
const card = () => document.querySelector<HTMLElement>("[data-row]")!;

describe("Card", () => {
  it("estática: un li enfocable (tabindex 0) que anuncia su menú y sus atajos", () => {
    mount();
    expect(card().tagName).toBe("LI");
    expect(card().tabIndex).toBe(0);
    expect(card().getAttribute("aria-haspopup")).toBe("menu");
    expect(card().getAttribute("aria-keyshortcuts")).toContain("Shift+F10");
  });

  it("virtual: un listitem con su posición, su nombre accesible y su parada de Tab", () => {
    mount(makeApi(), { tabIndex: -1, posinset: 7, setsize: 500, label: "Documento 7 de 500" });
    expect(card().getAttribute("role")).toBe("listitem");
    expect(card().getAttribute("aria-posinset")).toBe("7");
    expect(card().getAttribute("aria-setsize")).toBe("500");
    expect(card().getAttribute("aria-label")).toBe("Documento 7 de 500");
    expect(card().tabIndex).toBe(-1);
  });

  it("teclado: Supr quita, Espacio marca, Intro abre detalles, Alt+↓ baja y las flechas pasan a la navegación 2D", () => {
    const api = makeApi();
    mount(api);
    card().focus();
    fireEvent.keyDown(card(), { key: "Delete" });
    expect(api.remove).toHaveBeenCalledWith("C:/in/a.pdf");
    fireEvent.keyDown(card(), { key: " " });
    expect(api.toggle).toHaveBeenCalledWith("C:/in/a.pdf");
    fireEvent.keyDown(card(), { key: "Enter" });
    expect(api.preview).toHaveBeenCalledWith("C:/in/a.pdf", true);
    fireEvent.keyDown(card(), { key: "ArrowDown", altKey: true });
    expect(api.move).toHaveBeenCalledWith("C:/in/a.pdf", 1);
    fireEvent.keyDown(card(), { key: "ArrowRight" });
    expect(api.navigate).toHaveBeenCalledWith("C:/in/a.pdf", "ArrowRight");
  });

  it("la tecla Menú y Mayús+F10 despachan un contextmenu sobre la tarjeta (el mismo camino que el ratón)", () => {
    mount();
    const seen = vi.fn();
    card().addEventListener("contextmenu", seen);
    card().focus();
    fireEvent.keyDown(card(), { key: "ContextMenu" });
    fireEvent.keyDown(card(), { key: "F10", shiftKey: true });
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it("avisa de que recibió el foco, pero no cuando lo recibe un hijo", () => {
    const api = makeApi();
    mount(api);
    card().focus();
    expect(api.focused).toHaveBeenCalledWith("C:/in/a.pdf");
    vi.mocked(api.focused).mockClear();
    fireEvent.focus(screen.getByRole("checkbox"));
    expect(api.focused).not.toHaveBeenCalled();
  });

  it("es memo: volver a pintar al padre con las mismas propiedades no vuelve a pintar la tarjeta", () => {
    const api = makeApi();
    function Parent() {
      const [n, setN] = useState(0);
      return (
        <ul>
          <button type="button" onClick={() => setN(n + 1)}>
            repintar {n}
          </button>
          <Card item={item} selected={false} duplicate={false} password={undefined} caps={caps} api={api} />
        </ul>
      );
    }
    render(<Parent />);
    expect(thumbRenders).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole("button", { name: /repintar/ }));
    expect(thumbRenders).toHaveBeenCalledTimes(1);
  });

  it("con la marca «Duplicado» como botón (caps.duplicates) abre la revisión", () => {
    const api = makeApi();
    render(
      <ul>
        <Card item={item} selected={false} duplicate caps={{ ...caps, duplicates: true }} password={undefined} api={api} />
      </ul>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ver duplicados de a.pdf" }));
    expect(api.showDuplicates).toHaveBeenCalledWith("C:/in/a.pdf");
  });

  it("con el orden manual la tarjeta de un lote lleva su asa de arrastre, que usa los manejadores de la rejilla", () => {
    const api = makeApi();
    mount(api, undefined, { drag: true });
    const handle = screen.getByLabelText("Arrastrar para reordenar «a.pdf»");
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1 });
    expect(api.drag.onPointerDown).toHaveBeenCalledWith(expect.anything(), "C:/in/a.pdf");
    fireEvent.keyDown(handle, { key: " " });
    expect(api.drag.onKeyDown).toHaveBeenCalledWith(expect.anything(), "C:/in/a.pdf");
  });

  it("sin orden manual no hay asa; levantada, la tarjeta se atenúa", () => {
    mount();
    expect(screen.queryByLabelText(/Arrastrar para reordenar/)).toBeNull();
    cleanup();
    mount(makeApi(), undefined, { drag: true }, true);
    expect(card().hasAttribute("data-lifted")).toBe(true);
  });
});
