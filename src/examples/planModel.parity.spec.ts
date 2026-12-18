// Paridad con el motor (spec §6.1): `plan-parity.json` lo genera Rust (`plan_parity.rs`); aquí `planModel` debe dar lo mismo.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planExpanded, type PlanConfig, type PlanDoc } from "./planModel";

interface Case {
  name: string;
  docs: { pages: number; size: number }[];
  config: PlanConfig;
  expected: {
    planDocs: { pages: number; size: number; origin: number; piece: { n: number; total: number; from: number; to: number } | null }[];
    lots: { docs: number[]; pages: number; estBytes: number; exceeds: boolean; advanced: { doc: number; from: number }[] }[];
    pending: number[];
    stats: { lots: number; pages: number; estBytes: number; exceeds: number; advanced: number; fillPpb: number; fillBeforePpb: number | null };
  };
}

const file = new URL("../../src-tauri/tests/fixtures/plan-parity.json", import.meta.url);
const cases = (JSON.parse(readFileSync(file, "utf8")) as { cases: Case[] }).cases;
const toDocs = (c: Case): PlanDoc[] => c.docs.map((d, i) => ({ name: `D${i}.pdf`, pages: d.pages, size: d.size }));
const byNumber = (a: number, b: number) => a - b;
const ppb = (v: number | null) => (v === null ? null : Math.round(v * 1e9));

describe("paridad planModel <-> motor Rust", () => {
  it("el archivo trae al menos 60 casos", () => {
    expect(cases.length).toBeGreaterThanOrEqual(60);
  });

  it.each(cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const r = planExpanded(toDocs(c), c.config);
    const e = c.expected;
    expect(r.docs.map((d) => [d.pages, d.size, d.src, d.piece ? [d.piece.n, d.piece.total, d.piece.from, d.piece.to] : null])).toEqual(
      e.planDocs.map((d) => [d.pages, d.size, d.origin, d.piece ? [d.piece.n, d.piece.total, d.piece.from, d.piece.to] : null]),
    );
    expect(r.lots.map(({ docs, pages, estBytes, exceeds, advanced }) => ({ docs, pages, estBytes, exceeds, advanced }))).toEqual(e.lots);
    expect(r.pending).toEqual(e.pending);
    const s = r.stats;
    expect({ lots: s.lots, pages: s.pages, estBytes: s.estBytes, exceeds: s.exceeds, advanced: s.advanced, fillPpb: ppb(s.fill), fillBeforePpb: ppb(s.fillBefore) }).toEqual(e.stats);
  });

  it("los eventos colocan en cada lote los mismos documentos que el motor y sellan cada lote una vez", () => {
    for (const c of cases) {
      const r = planExpanded(toDocs(c), c.config);
      const byLot = (lot: number) => r.events.flatMap((x) => (x.t === "place" && x.lot === lot ? [x.doc] : [])).sort(byNumber);
      c.expected.lots.forEach((l, j) => expect(byLot(j + 1), `${c.name} lote ${j + 1}`).toEqual([...l.docs].sort(byNumber)));
      expect(r.events.filter((x) => x.t === "seal").map((x) => x.lot)).toEqual(c.expected.lots.map((_, j) => j + 1));
    }
  });
});
