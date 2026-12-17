// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import type { KeyboardEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Row } from "./lots";
import type { DocInfo, Lot } from "./types";
import { useListDrag } from "./useListDrag";
import type { useVirtualRows } from "./virtualRows";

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
  { kind: "doc", doc: doc("C:\\in\\a.pdf", "a.pdf"), lot: 1 },
  { kind: "doc", doc: doc("C:\\in\\grande.pdf", "grande_parte1.pdf", { n: 1, from: 1, to: 2 }), lot: 1 },
  { kind: "doc", doc: doc("C:\\in\\grande.pdf", "grande_parte2.pdf", { n: 2, from: 3, to: 4 }), lot: 1 },
];
/** Lista sin virtualizar y sin DOM: basta para el teclado (la línea de inserción no se puede medir y queda en null). */
const list = { listRef: { current: null }, virtual: false, virtualizer: {}, margin: 0, setKeep: vi.fn() } as unknown as ReturnType<typeof useVirtualRows>;
const space = { key: " ", preventDefault: () => undefined } as unknown as KeyboardEvent<HTMLElement>;

afterEach(cleanup);

describe("useListDrag: lo que se anuncia al mover un documento partido en piezas", () => {
  it("levantar y soltar una pieza anuncia el archivo original y mueve el documento entero", () => {
    const onMoveTo = vi.fn();
    const h = renderHook(() => useListDrag(rows, list, { onMoveTo }));
    act(() => h.result.current.api.onKeyDown(space, "C:\\in\\grande.pdf"));
    expect(h.result.current.live).toMatch(/«grande\.pdf» levantado/);
    act(() => void fireEvent.keyDown(window, { key: "ArrowUp" }));
    expect(h.result.current.live).toMatch(/«grande\.pdf» movido a la posición 1 de 2\./);
    act(() => void fireEvent.keyDown(window, { key: " " }));
    expect(onMoveTo).toHaveBeenCalledWith(["C:\\in\\grande.pdf"], "C:\\in\\a.pdf");
  });
});
