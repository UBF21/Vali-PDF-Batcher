import { describe, expect, it } from "vitest";
import { accumulateAdded, ADDED_WINDOW_MS, decideLaunch, EMPTY_LAUNCH, hasContent, ignoredMessage, mergeLaunch, newPaths, noticeMessages, type LaunchContext, type LaunchRequest } from "./launch";

const req = (over: Partial<LaunchRequest> = {}): LaunchRequest => ({ ...EMPTY_LAUNCH, ...over });
const ctx = (over: Partial<LaunchContext> = {}): LaunchContext => ({ phase: "idle", docCount: 0, destination: "", rulesModified: false, ...over });

describe("decideLaunch (spec E §3.3)", () => {
  it("lista vacía: se cargan y --dest/--profile se aplican", () => {
    expect(decideLaunch(req({ paths: ["C:\\a.pdf"], dest: "D:\\o", profile: "Facturas" }), ctx())).toEqual({ queue: false, dest: "apply", profile: "apply" });
  });
  it("lista vacía con destino ya elegido: --dest se aplica igual (la lista estaba vacía)", () => {
    expect(decideLaunch(req({ dest: "D:\\o" }), ctx({ destination: "C:\\x" })).dest).toBe("apply");
  });
  it("con documentos: --dest solo si el destino está vacío; --profile se ignora", () => {
    expect(decideLaunch(req({ dest: "D:\\o", profile: "P" }), ctx({ docCount: 2, destination: "C:\\x" }))).toEqual({ queue: false, dest: "ignored", profile: "ignoredDocs" });
    expect(decideLaunch(req({ dest: "D:\\o" }), ctx({ docCount: 2 })).dest).toBe("apply");
  });
  it("reglas con cambios sin guardar: --profile se ignora para no perderlos", () => {
    expect(decideLaunch(req({ profile: "P" }), ctx({ rulesModified: true })).profile).toBe("ignoredModified");
  });
  it("con una unión en curso o un resultado a la vista los documentos se encolan (y sus opciones esperan con ellos)", () => {
    for (const phase of ["running", "finished"] as const) expect(decideLaunch(req({ paths: ["C:\\a.pdf"], dest: "D:\\o" }), ctx({ phase }))).toEqual({ queue: true, dest: "none", profile: "none" });
  });
  it("sin documentos, las opciones se deciden ya aunque haya una unión en curso", () => {
    expect(decideLaunch(req({ dest: "D:\\o", profile: "P" }), ctx({ phase: "running", docCount: 3 }))).toEqual({ queue: false, dest: "apply", profile: "ignoredDocs" });
  });
  it("sin opciones no hay nada que decidir", () => {
    expect(decideLaunch(req(), ctx())).toEqual({ queue: false, dest: "none", profile: "none" });
  });
});

describe("mergeLaunch", () => {
  it("junta rutas sin duplicar (mayúsculas y barras), suma los recuentos y se queda con las opciones más recientes", () => {
    const a = req({ paths: ["C:\\A.pdf"], dest: "D:\\1", ignored: [{ reason: "missing", count: 2 }], notices: [{ code: "engine.launch.unknownOption", params: { option: "--x" } }] });
    const b = req({ paths: ["c:/a.pdf", "C:\\b.pdf"], profile: "P", ignored: [{ reason: "missing", count: 1 }, { reason: "remote", count: 1 }], notices: [{ code: "engine.launch.unknownOption", params: { option: "--x" } }] });
    expect(mergeLaunch(a, b)).toEqual({
      paths: ["C:\\A.pdf", "C:\\b.pdf"],
      dest: "D:\\1",
      profile: "P",
      ignored: [{ reason: "missing", count: 3 }, { reason: "remote", count: 1 }],
      notices: [{ code: "engine.launch.unknownOption", params: { option: "--x" } }],
    });
    expect(mergeLaunch(null, b)).toBe(b);
  });
});

describe("avisos", () => {
  it("un único aviso con el total y los motivos, en plural correcto", () => {
    expect(ignoredMessage(req())).toBeNull();
    expect(ignoredMessage(req({ ignored: [{ reason: "missing", count: 1 }] }))).toBe("Se ignoró 1 ruta: no existen.");
    expect(ignoredMessage(req({ ignored: [{ reason: "missing", count: 2 }, { reason: "remote", count: 1 }, { reason: "notPdf", count: 3 }] }))).toBe(
      "Se ignoraron 6 rutas: no existen, son de red o dispositivos y no son PDF.",
    );
  });
  it("los avisos del motor se traducen por código y sin escapar la ruta", () => {
    const r = req({ notices: [{ code: "engine.launch.unknownOption", params: { option: "--run" } }, { code: "engine.launch.destRejected", params: { path: "\\\\srv\\x" } }] });
    expect(noticeMessages(r)).toEqual([
      "Opción no reconocida: --run",
      "Se ignoró --dest «\\\\srv\\x»: debe ser una carpeta local que exista o que se pueda crear dentro de una carpeta existente.",
    ]);
  });
  it("hasContent distingue una entrega vacía de una con solo avisos", () => {
    expect(hasContent(EMPTY_LAUNCH)).toBe(false);
    expect(hasContent(req({ ignored: [{ reason: "link", count: 1 }] }))).toBe(true);
  });
  it("newPaths cuenta solo las que no estaban", () => {
    expect(newPaths(["C:\\a.pdf", "C:\\b.pdf"], ["c:/A.PDF"])).toEqual(["C:\\b.pdf"]);
  });
});

describe("accumulateAdded", () => {
  it("suma las entregas que llegan seguidas y empieza de nuevo pasada la ventana", () => {
    const a = accumulateAdded(null, 5, 1_000);
    const b = accumulateAdded(a, 3, 1_000 + ADDED_WINDOW_MS - 1);
    expect(b).toEqual({ count: 8, at: 1_000 + ADDED_WINDOW_MS - 1 });
    expect(accumulateAdded(b, 2, b.at + ADDED_WINDOW_MS)).toEqual({ count: 2, at: b.at + ADDED_WINDOW_MS });
  });
});
