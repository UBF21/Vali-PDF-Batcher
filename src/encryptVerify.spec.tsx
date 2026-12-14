// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { buildEntry, parseHistory, serializeHistory } from "./history";
import { postOf } from "./lots";
import { applyRules, defaultRules, parseProfiles, RULE_KEYS, rulesOf, sameRules, sanitizeRules, serializeProfiles } from "./profiles";
import { buildReportRows, REPORT_HEADER, VERIFY_COLUMN, verifyCell } from "./report";
import { ResultLots } from "./ResultLots";
import { ExtrasSection } from "./RulesMore";
import { OutputSection } from "./RulesOutput";
import { extrasSummary } from "./rulesSummary";
import { summarizeRules } from "./profileSummary";
import { deriveRun, stageLine } from "./runModel";
import { sanitizeSettings } from "./settings";
import { DEFAULT_SETTINGS, type Finished, type LotResult, type Progress, type Settings } from "./types";

const PW = "clave-e2e";
afterEach(cleanup);

const lot = (over: Partial<LotResult> = {}): LotResult => ({
  n: 1,
  file: "Lote_001.pdf",
  output: "C:/out/Lote_001.pdf",
  pages: 3,
  bytes: 100,
  status: "sealed",
  error: null,
  docs: [{ name: "a.pdf", path: "C:/in/a.pdf", pages: 3, startPage: 1, endPage: 3, size: 10 }],
  ...over,
});
const done = (results: LotResult[]): Finished => ({ results, cancelled: false, error: null });

describe("postOf (petición de unir)", () => {
  it("con todo por defecto no hay «post»: la petición es idéntica a la de siempre", () => {
    expect(postOf(DEFAULT_SETTINGS)).toBeUndefined();
    expect(postOf(DEFAULT_SETTINGS, { user: PW })).toBeUndefined();
  });
  it("incluye la verificación solo si no es la rápida, y la exhaustiva solo con ella", () => {
    expect(postOf({ ...DEFAULT_SETTINGS, verifyLevel: "full", verifyExhaustive: true })).toEqual({ verify: "full", verifyExhaustive: true });
    expect(postOf({ ...DEFAULT_SETTINGS, verifyExhaustive: true })).toBeUndefined();
  });
  it("cifra con los permisos de los ajustes y solo las claves escritas", () => {
    const s: Settings = { ...DEFAULT_SETTINGS, encryptOutput: true, encryptPrint: false, encryptModify: true };
    expect(postOf(s, { user: PW })?.encrypt).toEqual({ user: PW, print: false, copy: true, modify: true, annotate: true, assemble: false });
    expect(postOf(s, { owner: PW })?.encrypt).toEqual({ owner: PW, print: false, copy: true, modify: true, annotate: true, assemble: false });
  });
  it("sin clave o con el cifrado apagado, nunca cifra", () => {
    expect(postOf({ ...DEFAULT_SETTINGS, encryptOutput: true })).toBeUndefined();
    expect(postOf({ ...DEFAULT_SETTINGS, encryptOutput: true }, {})).toBeUndefined();
    expect(postOf(DEFAULT_SETTINGS, { user: PW })).toBeUndefined();
  });
});

