// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BlankBadge, BlankDetectedContext } from "./BlankBadge";
import type { DocInfo } from "./types";

const doc = (extra: Partial<DocInfo> = {}): DocInfo => ({ path: "C:/in/a.pdf", name: "a.pdf", size: 1, pages: 9, status: "ok", modified: 0, ...extra });
afterEach(cleanup);

describe("BlankBadge", () => {
  it("sin páginas en blanco no pinta nada", () => {
    const { container } = render(<BlankBadge doc={doc()} />);
    expect(container.firstChild).toBeNull();
  });

  it("dice cuántas se omiten", () => {
    render(<BlankBadge doc={doc({ omitPages: [2, 5] })} />);
    expect(screen.getByText("2 omitidas")).toBeTruthy();
  });

  it("dice cuántas se detectaron cuando no se omiten", () => {
    render(
      <BlankDetectedContext.Provider value={{ "C:/in/a.pdf": 3 }}>
        <BlankBadge doc={doc()} />
      </BlankDetectedContext.Provider>,
    );
    expect(screen.getByText("3 en blanco")).toBeTruthy();
  });

  it("una pieza del modo dividir no habla de las detectadas del documento entero", () => {
    const piece = { n: 1, total: 2, from: 1, to: 5, originalPages: 9 };
    const { container } = render(
      <BlankDetectedContext.Provider value={{ "C:/in/a.pdf": 3 }}>
        <BlankBadge doc={doc({ piece })} />
      </BlankDetectedContext.Provider>,
    );
    expect(container.firstChild).toBeNull();
  });
});
