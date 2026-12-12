// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DocInfo } from "../types";
import { useDuplicateReview } from "./useDuplicateReview";

const d = (path: string, modified: number): DocInfo => ({ path, name: path.split("/").pop()!, size: 5, pages: 1, status: "ok", modified });
const docs = [d("C:/A/a.pdf", 10), d("C:/B/a.pdf", 30), d("C:/A/b.pdf", 20), d("C:/C/b.pdf", 5), d("C:/B/solo.pdf", 1)];
const groups = [
  ["C:/A/a.pdf", "C:/B/a.pdf"],
  ["C:/A/b.pdf", "C:/C/b.pdf"],
];

describe("useDuplicateReview", () => {
  it("por defecto conserva el primero de cada grupo y resume lo que se quitará", () => {
    const { result } = renderHook(() => useDuplicateReview(groups, docs));
    expect(result.current.paths).toEqual(["C:/B/a.pdf", "C:/C/b.pdf"]);
    expect(result.current.summary).toMatchObject({ groups: 2, docs: 4, remove: 2 });
  });

  it("cambiar el criterio recalcula todos los grupos sin ajustes", () => {
    const { result } = renderHook(() => useDuplicateReview(groups, docs));
    act(() => result.current.chooseKind("oldest"));
    expect(result.current.paths).toEqual(["C:/B/a.pdf", "C:/A/b.pdf"]);
    act(() => result.current.chooseKind("newest"));
    expect(result.current.paths).toEqual(["C:/A/a.pdf", "C:/C/b.pdf"]);
    act(() => result.current.chooseKind("keepAll"));
    expect(result.current.paths).toEqual([]);
  });

  it("«carpeta» toma la primera que aparece y cambia con la elegida", () => {
    const { result } = renderHook(() => useDuplicateReview(groups, docs));
    act(() => result.current.chooseKind("folder"));
    expect(result.current.folder).toBe("C:/A");
    expect(result.current.paths).toEqual(["C:/B/a.pdf", "C:/C/b.pdf"]);
    act(() => result.current.setFolder("C:/B"));
    expect(result.current.paths).toEqual(["C:/A/a.pdf", "C:/C/b.pdf"]); // grupo 2 no tiene a nadie en B: cae al primero
  });

  it("un ajuste manual manda sobre el criterio y «Aplicar a todos» lo descarta", () => {
    const { result } = renderHook(() => useDuplicateReview(groups, docs));
    act(() => result.current.keep("C:/A/a.pdf", "C:/B/a.pdf"));
    expect(result.current.paths).toContain("C:/A/a.pdf");
    expect(result.current.adjusted).toBe(true);
    act(() => result.current.chooseKind("newest"));
    expect(result.current.keepers.get("C:/A/a.pdf")).toBe("C:/B/a.pdf");
    act(() => result.current.resetAll());
    expect(result.current.adjusted).toBe(false);
    expect(result.current.keepers.get("C:/A/a.pdf")).toBe("C:/B/a.pdf"); // el más reciente coincide
  });

  it("descartar el ajuste de un solo grupo no toca los demás", () => {
    const { result } = renderHook(() => useDuplicateReview(groups, docs));
    act(() => {
      result.current.keep("C:/A/a.pdf", "C:/B/a.pdf");
      result.current.keep("C:/A/b.pdf", "C:/C/b.pdf");
    });
    act(() => result.current.resetGroup("C:/A/a.pdf"));
    expect(result.current.keepers.get("C:/A/a.pdf")).toBe("C:/A/a.pdf");
    expect(result.current.keepers.get("C:/A/b.pdf")).toBe("C:/C/b.pdf");
  });

  it("si desaparecen miembros, los grupos de menos de 2 se van y el resumen se recalcula", () => {
    const { result, rerender } = renderHook((p: { g: string[][] }) => useDuplicateReview(p.g, docs), { initialProps: { g: groups } });
    rerender({ g: [["C:/A/a.pdf", "C:/B/a.pdf"], ["C:/A/b.pdf"]] });
    expect(result.current.summary).toMatchObject({ groups: 1, docs: 2, remove: 1 });
    rerender({ g: [] });
    expect(result.current.summary.groups).toBe(0);
    expect(result.current.paths).toEqual([]);
  });
});
