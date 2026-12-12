// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { DocInfo, Plan } from "../types";
import { edgeOf, lotIndex, resolveTarget } from "./targets";

const d = (name: string, status: DocInfo["status"] = "ok"): DocInfo => ({ path: `C:/in/${name}`, name, size: 1, pages: 1, status, modified: 0 });
const docs = [d("a.pdf"), d("b.pdf"), d("c.pdf"), d("p.pdf", "needsPassword")];
const plan: Plan = {
  lots: [
    { n: 1, docs: [0, 1], pages: 2, estBytes: 1, exceeds: false },
    { n: 2, docs: [2], pages: 1, estBytes: 1, exceeds: false },
  ],
  pending: [3],
  stats: { lots: 2, pages: 3, fill: 1, estBytes: 1, low: 0, exceeds: 0 },
};
const dom = () => {
  document.body.innerHTML = `<ul>
    <li data-row data-path="C:/in/a.pdf"><span id="a">a</span></li><li data-row data-path="C:/in/b.pdf" id="b"></li>
    <li data-lot-cut="2" id="cut2"><span id="cutText">x</span></li><li data-lot-cut="9" id="cut9"></li>
    <li data-row data-path="C:/in/p.pdf" id="p"></li><li data-row data-path="C:/in/zz.pdf" id="zz"></li>
    <li data-pending-header id="ph"></li><li id="none"></li></ul>`;
};
const at = (id: string, selected: string[] = []) => resolveTarget(document.getElementById(id), docs, plan, new Set(selected));

describe("resolveTarget", () => {
  it("un documento: con su lote; un pendiente: lote null y tipo pending", () => {
    dom();
    expect(at("a")).toMatchObject({ kind: "doc", doc: { name: "a.pdf", lot: 1 }, many: [] });
    expect(at("p")).toMatchObject({ kind: "pending", doc: { name: "p.pdf", lot: null } });
  });
  it("un documento dentro de una selección de varios abre el menú del conjunto; fuera de ella, el suyo", () => {
    dom();
    const sel = ["C:/in/a.pdf", "C:/in/c.pdf"];
    expect((at("a", sel) as { many: unknown[] }).many).toHaveLength(2);
    expect((at("b", sel) as { many: unknown[] }).many).toHaveLength(0);
    expect((at("a", ["C:/in/a.pdf"]) as { many: unknown[] }).many).toHaveLength(0);
  });
  it("chip de lote y encabezado de pendientes", () => {
    dom();
    expect(at("cutText")).toMatchObject({ kind: "lot", lot: 2, docs: [{ name: "c.pdf" }] });
    expect(at("ph")).toMatchObject({ kind: "pendingHeader", docs: [{ name: "p.pdf" }] });
  });
  it("lo que no existe en la lista o no tiene menú da null", () => {
    dom();
    expect(at("zz")).toBeNull();
    expect(at("cut9")).toBeNull();
    expect(at("none")).toBeNull();
    expect(resolveTarget(null, docs, plan, new Set())).toBeNull();
  });
});

describe("lotIndex y edgeOf", () => {
  it("lotIndex da el lote o null", () => {
    const m = lotIndex(docs, plan);
    expect([m.get("C:/in/a.pdf"), m.get("C:/in/c.pdf"), m.get("C:/in/p.pdf")]).toEqual([1, 2, null]);
  });
  it("edgeOf marca el primero, el último y el único", () => {
    expect([edgeOf("C:/in/a.pdf", docs, plan), edgeOf("C:/in/b.pdf", docs, plan), edgeOf("C:/in/c.pdf", docs, plan), edgeOf("C:/in/p.pdf", docs, plan)]).toEqual(["first", null, "last", null]);
    const one: Plan = { ...plan, lots: [{ n: 1, docs: [0], pages: 1, estBytes: 1, exceeds: false }], pending: [] };
    expect(edgeOf("C:/in/a.pdf", docs, one)).toBe("only");
  });
});
