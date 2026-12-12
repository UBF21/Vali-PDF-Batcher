// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DocInfo, Plan } from "../types";
import type { MenuAction } from "./menuModel";
import { focusPassword, performAction, targetLot, type MenuHost, type PerformDeps } from "./performAction";

const d = (n: string): DocInfo => ({ path: `C:/in/${n}`, name: n, size: 1, pages: 1, status: "ok", modified: 0 });
const docs = [d("a.pdf"), d("b.pdf"), d("c.pdf")];
const plan: Plan = {
  lots: [
    { n: 1, docs: [0], pages: 1, estBytes: 1, exceeds: false },
    { n: 2, docs: [1], pages: 1, estBytes: 1, exceeds: false },
    { n: 3, docs: [2], pages: 1, estBytes: 1, exceeds: false },
  ],
  pending: [],
  stats: { lots: 3, pages: 3, fill: 1, estBytes: 1, low: 0, exceeds: 0 },
};

function setup() {
  const host = {
    docs,
    plan,
    setPicked: vi.fn(),
    openPreview: vi.fn(),
    openDoc: vi.fn().mockResolvedValue(undefined),
    reveal: vi.fn().mockResolvedValue(undefined),
    move: vi.fn(),
    moveToLot: vi.fn(),
    remove: vi.fn(),
    showDuplicates: vi.fn(),
    onError: vi.fn(),
  } satisfies MenuHost;
  const deps = { host, copy: vi.fn(), pickLot: vi.fn(), confirmRemove: vi.fn(), moveTo: vi.fn(), errOpen: (e: unknown) => `E:${String(e)}`, errPassword: "SIN-CAMPO" } satisfies PerformDeps;
  const run = (a: MenuAction) => performAction(a, deps);
  return { host, deps, run };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("performAction", () => {
  it("cada acción llama a lo que le toca", () => {
    const { host, deps, run } = setup();
    run({ type: "preview", path: "p", details: true });
    expect(host.openPreview).toHaveBeenCalledWith("p", true);
    run({ type: "reveal", path: "p" });
    expect(host.reveal).toHaveBeenCalledWith("p");
    run({ type: "copy", text: "t", what: "name" });
    expect(deps.copy).toHaveBeenCalledWith("t", "name");
    run({ type: "move", path: "p", delta: -1 });
    expect(host.move).toHaveBeenCalledWith("p", -1);
    run({ type: "duplicates", path: "p" });
    expect(host.showDuplicates).toHaveBeenCalledWith("p");
  });

  it("abrir: si falla, avisa con el motivo", async () => {
    const { host, run } = setup();
    host.openDoc.mockRejectedValueOnce("El archivo ya no existe");
    run({ type: "open", path: "p" });
    await vi.waitFor(() => expect(host.onError).toHaveBeenCalledWith("E:El archivo ya no existe"));
  });

  it("seleccionar añade o quita sin tocar el resto, y «Quitar la selección» la vacía", () => {
    const { host, run } = setup();
    run({ type: "select", paths: ["x", "y"], on: true });
    const add = host.setPicked.mock.calls[0]![0] as (p: Set<string>) => Set<string>;
    expect([...add(new Set(["z"]))]).toEqual(["z", "x", "y"]);
    run({ type: "select", paths: ["x"], on: false });
    const del = host.setPicked.mock.calls[1]![0] as (p: Set<string>) => Set<string>;
    expect([...del(new Set(["x", "z"]))]).toEqual(["z"]);
    run({ type: "clearSelection" });
    expect(host.setPicked.mock.calls[2]![0]).toEqual(new Set());
  });

  it("quitar: directo con su nombre si es uno; con confirmación si trae confirmLot", () => {
    const { host, deps, run } = setup();
    run({ type: "remove", paths: ["a"], label: "a.pdf" });
    expect(host.remove).toHaveBeenCalledWith(["a"], "a.pdf");
    run({ type: "remove", paths: ["a", "b"], label: "" });
    expect(host.remove).toHaveBeenLastCalledWith(["a", "b"], undefined);
    run({ type: "remove", paths: ["a", "b"], label: "", confirmLot: 4 });
    expect(deps.confirmRemove).toHaveBeenCalledWith(["a", "b"], 4);
    expect(host.remove).toHaveBeenCalledTimes(2);
  });

  it("mover: anterior y siguiente calculan el lote; «Elegir» abre el selector", () => {
    const { deps, run } = setup();
    run({ type: "moveToLot", paths: ["C:/in/b.pdf"], to: "prev" });
    expect(deps.moveTo).toHaveBeenLastCalledWith(["C:/in/b.pdf"], 1);
    run({ type: "moveToLot", paths: ["C:/in/b.pdf"], to: "next" });
    expect(deps.moveTo).toHaveBeenLastCalledWith(["C:/in/b.pdf"], 3);
    run({ type: "moveToLot", paths: ["C:/in/b.pdf"], to: "pick" });
    expect(deps.pickLot).toHaveBeenCalledWith(["C:/in/b.pdf"]);
  });

  it("contraseña: enfoca el campo del documento o el común; si no hay campo, avisa", () => {
    const { host, run } = setup();
    document.body.innerHTML = `<input data-password-for="C:/in/p.pdf" id="uno"><input id="common-password">`;
    run({ type: "askPassword", path: "C:/in/p.pdf" });
    expect(document.activeElement?.id).toBe("uno");
    run({ type: "askPasswordAll" });
    expect(document.activeElement?.id).toBe("common-password");
    expect(host.onError).not.toHaveBeenCalled();
    run({ type: "askPassword", path: "C:/in/otro.pdf" });
    expect(host.onError).toHaveBeenCalledWith("SIN-CAMPO");
  });
});

describe("targetLot y focusPassword", () => {
  it("con varios documentos parte del lote menor", () => {
    expect(targetLot(["C:/in/b.pdf", "C:/in/c.pdf"], "next", docs, plan)).toBe(3);
    expect(targetLot(["C:/in/b.pdf", "C:/in/c.pdf"], "prev", docs, plan)).toBe(1);
  });
  it("sin plan no revienta", () => {
    expect(targetLot(["x"], "next", docs, null)).toBe(2);
    expect(focusPassword("x")).toBe(false);
  });
});