describe("ajustes y perfiles: solo interruptores, jamás una clave", () => {
  it("lo desconocido o no booleano vuelve a lo seguro", () => {
    const s = sanitizeSettings({ encryptOutput: "yes", encryptPrint: 3, verifyLevel: "paranoid", verifyExhaustive: 1 } as unknown as Partial<Settings>);
    expect([s.encryptOutput, s.encryptPrint, s.verifyLevel, s.verifyExhaustive]).toEqual([false, true, "fast", false]);
  });
  it("conserva lo válido", () => {
    const s = sanitizeSettings({ encryptOutput: true, encryptModify: true, verifyLevel: "full" });
    expect([s.encryptOutput, s.encryptModify, s.verifyLevel]).toEqual([true, true, "full"]);
  });
  it("un perfil antiguo (sin los campos) no cifra y verifica rápido", () => {
    const r = sanitizeRules({ maxPages: 10 });
    expect([r.encryptOutput, r.verifyLevel]).toEqual([false, "fast"]);
  });
  it("las claves del perfil no incluyen nada parecido a una contraseña y lo ajeno se descarta al guardar", () => {
    expect(RULE_KEYS.filter((k) => /password|secret|clave|pass/i.test(k))).toEqual([]);
    const dirty = { ...defaultRules(), encryptOutput: true, password: PW, encryptPassword: PW, user: PW } as unknown as Parameters<typeof serializeProfiles>[0]["profiles"][number]["rules"];
    const out = JSON.stringify(serializeProfiles({ activeId: "default", profiles: [{ id: "p1", name: "Uno", rules: dirty, updatedAt: 1 }] }));
    expect(out).not.toContain(PW);
    expect(out).toContain('"encryptOutput":true');
  });
  it("aplicar un perfil cambia el cifrado y se nota en sameRules", () => {
    const base = { ...DEFAULT_SETTINGS, destination: "C:/out" };
    const withEnc = applyRules(base, { ...defaultRules(), encryptOutput: true, verifyLevel: "standard" });
    expect([withEnc.encryptOutput, withEnc.verifyLevel]).toEqual([true, "standard"]);
    expect(sameRules(rulesOf(withEnc), defaultRules())).toBe(false);
  });
  it("parseProfiles tolera un perfil con valores raros", () => {
    const p = parseProfiles({ schemaVersion: 1, activeId: "x", profiles: [{ id: "a", name: "A", rules: { verifyLevel: 7, encryptOutput: "si" }, updatedAt: 0 }] });
    expect(p.data.profiles[0].rules.verifyLevel).toBe("fast");
    expect(p.data.profiles[0].rules.encryptOutput).toBe(false);
  });
});

describe("historial", () => {
  const ctx = { id: "e1", startedAt: 1, durationMs: 1, settings: { ...DEFAULT_SETTINGS, destination: "C:/out", encryptOutput: true }, profile: { id: "default", name: "Predeterminado", modified: false }, leftOut: [] };
  it("guarda solo el hecho de haber cifrado y el nivel verificado, nunca una clave", () => {
    const e = buildEntry(done([lot({ encrypted: true, verified: "full" })]), ctx);
    expect(e.lots[0]).toMatchObject({ encrypted: true, verified: "full" });
    expect(JSON.stringify(e)).not.toContain(PW);
  });
  it("con el nivel rápido (sin dato) no añade campos y la lectura tolera valores raros", () => {
    const e = buildEntry(done([lot()]), ctx);
    expect(e.lots[0]).not.toHaveProperty("encrypted");
    const back = parseHistory({ ...serializeHistory({ entries: [e], limit: 10 }) });
    expect(back.entries).toHaveLength(1);
    const raw = JSON.parse(JSON.stringify(serializeHistory({ entries: [e], limit: 10 })));
    raw.entries[0].lots[0].verified = "inventado";
    raw.entries[0].lots[0].encrypted = "sí";
    expect(parseHistory(raw).entries[0].lots[0]).not.toHaveProperty("verified");
    expect(parseHistory(raw).entries[0].lots[0]).not.toHaveProperty("encrypted");
  });
});

describe("reporte CSV: columna «verificacion»", () => {
  it("con el nivel rápido el encabezado es el de siempre", () => {
    expect(buildReportRows(done([lot()]))[0]).toEqual(REPORT_HEADER);
  });
  it("aparece al final con valores estables, igual que en el motor", () => {
    const rows = buildReportRows(done([lot({ verified: "standard" }), lot({ n: 2, verified: "failed", status: "failed", error: "estructura dañada" })]));
    expect(rows[0].at(-1)).toBe(VERIFY_COLUMN);
    expect(rows[1].at(-1)).toBe("estandar");
    expect(rows[2].at(-1)).toBe("fallo: estructura dañada");
    expect([verifyCell(lot({ verified: "full" })), verifyCell(lot({ verified: "partial" })), verifyCell(lot())]).toEqual(["completa", "parcial", ""]);
  });
});

