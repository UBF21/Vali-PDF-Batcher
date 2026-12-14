// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ThumbState } from "./thumbs";
import type { DocInfo } from "./types";

let state: ThumbState = { kind: "idle" };
const useThumb = vi.fn((..._a: unknown[]) => state);
vi.mock("./thumbs", () => ({ useInView: () => true, useThumb: (...a: unknown[]) => useThumb(...a) }));
const { PageThumb } = await import("./PageThumb");

const doc: DocInfo = { path: "C:/in/a.pdf", name: "a.pdf", size: 1, pages: 9, status: "ok", modified: 0 };
afterEach(cleanup);

describe("PageThumb", () => {
  it("pide la página concreta, no la primera", () => {
    state = { kind: "loading" };
    render(<PageThumb doc={doc} page={4} width={120} alt="Página 4" />);
    expect(useThumb).toHaveBeenCalledWith(doc, 120, undefined, true, undefined, 4);
    expect(screen.getByTestId("page-thumb-a.pdf-4").getAttribute("data-state")).toBe("loading");
  });

  it("muestra la imagen cuando está lista", () => {
    state = { kind: "ready", url: "blob:x" };
    render(<PageThumb doc={doc} page={2} width={120} alt="Página 2 de a.pdf" />);
    expect(screen.getByAltText("Página 2 de a.pdf").getAttribute("src")).toBe("blob:x");
  });

  it("si falla, lo dice sin imagen", () => {
    state = { kind: "error", message: "x" };
    render(<PageThumb doc={doc} page={2} width={120} alt="Página 2" />);
    expect(screen.getByRole("img", { name: "Sin miniatura" })).toBeTruthy();
  });
});
