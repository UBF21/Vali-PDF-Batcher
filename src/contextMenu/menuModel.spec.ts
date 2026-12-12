import { describe, expect, it } from "vitest";
import { buildMenu, CONFIRM_REMOVE_AFTER, flattenMenu, type MenuCtx, type MenuDoc, type MenuItemModel, type MenuTarget } from "./menuModel";

const doc = (n: string, lot: number | null = 1, status: MenuDoc["status"] = "ok"): MenuDoc => ({ path: `C:/in/${n}`, name: n, status, lot });
const ctx = (over: Partial<MenuCtx> = {}): MenuCtx => ({ manualOrder: false, selected: new Set(), inDuplicateGroup: new Set(), lots: 3, canPreview: true, ...over });
const ids = (items: MenuItemModel[]) => items.map((i) => i.id);
const byId = (items: MenuItemModel[], id: string) => flattenMenu(items).find((i) => i.id === id);
const sepBefore = (items: MenuItemModel[]) => items.filter((i) => i.separatorBefore).map((i) => i.id);

describe("menú de documento (spec 2 §2.2)", () => {
  const t = (d: MenuDoc, many: MenuDoc[] = []): MenuTarget => ({ kind: "doc", doc: d, many });

  it("sin orden manual: ver, abrir, mostrar, copiar, seleccionar, «Mover» deshabilitado con su explicación y quitar", () => {
    const m = buildMenu(t(doc("a.pdf")), ctx());
    expect(ids(m)).toEqual(["preview", "details", "open", "reveal", "copyPath", "copyName", "select", "moveNeedsManual", "remove"]);
    const move = byId(m, "moveNeedsManual")!;
    expect(move.disabled).toBe(true);
    expect(move.hint?.key).toBe("ctx.doc.moveNeedsManualHint");
    expect(byId(m, "up")).toBeUndefined();
    expect(sepBefore(m)).toEqual(["select", "remove"]);
  });

  it("«Quitar de la lista» es la única entrada destructiva y anuncia Supr", () => {
    const m = buildMenu(t(doc("a.pdf")), ctx());
    expect(m.filter((i) => i.destructive).map((i) => i.id)).toEqual(["remove"]);
    expect(byId(m, "remove")!.shortcut).toBe("Supr");
    expect(byId(m, "remove")!.action).toEqual({ type: "remove", paths: ["C:/in/a.pdf"], label: "a.pdf" });
  });

  it("con orden manual añade Subir, Bajar (con sus atajos) y el submenú «Mover a otro lote»", () => {
    const m = buildMenu(t(doc("a.pdf", 2)), ctx({ manualOrder: true }));
    expect(ids(m)).toContain("up");
    expect(byId(m, "up")!.shortcut).toBe("Alt+↑");
    expect(byId(m, "down")!.shortcut).toBe("Alt+↓");
    const sub = byId(m, "moveTo")!;
    expect(ids(sub.children!)).toEqual(["moveToPrev", "moveToNext", "moveToPick"]);
    expect(byId(m, "moveNeedsManual")).toBeUndefined();
  });

  it("el primer lote no ofrece «al lote anterior» y el último no ofrece «al siguiente»", () => {
    const first = buildMenu(t(doc("a.pdf", 1)), ctx({ manualOrder: true }));
    expect(ids(byId(first, "moveTo")!.children!)).toEqual(["moveToNext", "moveToPick"]);
    const last = buildMenu(t(doc("a.pdf", 3)), ctx({ manualOrder: true }));
    expect(ids(byId(last, "moveTo")!.children!)).toEqual(["moveToPrev", "moveToPick"]);
  });

  it("con un solo lote no hay a dónde mover: sin submenú", () => {
    const m = buildMenu(t(doc("a.pdf", 1)), ctx({ manualOrder: true, lots: 1 }));
    expect(byId(m, "moveTo")).toBeUndefined();
    expect(byId(m, "up")).toBeDefined();
  });

  it("el primero de todos no puede subir y el último no puede bajar", () => {
    expect(byId(buildMenu(t(doc("a.pdf")), ctx({ manualOrder: true, edge: "first" })), "up")!.disabled).toBe(true);
    expect(byId(buildMenu(t(doc("a.pdf")), ctx({ manualOrder: true, edge: "first" })), "down")!.disabled).toBeFalsy();
    expect(byId(buildMenu(t(doc("a.pdf")), ctx({ manualOrder: true, edge: "last" })), "down")!.disabled).toBe(true);
    const only = buildMenu(t(doc("a.pdf")), ctx({ manualOrder: true, edge: "only" }));
    expect([byId(only, "up")!.disabled, byId(only, "down")!.disabled]).toEqual([true, true]);
  });

  it("«Seleccionar» pasa a «Quitar de la selección» si ya está marcado", () => {
    const a = doc("a.pdf");
    expect(byId(buildMenu(t(a), ctx()), "select")!.action).toEqual({ type: "select", paths: [a.path], on: true });
    const m = buildMenu(t(a), ctx({ selected: new Set([a.path]) }));
    expect(byId(m, "select")).toBeUndefined();
    expect(byId(m, "deselect")!.action).toEqual({ type: "select", paths: [a.path], on: false });
    expect(byId(m, "deselect")!.shortcut).toBe("Espacio");
  });

  it("«Ver duplicados…» solo si el documento está en un grupo de duplicados", () => {
    const a = doc("a.pdf");
    expect(byId(buildMenu(t(a), ctx()), "duplicates")).toBeUndefined();
    const m = buildMenu(t(a), ctx({ inDuplicateGroup: new Set([a.path]) }));
    expect(byId(m, "duplicates")!.action).toEqual({ type: "duplicates", path: a.path });
    expect(ids(m).indexOf("duplicates")).toBeLessThan(ids(m).indexOf("remove"));
  });

  it("sin dónde ampliar la miniatura no ofrece ver ni detalles", () => {
    const m = buildMenu(t(doc("a.pdf")), ctx({ canPreview: false }));
    expect(ids(m)).not.toContain("preview");
    expect(ids(m)).not.toContain("details");
  });

  it("Detalles lleva el atajo Intro y abre con el panel desplegado; Ver miniatura, sin él", () => {
    const m = buildMenu(t(doc("a.pdf")), ctx());
    expect(byId(m, "details")!.action).toEqual({ type: "preview", path: "C:/in/a.pdf", details: true });
    expect(byId(m, "details")!.shortcut).toBe("Intro");
    expect(byId(m, "preview")!.action).toEqual({ type: "preview", path: "C:/in/a.pdf", details: false });
  });

  it("copiar ruta y nombre llevan el texto exacto", () => {
    const m = buildMenu(t(doc("a b.pdf")), ctx());
    expect(byId(m, "copyPath")!.action).toEqual({ type: "copy", text: "C:/in/a b.pdf", what: "path" });
    expect(byId(m, "copyName")!.action).toEqual({ type: "copy", text: "a b.pdf", what: "name" });
  });
});

