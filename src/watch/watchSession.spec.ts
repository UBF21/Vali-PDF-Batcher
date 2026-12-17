import { beforeEach, describe, expect, it, vi } from "vitest";

// Un doble sencillo (sin vi.fn): un rechazo del motor se queda dentro de la promesa que `startWatch` espera y captura.
const engine = vi.hoisted(() => ({ calls: [] as unknown[][], reply: (): Promise<unknown> => Promise.resolve(null) }));
vi.mock("../api", () => ({ api: { watchStart: (...a: unknown[]) => (engine.calls.push(a), engine.reply()) } }));

import { allProfiles, defaultRules } from "../profiles";
import { DEFAULT_WATCH_CONFIG } from "./watchStore";
import { noticeText, reasonText, setupOf, startWatch } from "./watchSession";

const profiles = allProfiles([
  { id: "f", name: "Facturas", rules: { ...defaultRules(), maxPages: 9 }, updatedAt: 1 },
  { id: "c", name: "Cifrado", rules: { ...defaultRules(), encryptOutput: true }, updatedAt: 1 },
]);
const config = { ...DEFAULT_WATCH_CONFIG, folder: "C:\\Entrada", dest: "C:\\Salida", profileId: "f" };
const state = { phase: "idle" as const, folder: "C:\\Entrada", docs: 0, stable: 0, minDocs: 5, secsLeft: null, reason: null };

beforeEach(() => {
  engine.calls = [];
  engine.reply = () => Promise.resolve(null);
});

describe("setupOf", () => {
  it("usa el perfil elegido con el destino de la vigilancia", () => {
    const s = setupOf(config, profiles, { language: "es" });
    expect(s).toMatchObject({ ok: true, profile: { id: "f", name: "Facturas" }, settings: { maxPages: 9, destination: "C:\\Salida" } });
  });
  it("un perfil borrado o con cifrado no sirve", () => {
    expect(setupOf({ ...config, profileId: "x" }, profiles, { language: "es" })).toEqual({ ok: false, error: "En pausa: el perfil «x» ya no existe" });
    expect(setupOf({ ...config, profileId: "c" }, profiles, { language: "es" })).toMatchObject({ ok: false, error: expect.stringContaining("cifrado de salida") });
  });
});

describe("startWatch", () => {
  it("valida aquí, arranca en el motor con lo procesado y el idioma, y devuelve el estado inicial", async () => {
    engine.reply = () => Promise.resolve(state);
    const ignore = [{ path: "C:\\Entrada\\a.pdf", size: 1, mtime: 2 }];
    expect(await startWatch(config, profiles, { language: "en" }, ignore)).toEqual({ ok: true, state, manualOrder: false });
    expect(engine.calls).toEqual([[expect.objectContaining({ folder: "C:\\Entrada", dest: "C:\\Salida", encryptOutput: false, originalsDir: null }), ignore, "en"]]);
  });
  it("con el perfil cifrado no llega al motor; un rechazo del motor se traduce", async () => {
    expect((await startWatch({ ...config, profileId: "c" }, profiles, { language: "es" }, [])).ok).toBe(false);
    expect(engine.calls).toEqual([]);
    engine.reply = () => Promise.reject(new Error('{"code":"engine.watch.root","params":{},"text":"x"}'));
    expect(await startWatch(config, profiles, { language: "es" }, [])).toEqual({ ok: false, error: "No se puede vigilar la raíz de una unidad. Elige una carpeta dentro de ella." });
  });
});

describe("textos", () => {
  it("la pausa que llega de Rust lleva su motivo traducido", () => {
    expect(reasonText({ ...state, phase: "paused", reason: { code: "engine.watch.folderGone" } })).toBe("En pausa: La carpeta ya no existe");
  });
  it("avisos únicos con su cantidad", () => {
    expect(noticeText({ kind: "cloudOnly", paths: ["a", "b"] })).toContain("2 PDFs de la carpeta vigilada están solo en la nube");
    expect(noticeText({ kind: "overflow", paths: [] })).toContain("20 000");
  });
});
