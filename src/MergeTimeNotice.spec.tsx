// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { changeLanguage } from "./i18n";
import { MergeTimeNotice } from "./MergeTimeNotice";
import type { DocInfo, Plan } from "./types";

const doc = (name: string, pages: number): DocInfo => ({ path: `C:/in/${name}`, name, size: 1024, pages, status: "ok", modified: 0 });
const plan = (docs: number[], estSeconds: number): Plan => ({
  lots: [{ n: 1, docs, pages: 0, estBytes: 0, exceeds: false }],
  pending: [],
  stats: { lots: 1, pages: 0, fill: 0, estBytes: 0, low: 0, exceeds: 0, estSeconds },
});
afterEach(async () => {
  cleanup();
  await changeLanguage("es");
});

describe("MergeTimeNotice", () => {
  it("un trabajo pequeño no pinta nada", () => {
    const { container } = render(<MergeTimeNotice plan={plan([0], 3)} docs={[doc("a.pdf", 10)]} />);
    expect(container.firstChild).toBeNull();
  });

  it("con un documento enorme lo anuncia como estado, con icono y el tiempo estimado en mm:ss", () => {
    render(<MergeTimeNotice plan={plan([0, 1], 75)} docs={[doc("enorme.pdf", 3000), doc("b.pdf", 2)]} />);
    const note = screen.getByRole("status");
    expect(note.textContent).toBe("1 documento enorme (más de 500 páginas o 500 MB): unir puede tardar unos 01:15 (min:s, estimación).");
    expect(note.querySelector("svg[aria-hidden]")).toBeTruthy();
    expect(note.querySelector("[title]")).toBeNull();
  });

  it("plural y trabajo largo sin documentos enormes; menos de un segundo se muestra como 00:01", () => {
    const { rerender } = render(<MergeTimeNotice plan={plan([0, 1], 0)} docs={[doc("a.pdf", 600), doc("b.pdf", 900)]} />);
    expect(screen.getByRole("status").textContent).toMatch(/^2 documentos enormes .*unos 00:01 /);
    rerender(<MergeTimeNotice plan={plan([0], 130)} docs={[doc("a.pdf", 10)]} />);
    expect(screen.getByRole("status").textContent).toBe("Trabajo grande: unir puede tardar unos 02:10 (min:s, estimación).");
  });

  it("en inglés", async () => {
    await changeLanguage("en");
    render(<MergeTimeNotice plan={plan([0], 61)} docs={[doc("huge.pdf", 501)]} />);
    expect(screen.getByRole("status").textContent).toBe("1 huge document (over 500 pages or 500 MB): merging may take about 01:01 (min:s, estimate).");
  });
});