describe("ResultLots: candado e insignia de verificación", () => {
  const view = (r: LotResult) => render(<TooltipProvider><ResultLots results={[r]} onReveal={vi.fn()} /></TooltipProvider>);
  it("un lote cifrado muestra el candado «Cifrado (AES-256)»", () => {
    view(lot({ encrypted: true }));
    expect(screen.getByTestId("encrypted-badge").textContent).toContain("Cifrado (AES-256)");
  });
  it("sin cifrado ni verificación no hay insignias", () => {
    view(lot());
    expect(screen.queryByTestId("encrypted-badge")).toBeNull();
    expect(screen.queryByTestId("verified-badge")).toBeNull();
  });
  it.each([
    ["standard", "Verificado (estándar)"],
    ["full", "Verificado (completo)"],
    ["partial", "Verificación parcial"],
  ] as const)("muestra la verificación %s", (v, text) => {
    view(lot({ verified: v }));
    expect(screen.getByTestId("verified-badge").textContent).toContain(text);
  });
});

describe("panel de reglas", () => {
  const props = (s: Settings, onChange = vi.fn()) => ({ s, onChange, disabled: false, stats: null });
  it("«Cifrar los lotes» muestra los permisos solo encendido y cada interruptor los cambia", async () => {
    const onChange = vi.fn();
    const { rerender } = render(<TooltipProvider><ExtrasSection {...props(DEFAULT_SETTINGS, onChange)} /></TooltipProvider>);
    expect(screen.queryByTestId("encrypt-perms")).toBeNull();
    await userEvent.click(screen.getByRole("switch", { name: "Cifrar los lotes" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ encryptOutput: true }));
    rerender(<TooltipProvider><ExtrasSection {...props({ ...DEFAULT_SETTINGS, encryptOutput: true }, onChange)} /></TooltipProvider>);
    expect(screen.getByTestId("encrypt-perms")).toBeTruthy();
    await userEvent.click(screen.getByRole("switch", { name: "Imprimir" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ encryptPrint: false }));
  });
  it("«Verificar los lotes» ofrece los tres niveles y la exhaustiva solo si no es rápida", () => {
    const onChange = vi.fn();
    const { rerender } = render(<TooltipProvider><OutputSection {...props(DEFAULT_SETTINGS, onChange)} /></TooltipProvider>);
    expect(screen.getByText("Verificar los lotes")).toBeTruthy();
    expect(screen.getByText("Rápida (recomendada)")).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Verificación exhaustiva (sin muestreo)" })).toBeNull();
    rerender(<TooltipProvider><OutputSection {...props({ ...DEFAULT_SETTINGS, verifyLevel: "full" }, onChange)} /></TooltipProvider>);
    fireEvent.click(screen.getByRole("switch", { name: "Verificación exhaustiva (sin muestreo)" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ verifyExhaustive: true }));
  });
});

describe("resúmenes y progreso", () => {
  it("el resumen de extras y el del perfil mencionan cifrado y verificación solo si están activos", () => {
    expect(extrasSummary(DEFAULT_SETTINGS)).not.toMatch(/AES|verificación/i);
    expect(extrasSummary({ ...DEFAULT_SETTINGS, encryptOutput: true, verifyLevel: "full" })).toMatch(/AES-256.*verificación completa/);
    const labels = summarizeRules({ ...defaultRules(), encryptOutput: true, verifyLevel: "standard" }).map((x) => x.label);
    expect(labels).toEqual(expect.arrayContaining(["Cifrar los lotes", "Verificación"]));
    expect(summarizeRules(defaultRules()).map((x) => x.label)).not.toContain("Verificación");
  });
  const progress = (phase: string): Progress => ({ phase, lot: 2, lotsTotal: 3, pdfsDone: 1, pagesDone: 1, lotsSealed: 1, pct: 0.5, outcomes: [] });
  it("las fases «encrypt» y «verify» cuentan como unir y tienen su línea de estado", () => {
    const plan = { lots: [{ n: 1, docs: [0], pages: 1, estBytes: 1, exceeds: false }, { n: 2, docs: [1], pages: 1, estBytes: 1, exceeds: false }], pending: [], stats: { lots: 2, pages: 2, fill: 1, estBytes: 2, low: 0, exceeds: 0 } };
    for (const [phase, text] of [["encrypt", "Cifrando el lote 2"], ["verify", "Verificando el lote 2"]] as const) {
      const p = progress(phase);
      const m = deriveRun(p, plan, false);
      expect(m.stage).toBe("merge");
      expect(stageLine(p, m)).toContain(text);
    }
  });
});
