// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { useDefaultDestination } from "./useDefaultDestination";

vi.mock("./api", () => ({ api: { dirStatus: vi.fn() } }));

const mocked = vi.mocked(api);
const ok = { exists: true, writable: true, local: true };
const patch = vi.fn();
const apart = ["C:\\a\\x.pdf", "C:\\b\\y.pdf"];
const deep = ["C:\\datos\\a\\x.pdf", "C:\\datos\\b\\y.pdf"];

type Props = { ready?: boolean; destination?: string; last?: string; paths: string[] };
const setup = (initial: Props) =>
  renderHook((p: Props) => useDefaultDestination({ ready: p.ready ?? true, destination: p.destination ?? "", lastDestination: p.last ?? "", paths: p.paths, patch }), { initialProps: initial });

beforeEach(() => {
  vi.resetAllMocks();
  patch.mockReset();
  mocked.dirStatus.mockResolvedValue(ok);
});
afterEach(cleanup);

describe("useDefaultDestination", () => {
  it("un solo origen: propone «Unidos» junto a los archivos sin consultar el disco", async () => {
    const h = setup({ paths: ["C:\\in\\a.pdf", "C:\\in\\b.pdf"], last: "D:\\Salida" });
    await waitFor(() => expect(patch).toHaveBeenCalledWith({ destination: "C:\\in\\Unidos" }));
    expect(mocked.dirStatus).not.toHaveBeenCalled();
    h.rerender({ paths: ["C:\\in\\a.pdf", "C:\\in\\b.pdf"], last: "D:\\Salida", destination: "C:\\in\\Unidos" });
    expect(h.result.current).toBe("near");
  });

  it("(a) varios orígenes y la última carpeta usable: la propone, con la pista «last»", async () => {
    const h = setup({ paths: apart, last: "D:\\Salida" });
    await waitFor(() => expect(patch).toHaveBeenCalledWith({ destination: "D:\\Salida" }));
    expect(mocked.dirStatus).toHaveBeenCalledWith("D:\\Salida");
    h.rerender({ paths: apart, last: "D:\\Salida", destination: "D:\\Salida" });
    expect(h.result.current).toBe("last");
  });

  it("(b) sin última y con el ancestro en la raíz de la unidad: no propone nada y la pista dice «elige»", async () => {
    const h = setup({ paths: apart });
    await waitFor(() => expect(h.result.current).toBe("none"));
    expect(patch).not.toHaveBeenCalled();
    expect(mocked.dirStatus).not.toHaveBeenCalled();
  });

  it("(c) con la última inexistente, sin permiso de escritura, remota o con la consulta fallida: el ancestro común", async () => {
    for (const status of [{ ...ok, exists: false }, { ...ok, writable: false }, { ...ok, local: false }]) {
      patch.mockReset();
      mocked.dirStatus.mockResolvedValue(status);
      setup({ paths: deep, last: "E:\\Desconectada" });
      await waitFor(() => expect(patch).toHaveBeenCalledWith({ destination: "C:\\datos\\Unidos" }));
      cleanup();
    }
    patch.mockReset();
    mocked.dirStatus.mockRejectedValue(new Error("sin comando"));
    setup({ paths: deep, last: "E:\\Desconectada" });
    await waitFor(() => expect(patch).toHaveBeenCalledWith({ destination: "C:\\datos\\Unidos" }));
  });

  it("la carpeta común lleva su propia pista «common», no «near»", async () => {
    const h = setup({ paths: deep });
    await waitFor(() => expect(patch).toHaveBeenCalledWith({ destination: "C:\\datos\\Unidos" }));
    h.rerender({ paths: deep, destination: "C:\\datos\\Unidos" });
    expect(h.result.current).toBe("common");
  });

  it("la pista desaparece en cuanto la persona elige otra carpeta", async () => {
    const h = setup({ paths: apart, last: "D:\\Salida" });
    await waitFor(() => expect(patch).toHaveBeenCalled());
    h.rerender({ paths: apart, last: "D:\\Salida", destination: "D:\\Salida" });
    expect(h.result.current).toBe("last");
    h.rerender({ paths: apart, last: "D:\\Salida", destination: "F:\\Otra" });
    expect(h.result.current).toBeNull();
  });

  it("un destino ya elegido manda: no se consulta ni se reemplaza", async () => {
    const h = setup({ paths: apart, last: "D:\\Salida", destination: "F:\\Mia" });
    await act(async () => undefined);
    expect(patch).not.toHaveBeenCalled();
    expect(mocked.dirStatus).not.toHaveBeenCalled();
    expect(h.result.current).toBeNull();
  });

  it("no propone sin ajustes cargados ni sin documentos", async () => {
    setup({ ready: false, paths: apart, last: "D:\\Salida" });
    setup({ paths: [], last: "D:\\Salida" });
    await act(async () => undefined);
    expect(patch).not.toHaveBeenCalled();
  });

  it("si la persona vacía el destino a propósito no se vuelve a sugerir para la misma lista, pero sí si la lista cambia", async () => {
    const h = setup({ paths: apart, last: "D:\\Salida" });
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    h.rerender({ paths: apart, last: "D:\\Salida", destination: "D:\\Salida" });
    h.rerender({ paths: apart, last: "D:\\Salida", destination: "" });
    await act(async () => undefined);
    expect(patch).toHaveBeenCalledTimes(1);
    h.rerender({ paths: [...apart, "C:\\c\\z.pdf"], last: "D:\\Salida", destination: "" });
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
  });

  it("una respuesta que llega tras cambiar la lista se descarta", async () => {
    let release!: (s: typeof ok) => void;
    mocked.dirStatus.mockImplementationOnce(() => new Promise((r) => (release = r))).mockResolvedValueOnce({ ...ok, exists: false });
    const h = setup({ paths: apart, last: "D:\\Salida" });
    h.rerender({ paths: deep, last: "D:\\Salida" });
    await waitFor(() => expect(patch).toHaveBeenCalledWith({ destination: "C:\\datos\\Unidos" }));
    await act(async () => release(ok));
    expect(patch).toHaveBeenCalledTimes(1);
  });
});
