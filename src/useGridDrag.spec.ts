// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import type { KeyboardEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Row } from "./lots";
import type { DocInfo, Lot } from "./types";
import { useGridDrag } from "./useGridDrag";

const doc = (path: string, name: string, piece?: { n: number; from: number; to: number }): DocInfo => ({
  path,
  name,
  size: 1,
  pages: 4,
  status: "ok",
  modified: 0,
  ...(piece ? { piece: { total: 2, originalPages: 4, ...piece } } : {}),
});
const lot = { n: 1 } as Lot;
const rows: Row[] = [
  { kind: "cut", lot },
  { kind: "doc", doc: doc("C:\\in\\grande.pdf", "grande_parte1.pdf", { n: 1, from: 1, to: 2 }), lot: 1 },
  { kind: "doc", doc: doc("C:\\in\\grande.pdf", "grande_parte2.pdf", { n: 2, from: 3, to: 4 }), lot: 1 },
  { kind: "doc", doc: doc("C:\\in\\b.pdf", "b.pdf"), lot: 1 },
];
const space = { key: " ", preventDefault: () => undefined } as unknown as KeyboardEvent<HTMLElement>;

afterEach(cleanup);

describe("useGridDrag: lo que se anuncia al mover un documento partido en piezas", () => {
  it("con el teclado se anuncia el archivo original, no la última de sus piezas, y se mueve el documento entero", () => {
    const onMoveTo = vi.fn();
    const h = renderHook(() => useGridDrag(rows, { onMoveTo }, { current: null }, { current: () => undefined }));
    act(() => h.result.current.api.onKeyDown(space, "C:\\in\\grande.pdf"));
    expect(h.result.current.live).toMatch(/«grande\.pdf» levantado/);
    act(() => void fireEvent.keyDown(window, { key: "End" }));
    expect(h.result.current.live).toMatch(/«grande\.pdf» movido a la posición 2 de 2\./);
    act(() => void fireEvent.keyDown(window, { key: "Enter" }));
    expect(onMoveTo).toHaveBeenCalledWith(["C:\\in\\grande.pdf"], null);
  });
});
