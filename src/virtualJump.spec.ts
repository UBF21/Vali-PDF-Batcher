// @vitest-environment jsdom
import type { KeyboardEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Row } from "./lots";
import { jumpToEnd } from "./virtualJump";
import type { DocInfo, Lot } from "./types";

const doc = (name: string): DocInfo => ({ path: `C:/in/${name}`, name, size: 1, pages: 1, status: "ok", modified: 0 });
const lot: Lot = { n: 1, docs: [0, 1], pages: 2, estBytes: 1, exceeds: false };
const rows: Row[] = [{ kind: "cut", lot }, { kind: "doc", doc: doc("a.pdf"), lot: 1 }, { kind: "doc", doc: doc("b.pdf"), lot: 1 }];

const key = (k: string, same = true): KeyboardEvent<HTMLElement> => {
  const el = document.createElement("li");
  return { key: k, target: el, currentTarget: same ? el : document.createElement("li"), preventDefault: vi.fn() } as unknown as KeyboardEvent<HTMLElement>;
};

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => (cb(), 0));
  vi.stubGlobal("CSS", { escape: (s: string) => s.replaceAll("\\", "\\\\").replaceAll('"', '\\"') });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("jumpToEnd", () => {
  it("Fin desplaza a la última fila de documento (no al chip) y le da el foco cuando está pintada", () => {
    const scrollToIndex = vi.fn();
    document.body.innerHTML = '<ul data-row-list data-virtual><li data-row data-path="C:/in/b.pdf" tabindex="0"></li></ul>';
    const e = key("End");
    expect(jumpToEnd(e, rows, { scrollToIndex } as never)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(scrollToIndex).toHaveBeenCalledWith(2, { align: "end" });
    expect(document.activeElement?.getAttribute("data-path")).toBe("C:/in/b.pdf");
  });

  it("Inicio va a la primera fila de documento", () => {
    const scrollToIndex = vi.fn();
    jumpToEnd(key("Home"), rows, { scrollToIndex } as never);
    expect(scrollToIndex).toHaveBeenCalledWith(1, { align: "start" });
  });

  it("no atiende otras teclas ni eventos que vienen de un campo dentro de la fila", () => {
    const scrollToIndex = vi.fn();
    expect(jumpToEnd(key("ArrowDown"), rows, { scrollToIndex } as never)).toBe(false);
    expect(jumpToEnd(key("End", false), rows, { scrollToIndex } as never)).toBe(false);
    expect(scrollToIndex).not.toHaveBeenCalled();
  });

  it("sin filas de documento no hace nada", () => {
    const e = key("End");
    expect(jumpToEnd(e, [{ kind: "cut", lot }], { scrollToIndex: vi.fn() } as never)).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });
});