describe("menú con varios documentos marcados (spec 2 §2.7)", () => {
  const many = [doc("a.pdf", 1), doc("b.pdf", 2), doc("c.pdf", 2)];
  const target: MenuTarget = { kind: "doc", doc: many[1]!, many };

  it("ofrece copiar las rutas, quitar la selección y quitarlos, y oculta lo de un solo documento", () => {
    const m = buildMenu(target, ctx());
    expect(ids(m)).toEqual(["copyPaths", "clearSelection", "remove"]);
    expect(m[0]!.label).toEqual({ key: "ctx.many.copyPaths", params: { count: 3 } });
    expect(m[0]!.action).toEqual({ type: "copy", text: "C:/in/a.pdf\nC:/in/b.pdf\nC:/in/c.pdf", what: "paths" });
    expect(m[2]!.label).toEqual({ key: "ctx.many.remove", params: { count: 3 } });
    expect(m[2]!.destructive).toBe(true);
    expect(byId(m, "open")).toBeUndefined();
    expect(byId(m, "details")).toBeUndefined();
  });

  it("con orden manual añade «Mover N documentos…» con el lote del primero como referencia", () => {
    const m = buildMenu(target, ctx({ manualOrder: true }));
    const move = byId(m, "moveTo")!;
    expect(move.label).toEqual({ key: "ctx.many.move", params: { count: 3 } });
    // El de menor número de lote es el 1: no hay «anterior».
    expect(ids(move.children!)).toEqual(["moveToNext", "moveToPick"]);
    expect(move.children![0]!.action).toEqual({ type: "moveToLot", paths: many.map((d) => d.path), to: "next" });
  });

  it("los pendientes de la selección no se mueven", () => {
    const withPending = [doc("a.pdf", 1), doc("p.pdf", null, "corrupt")];
    const m = buildMenu({ kind: "doc", doc: withPending[0]!, many: withPending }, ctx({ manualOrder: true }));
    expect(byId(m, "moveTo")!.children!.every((c) => c.action?.type !== "moveToLot" || (c.action.paths.length === 1 && c.action.paths[0] === "C:/in/a.pdf"))).toBe(true);
  });

  it("si solo hay pendientes marcados no hay «Mover»", () => {
    const only = [doc("p.pdf", null, "corrupt"), doc("q.pdf", null, "needsPassword")];
    const m = buildMenu({ kind: "pending", doc: only[0]!, many: only }, ctx({ manualOrder: true }));
    expect(byId(m, "moveTo")).toBeUndefined();
  });
});

