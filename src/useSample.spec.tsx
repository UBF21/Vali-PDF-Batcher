// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { api } from "./api";
import { useSample } from "./useSample";
import type { SampleSet } from "./types";

vi.mock("./api", () => ({ api: { createSamplePdfs: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }));

const set: SampleSet = {
  paths: ["C:/tmp/a.pdf", "C:/tmp/cifrado.pdf", "C:/tmp/roto.pdf"],
  password: "clave-de-prueba",
  encrypted: "cifrado.pdf",
  damaged: "roto.pdf",
  destination: "C:/tmp/salida",
};

function setup(over: { destination?: string; phase?: "idle" | "running" | "finished" } = {}) {
  const addPaths = vi.fn().mockResolvedValue(undefined);
  const updateSettings = vi.fn();
  const goToBatch = vi.fn();
  const { result } = renderHook(() =>
    useSample({ destination: over.destination ?? "", updateSettings, batch: { addPaths, phase: over.phase ?? "idle" }, goToBatch }),
  );
  return { run: () => act(() => result.current()), addPaths, updateSettings, goToBatch };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.createSamplePdfs).mockResolvedValue(set);
});

describe("useSample", () => {
  it("añade las rutas devueltas al lote y va a la vista de lotes", async () => {
    const s = setup();
    await s.run();
    expect(s.addPaths).toHaveBeenCalledWith(set.paths);
    expect(s.goToBatch).toHaveBeenCalled();
  });

  it("fija el destino sugerido solo si el usuario no tiene uno", async () => {
    const sin = setup({ destination: "  " });
    await sin.run();
    expect(sin.updateSettings).toHaveBeenCalledWith({ destination: set.destination });
    const con = setup({ destination: "C:/mio" });
    await con.run();
    expect(con.updateSettings).not.toHaveBeenCalled();
  });

  it("avisa la contraseña que devolvió el backend y distingue el cifrado del dañado", async () => {
    const s = setup();
    await s.run();
    const [title, opts] = vi.mocked(toast.info).mock.calls[0] as unknown as [string, { description: string }];
    const text = `${title} ${opts.description}`;
    expect(text).toContain(set.password);
    expect(text).toContain(set.encrypted);
    expect(text).toContain(set.damaged);
  });

  it("no hace nada mientras se une un lote", async () => {
    const s = setup({ phase: "running" });
    await s.run();
    expect(api.createSamplePdfs).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  });

  it("si falla el backend avisa y no toca el lote", async () => {
    vi.mocked(api.createSamplePdfs).mockRejectedValue("sin qpdf");
    const s = setup();
    await s.run();
    expect(toast.error).toHaveBeenCalled();
    expect(s.addPaths).not.toHaveBeenCalled();
    expect(s.updateSettings).not.toHaveBeenCalled();
  });
});

describe("useSample: aviso de contraseña", () => {
  it("explica que se escribe la contraseña en la fila y que el dañado queda pendiente", async () => {
    const s = setup();
    await s.run();
    const [, opts] = vi.mocked(toast.info).mock.calls[0] as unknown as [string, { description: string }];
    expect(opts.description).not.toMatch(/aún no pide/i);
    expect(opts.description).toMatch(/fila/i);
    expect(opts.description).toMatch(/Probar/);
    expect(opts.description).toContain(set.damaged);
    expect(opts.description).toMatch(/pendiente/i);
  });
});

describe("useSample: posición del aviso", () => {
  it("no se coloca arriba a la derecha (taparía el indicador de pasos del encabezado) sino abajo", async () => {
    const s = setup();
    await s.run();
    const [, opts] = vi.mocked(toast.info).mock.calls[0] as unknown as [string, { position: string }];
    expect(opts.position).toMatch(/^bottom-/);
  });
});
