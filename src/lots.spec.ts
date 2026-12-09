import { describe, expect, it } from "vitest";
import { buildMergeRequest, buildRows } from "./lots";
import { DEFAULT_SETTINGS, type DocInfo, type Plan } from "./types";

const doc = (name: string, pages: number | null, status: DocInfo["status"] = "ok"): DocInfo => ({
  path: `C:/in/${name}`,
  name,
  size: 100,
  pages,
  status,
  modified: 0,
});

const docs = [doc("a.pdf", 30), doc("b.pdf", 20), doc("c.pdf", 40), doc("x.pdf", null, "needsPassword")];
const plan: Plan = {
  lots: [
    { n: 1, docs: [0, 1], pages: 50, estBytes: 200, exceeds: false },
    { n: 2, docs: [2], pages: 40, estBytes: 100, exceeds: false },
  ],
  pending: [3],
  stats: { lots: 2, pages: 90, fill: 0.9, estBytes: 300, low: 0, exceeds: 0 },
};

describe("buildRows", () => {
  it("intercala un corte antes de cada lote y deja los pendientes al final", () => {
    const kinds = buildRows(docs, plan).map((r) => r.kind);
    expect(kinds).toEqual(["cut", "doc", "doc", "cut", "doc", "pending"]);
  });
});

describe("buildMergeRequest", () => {
  it("convierte el plan en trabajos de unión", () => {
    const req = buildMergeRequest(docs, plan, { ...DEFAULT_SETTINGS, destination: "C:/out" });
    expect(req.lots).toHaveLength(2);
    expect(req.lots[0].inputs.map((i) => i.pages)).toEqual([30, 20]);
    expect(req.lots[0].first).toBe("a");
    expect(req.lots[0].last).toBe("b");
    expect(req.dest).toBe("C:/out");
    expect(req.template).toBe("Lote_{n:3}_p{paginas}");
  });
});
