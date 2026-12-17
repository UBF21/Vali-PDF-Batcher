// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { api, onLaunchRequest } from "./api";
import { EMPTY_LAUNCH, MAX_LAUNCH_DOCS, type LaunchRequest } from "./launch";
import { allProfiles, rulesOf } from "./profiles";
import { DEFAULT_SETTINGS } from "./types";
import { useLaunchRequest, type LaunchDeps } from "./useLaunchRequest";

vi.mock("sonner", () => ({ toast: { info: vi.fn(), warning: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock("./api", () => ({ api: { takeLaunchRequest: vi.fn(), expandPaths: vi.fn() }, onLaunchRequest: vi.fn() }));

const take = vi.mocked(api.takeLaunchRequest);
const expand = vi.mocked(api.expandPaths);
const listen = vi.mocked(onLaunchRequest);
const facturas = { id: "f", name: "Facturación", rules: rulesOf(DEFAULT_SETTINGS), updatedAt: 1 };
const req = (over: Partial<LaunchRequest> = {}): LaunchRequest => ({ ...EMPTY_LAUNCH, ...over });

let fire: () => void = () => undefined;
// El aviso de añadidos suma las entregas de los últimos segundos: cada prueba empieza un minuto después de la anterior.
let clock = 0;
beforeEach(() => {
  vi.resetAllMocks();
  clock += 60_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  listen.mockImplementation(async (cb) => {
    fire = cb;
    return () => undefined;
  });
  expand.mockImplementation(async (paths) => paths);
});
afterEach(cleanup);

function setup(over: Partial<LaunchDeps> = {}, batch: Partial<LaunchDeps["batch"]> = {}) {
  const deps: LaunchDeps = {
    ready: true,
    batch: { phase: "idle", paths: [], addPaths: vi.fn().mockResolvedValue(undefined), ...batch },
    settings: { ...DEFAULT_SETTINGS },
    patch: vi.fn(),
    profiles: allProfiles([facturas]),
    rulesModified: false,
    applyProfile: vi.fn(),
    goToBatch: vi.fn(),
    ...over,
  };
  const h = renderHook((p: LaunchDeps) => useLaunchRequest(p), { initialProps: deps });
  return { h, deps };
}

describe("useLaunchRequest (spec E §3)", () => {
  it("al arrancar escucha primero y luego recoge una sola vez: añade como al soltar, avisa y oculta la bienvenida", async () => {
    take.mockResolvedValueOnce(req({ paths: ["C:\\a.pdf", "C:\\docs"] }));
    expand.mockResolvedValueOnce(["C:\\a.pdf", "C:\\docs\\b.pdf", "C:\\docs\\c.pdf"]);
    const { h, deps } = setup();
    await waitFor(() => expect(deps.batch.addPaths).toHaveBeenCalledWith(["C:\\a.pdf", "C:\\docs\\b.pdf", "C:\\docs\\c.pdf"]));
    expect(listen.mock.invocationCallOrder[0]).toBeLessThan(take.mock.invocationCallOrder[0]!);
    expect(take).toHaveBeenCalledTimes(1);
    expect(expand).toHaveBeenCalledWith(["C:\\a.pdf", "C:\\docs"], true);
    expect(deps.goToBatch).toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Se añadieron 3 PDFs desde otra aplicación.", { id: "launch-added" });
    expect(h.result.current).toMatchObject({ checked: true, startedWithPaths: true, queued: null });
  });

  it("sin nada recibido (o fuera de Tauri) solo marca que ya miró: la bienvenida puede mostrarse", async () => {
    take.mockRejectedValueOnce(new Error("sin Tauri"));
    const { h, deps } = setup();
    await waitFor(() => expect(h.result.current.checked).toBe(true));
    expect(h.result.current.startedWithPaths).toBe(false);
    expect(deps.batch.addPaths).not.toHaveBeenCalled();
  });

  it("cada «launch-request» recoge de nuevo; los ya cargados no se cuentan como nuevos", async () => {
    take.mockResolvedValueOnce(EMPTY_LAUNCH).mockResolvedValueOnce(req({ paths: ["C:\\a.pdf", "C:\\b.pdf"] }));
    const { deps } = setup({}, { paths: ["c:\\A.pdf"] });
    await waitFor(() => expect(take).toHaveBeenCalledTimes(1));
    await act(async () => fire());
    await waitFor(() => expect(deps.batch.addPaths).toHaveBeenCalledWith(["C:\\a.pdf", "C:\\b.pdf"]));
    expect(toast.success).toHaveBeenCalledWith("Se añadió 1 PDF desde otra aplicación.", { id: "launch-added" });
  });

  it("con una unión en curso se encolan y solo entran al pulsar «Añadirlos» con la corrida terminada (lote nuevo)", async () => {
    take.mockResolvedValueOnce(req({ paths: ["C:\\a.pdf"] }));
    const { h, deps } = setup({}, { phase: "running", paths: ["C:\\x.pdf"] });
    await waitFor(() => expect(h.result.current.queued?.paths).toEqual(["C:\\a.pdf"]));
    act(() => h.result.current.addQueued());
    expect(deps.batch.addPaths).not.toHaveBeenCalled();
    const finished = { ...deps, batch: { ...deps.batch, phase: "finished" as const } };
    h.rerender(finished);
    act(() => h.result.current.addQueued());
    await waitFor(() => expect(finished.batch.addPaths).toHaveBeenCalledWith(["C:\\a.pdf"]));
    expect(h.result.current.queued).toBeNull();
    expect(toast.success).toHaveBeenCalledWith("Se añadió 1 PDF desde otra aplicación.", { id: "launch-added" });
  });

  it("dos entregas seguidas actualizan un único aviso con el total", async () => {
    take.mockResolvedValueOnce(req({ paths: ["C:\a.pdf"] })).mockResolvedValueOnce(req({ paths: ["C:\b.pdf", "C:\c.pdf"] }));
    const { deps } = setup();
    await waitFor(() => expect(deps.batch.addPaths).toHaveBeenCalledTimes(1));
    clock += 2_000;
    await act(async () => fire());
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith("Se añadieron 3 PDFs desde otra aplicación.", { id: "launch-added" }));
  });

  it("descartar lo encolado no añade nada", async () => {
    take.mockResolvedValueOnce(req({ paths: ["C:\\a.pdf"] }));
    const { h, deps } = setup({}, { phase: "finished", paths: ["C:\\x.pdf"] });
    await waitFor(() => expect(h.result.current.queued).not.toBeNull());
    act(() => h.result.current.dismissQueued());
    expect(h.result.current.queued).toBeNull();
    expect(deps.batch.addPaths).not.toHaveBeenCalled();
  });

  it("lista vacía: aplica el perfil por nombre (sin acentos ni mayúsculas) y después el destino", async () => {
    take.mockResolvedValueOnce(req({ paths: ["C:\\a.pdf"], dest: "D:\\salida", profile: "FACTURACION" }));
    const { deps } = setup({ settings: { ...DEFAULT_SETTINGS, destination: "C:\\antes" } });
    await waitFor(() => expect(deps.patch).toHaveBeenCalledWith({ destination: "D:\\salida" }));
    expect(deps.applyProfile).toHaveBeenCalledWith("f");
    expect(vi.mocked(deps.applyProfile).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(deps.patch).mock.invocationCallOrder[0]!);
    expect(toast.info).toHaveBeenCalledWith("Se aplicó el perfil «Facturación» recibido de otra aplicación.");
  });

  it("con documentos y destino: --dest y --profile se ignoran con aviso", async () => {
    take.mockResolvedValueOnce(req({ paths: ["C:\\a.pdf"], dest: "D:\\salida", profile: "Facturación" }));
    const { deps } = setup({ settings: { ...DEFAULT_SETTINGS, destination: "C:\\antes" } }, { paths: ["C:\\x.pdf"] });
    await waitFor(() => expect(deps.batch.addPaths).toHaveBeenCalled());
    expect(deps.patch).not.toHaveBeenCalled();
    expect(deps.applyProfile).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith("Se ignoró --dest porque ya hay un destino elegido.");
    expect(toast.info).toHaveBeenCalledWith("Se ignoró --profile porque ya hay documentos cargados.");
  });

  it("un perfil inexistente o reglas sin guardar no cambian nada", async () => {
    take.mockResolvedValueOnce(req({ profile: "Otro" }));
    const a = setup();
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("No existe el perfil «Otro»."));
    expect(a.deps.applyProfile).not.toHaveBeenCalled();
    cleanup();
    take.mockResolvedValueOnce(req({ profile: "Facturación" }));
    const b = setup({ rulesModified: true });
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("Se ignoró --profile porque las reglas actuales tienen cambios sin guardar."));
    expect(b.deps.applyProfile).not.toHaveBeenCalled();
  });

  it("avisa de opciones no reconocidas y de lo ignorado con un único recuento", async () => {
    take.mockResolvedValueOnce(req({ notices: [{ code: "engine.launch.unknownOption", params: { option: "--run" } }], ignored: [{ reason: "remote", count: 2 }, { reason: "missing", count: 1 }] }));
    setup();
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(2));
    expect(toast.warning).toHaveBeenCalledWith("Opción no reconocida: --run");
    expect(toast.warning).toHaveBeenCalledWith("Se ignoraron 3 rutas: son de red o dispositivos y no existen.");
  });

  it("más de 20 000 PDFs tras expandir: entran los primeros y se avisa del resto", async () => {
    const many = Array.from({ length: MAX_LAUNCH_DOCS + 1 }, (_, i) => `C:\\d\\${i}.pdf`);
    take.mockResolvedValueOnce(req({ paths: ["C:\\d"] }));
    expand.mockResolvedValueOnce(many);
    const { deps } = setup();
    await waitFor(() => expect(deps.batch.addPaths).toHaveBeenCalledWith(many.slice(0, MAX_LAUNCH_DOCS)));
    expect(toast.warning).toHaveBeenCalledWith("Solo se añadieron los primeros 20000 PDFs recibidos; el resto se ignoró.");
  });

  it("una carpeta sin PDFs pasa a la lista tal cual para que muestre su motivo", async () => {
    take.mockResolvedValueOnce(req({ paths: ["C:\\vacia"] }));
    expand.mockResolvedValueOnce([]);
    const { deps } = setup();
    await waitFor(() => expect(deps.batch.addPaths).toHaveBeenCalledWith(["C:\\vacia"]));
    expect(toast.success).not.toHaveBeenCalled();
  });
});