describe("menú de pendiente (spec 2 §2.3)", () => {
  const pend = (status: MenuDoc["status"]): MenuTarget => ({ kind: "pending", doc: doc("x.pdf", null, status), many: [] });

  it("protegido: Detalles, abrir, mostrar, copiar, seleccionar, «Introducir contraseña…» y quitar", () => {
    const m = buildMenu(pend("needsPassword"), ctx());
    expect(ids(m)).toEqual(["details", "open", "reveal", "copyPath", "copyName", "select", "askPassword", "remove"]);
    expect(byId(m, "askPassword")!.action).toEqual({ type: "askPassword", path: "C:/in/x.pdf" });
  });

  it("dañado: no ofrece contraseña; protegido con contraseña mala sí", () => {
    expect(ids(buildMenu(pend("corrupt"), ctx()))).not.toContain("askPassword");
    expect(ids(buildMenu(pend("wrongPassword"), ctx()))).toContain("askPassword");
  });

  it("solo en la nube: no ofrece abrir (bajaría el archivo de OneDrive) pero sí mostrar y copiar", () => {
    const m = buildMenu(pend("cloudOnly"), ctx());
    expect(ids(m)).not.toContain("open");
    expect(ids(m)).toContain("reveal");
    expect(ids(m)).toContain("copyPath");
  });

  it("un pendiente nunca ofrece subir, bajar ni mover", () => {
    const m = buildMenu(pend("corrupt"), ctx({ manualOrder: true }));
    for (const id of ["up", "down", "moveTo", "moveNeedsManual"]) expect(byId(m, id)).toBeUndefined();
  });
});

describe("menú de lote y de pendientes (spec 2 §2.4)", () => {
  const docs = [doc("a.pdf"), doc("b.pdf")];

  it("lote: seleccionar los N, copiar la lista y quitar (sin confirmación hasta 10)", () => {
    const m = buildMenu({ kind: "lot", lot: 2, docs }, ctx());
    expect(ids(m)).toEqual(["lotSelect", "lotCopy", "lotRemove"]);
    expect(m[0]!.label).toEqual({ key: "ctx.lot.select", params: { count: 2 } });
    expect(m[1]!.action).toEqual({ type: "copy", text: "a.pdf\nb.pdf", what: "list" });
    expect(m[2]!.destructive).toBe(true);
    expect(m[2]!.action).toEqual({ type: "remove", paths: ["C:/in/a.pdf", "C:/in/b.pdf"], label: "", confirmLot: undefined });
  });

  it("con todo el lote marcado ofrece quitar la selección", () => {
    const m = buildMenu({ kind: "lot", lot: 1, docs }, ctx({ selected: new Set(docs.map((d) => d.path)) }));
    expect(ids(m)).toEqual(["lotDeselect", "lotCopy", "lotRemove"]);
  });

  it(`quitar un lote de más de ${CONFIRM_REMOVE_AFTER} documentos pide confirmación (con su número de lote)`, () => {
    const big = Array.from({ length: CONFIRM_REMOVE_AFTER + 1 }, (_, i) => doc(`f${i}.pdf`));
    const exact = Array.from({ length: CONFIRM_REMOVE_AFTER }, (_, i) => doc(`f${i}.pdf`));
    const remove = (d: MenuDoc[]) => byId(buildMenu({ kind: "lot", lot: 3, docs: d }, ctx()), "lotRemove")!.action as { confirmLot?: number };
    expect(remove(big).confirmLot).toBe(3);
    expect(remove(exact).confirmLot).toBeUndefined();
  });

  it("un lote sin documentos no tiene menú", () => {
    expect(buildMenu({ kind: "lot", lot: 1, docs: [] }, ctx())).toEqual([]);
    expect(buildMenu({ kind: "pendingHeader", docs: [] }, ctx())).toEqual([]);
  });

  it("encabezado de pendientes: contraseña común solo si hay protegidos, y quitar todos", () => {
    const protectedDocs = [doc("p.pdf", null, "needsPassword"), doc("q.pdf", null, "corrupt")];
    const m = buildMenu({ kind: "pendingHeader", docs: protectedDocs }, ctx());
    expect(ids(m)).toEqual(["askPasswordAll", "pendingRemove"]);
    expect(m[1]!.destructive).toBe(true);
    const none = buildMenu({ kind: "pendingHeader", docs: [doc("q.pdf", null, "corrupt")] }, ctx());
    expect(ids(none)).toEqual(["pendingRemove"]);
  });
});

describe("menú de archivo generado (resultado)", () => {
  it("abrir, mostrar y copiar la ruta, y nada más", () => {
    const m = buildMenu({ kind: "output", doc: doc("Lote_001.pdf") }, ctx());
    expect(ids(m)).toEqual(["open", "reveal", "copyPath", "copyName"]);
  });
});

describe("invariantes de la matriz", () => {
  const states: MenuDoc["status"][] = ["ok", "needsPassword", "wrongPassword", "corrupt", "unreadable", "zeroPages", "cloudOnly"];
  it("ninguna combinación produce ids repetidos ni separadores sueltos, y toda entrada hoja tiene acción o está deshabilitada", () => {
    for (const status of states)
      for (const manualOrder of [true, false])
        for (const sel of [true, false])
          for (const lot of [1, 2, null]) {
            const d = doc("x.pdf", lot, status);
            const kind = lot === null ? "pending" : "doc";
            const m = buildMenu({ kind, doc: d, many: [] } as MenuTarget, ctx({ manualOrder, selected: new Set(sel ? [d.path] : []) }));
            const all = flattenMenu(m);
            expect(new Set(all.map((i) => i.id)).size).toBe(all.length);
            expect(m[0]?.separatorBefore).toBeFalsy();
            for (const leaf of all.filter((i) => !i.children)) expect(Boolean(leaf.action) || leaf.disabled === true).toBe(true);
          }
  });
});
