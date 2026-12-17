import { beforeEach, describe, expect, it, vi } from "vitest";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { finishedMessage, notifyFinished, notifyWatch, shouldNotify } from "./notify";
import type { Finished, LotResult } from "./types";

vi.mock("@tauri-apps/plugin-notification", () => ({ isPermissionGranted: vi.fn(), requestPermission: vi.fn(), sendNotification: vi.fn() }));

const lot = (n: number, status: LotResult["status"] = "sealed"): LotResult => ({ n, file: `L${n}.pdf`, pages: 1, bytes: 1, status, error: null });
const done = (over: Partial<Finished> = {}): Finished => ({ results: [lot(1), lot(2)], cancelled: false, error: null, ...over });

describe("shouldNotify", () => {
  it("solo con el ajuste activo y la ventana sin el foco", () => {
    expect(shouldNotify(true, false)).toBe(true);
    expect(shouldNotify(true, true)).toBe(false);
    expect(shouldNotify(false, false)).toBe(false);
  });
});

describe("finishedMessage", () => {
  it("éxito, avisos, cancelación y error se distinguen", () => {
    expect(finishedMessage(done())).toEqual({ title: "Unión terminada", body: "2 lotes unidos." });
    expect(finishedMessage(done({ results: [lot(1)] })).body).toBe("1 lote unido.");
    expect(finishedMessage(done(), 3).title).toBe("Unión terminada con avisos");
    expect(finishedMessage(done({ cancelled: true, results: [lot(1)] }))).toEqual({ title: "Unión cancelada", body: "1 lote unido antes de cancelar." });
    expect(finishedMessage(done({ error: "x" })).title).toBe("La unión no se completó");
  });
});

describe("notifyFinished", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(isPermissionGranted).mockResolvedValue(true);
  });
  it("con la ventana sin foco envía la notificación", async () => {
    expect(await notifyFinished(done(), { enabled: true, focused: false })).toBe(true);
    expect(sendNotification).toHaveBeenCalledWith({ title: "Unión terminada", body: "2 lotes unidos." });
  });
  it("con la ventana en primer plano o el ajuste apagado no envía nada ni pide permiso", async () => {
    expect(await notifyFinished(done(), { enabled: true, focused: true })).toBe(false);
    expect(await notifyFinished(done(), { enabled: false, focused: false })).toBe(false);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(isPermissionGranted).not.toHaveBeenCalled();
  });
  it("pide permiso si falta y no envía si se niega", async () => {
    vi.mocked(isPermissionGranted).mockResolvedValue(false);
    vi.mocked(requestPermission).mockResolvedValue("denied");
    expect(await notifyFinished(done(), { enabled: true, focused: false })).toBe(false);
    expect(sendNotification).not.toHaveBeenCalled();
    vi.mocked(requestPermission).mockResolvedValue("granted");
    expect(await notifyFinished(done(), { enabled: true, focused: false })).toBe(true);
  });
  it("un fallo del plugin se ignora", async () => {
    vi.mocked(isPermissionGranted).mockRejectedValue(new Error("sin servicio"));
    await expect(notifyFinished(done(), { enabled: true, focused: false })).resolves.toBe(false);
  });
});

describe("notifyWatch (carpeta vigilada)", () => {
  it("avisa con el título de la vigilancia aunque la ventana tenga el foco; sin permiso o sin servicio no falla", async () => {
    vi.mocked(sendNotification).mockClear();
    vi.mocked(isPermissionGranted).mockResolvedValue(true);
    expect(await notifyWatch("Se unieron 3 PDFs en 1 lotes.")).toBe(true);
    expect(sendNotification).toHaveBeenCalledWith({ title: "Carpeta vigilada", body: "Se unieron 3 PDFs en 1 lotes." });
    vi.mocked(isPermissionGranted).mockResolvedValue(false);
    vi.mocked(requestPermission).mockResolvedValue("denied");
    expect(await notifyWatch("x")).toBe(false);
    vi.mocked(isPermissionGranted).mockRejectedValue(new Error("sin servicio"));
    expect(await notifyWatch("x")).toBe(false);
  });
});
