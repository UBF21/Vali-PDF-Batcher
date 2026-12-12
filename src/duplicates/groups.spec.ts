import { describe, expect, it } from "vitest";
import type { DocInfo } from "../types";
import { buildSelection, extremes, folderOf, groupKey, pickKeeper, summarize, toRemove, type Criterion } from "./groups";

const doc = (path: string, modified: number): DocInfo => ({ path, name: path.split(/[\\/]/).pop()!, size: 10, pages: 1, status: "ok", modified });
const g = (...d: DocInfo[]) => d;

describe("folderOf", () => {
  it("normaliza separadores y quita el nombre", () => {
    expect(folderOf("C:\\Facturas\\2025\\a.pdf")).toBe("C:/Facturas/2025");
    expect(folderOf("C:/a.pdf")).toBe("C:");
    expect(folderOf("a.pdf")).toBe("");
    expect(folderOf("//srv/share/a.pdf")).toBe("//srv/share");
  });
});

describe("pickKeeper", () => {
  const grp = g(doc("C:/B/x.pdf", 300), doc("C:/A/x.pdf", 100), doc("C:/C/x.pdf", 200), doc("C:/A/y.pdf", 100));
  it("first: el primero de la lista", () => expect(pickKeeper(grp, { kind: "first" })).toBe("C:/B/x.pdf"));
  it("oldest: la menor fecha; en empate, el primero de la lista", () => expect(pickKeeper(grp, { kind: "oldest" })).toBe("C:/A/x.pdf"));
  it("newest: la mayor fecha", () => expect(pickKeeper(grp, { kind: "newest" })).toBe("C:/B/x.pdf"));
  it("newest: en empate gana el primero de la lista", () => expect(pickKeeper(g(doc("a", 5), doc("b", 5)), { kind: "newest" })).toBe("a"));
  it("fechas desconocidas (0) pierden frente a las conocidas en «más antiguo»", () => {
    expect(pickKeeper(g(doc("a", 0), doc("b", 50), doc("c", 70)), { kind: "oldest" })).toBe("b");
    expect(pickKeeper(g(doc("a", 0), doc("b", 0)), { kind: "oldest" })).toBe("a");
  });
  it("folder: el primero que está en la carpeta, sin distinguir mayúsculas ni separadores", () => {
    expect(pickKeeper(grp, { kind: "folder", folder: "c:\\c" })).toBe("C:/C/x.pdf");
    expect(pickKeeper(grp, { kind: "folder", folder: "C:/A" })).toBe("C:/A/x.pdf");
  });
  it("folder sin coincidencia: cae al primero (y una subcarpeta no cuenta como la carpeta)", () => {
    expect(pickKeeper(grp, { kind: "folder", folder: "D:/otra" })).toBe("C:/B/x.pdf");
    expect(pickKeeper(g(doc("C:/A/sub/x.pdf", 1), doc("C:/B/x.pdf", 1)), { kind: "folder", folder: "C:/A" })).toBe("C:/A/sub/x.pdf");
  });
  it("keepAll y grupo vacío: nadie se elige", () => {
    expect(pickKeeper(grp, { kind: "keepAll" })).toBeNull();
    expect(pickKeeper([], { kind: "first" })).toBeNull();
  });
});

describe("buildSelection, toRemove y summarize", () => {
  const g1 = g(doc("C:/A/a.pdf", 1), doc("C:/B/a.pdf", 2));
  const g2 = g(doc("C:/A/b.pdf", 5), doc("C:/B/b.pdf", 3), doc("C:/C/b.pdf", 4));
  const groups = [g1, g2];

  it("aplica el criterio a cada grupo y se quita todo lo demás", () => {
    const sel = buildSelection(groups, { kind: "oldest" }, new Map());
    expect(sel.get(groupKey(g1))).toBe("C:/A/a.pdf");
    expect(sel.get(groupKey(g2))).toBe("C:/B/b.pdf");
    expect(toRemove(groups, sel)).toEqual(["C:/B/a.pdf", "C:/A/b.pdf", "C:/C/b.pdf"]);
  });

  it("el ajuste manual manda sobre el criterio, pero solo si sigue en el grupo", () => {
    const manual = new Map([[groupKey(g1), "C:/B/a.pdf"]]);
    expect(buildSelection(groups, { kind: "first" }, manual).get(groupKey(g1))).toBe("C:/B/a.pdf");
    const stale = new Map([[groupKey(g1), "C:/Z/ya-no-esta.pdf"]]);
    expect(buildSelection(groups, { kind: "first" }, stale).get(groupKey(g1))).toBe("C:/A/a.pdf");
  });

  it("conservar todos no quita nada", () => {
    const sel = buildSelection(groups, { kind: "keepAll" }, new Map());
    expect(sel.size).toBe(0);
    expect(toRemove(groups, sel)).toEqual([]);
  });

  it("resumen: grupos, documentos, a quitar y carpetas distintas ordenadas", () => {
    const sel = buildSelection(groups, { kind: "first" }, new Map());
    expect(summarize(groups, sel)).toEqual({ groups: 2, docs: 5, remove: 3, folders: ["C:/A", "C:/B", "C:/C"] });
  });
});

describe("extremes", () => {
  it("marca el más antiguo y el más reciente; sin diferencias, ninguno", () => {
    expect(extremes(g(doc("a", 5), doc("b", 9), doc("c", 7)))).toEqual({ oldest: "a", newest: "b" });
    expect(extremes(g(doc("a", 5), doc("b", 5)))).toEqual({ oldest: null, newest: null });
    expect(extremes(g(doc("a", 0), doc("b", 9)))).toEqual({ oldest: null, newest: null });
  });
});

describe("propiedades (semilla fija)", () => {
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const folders = ["C:/A", "C:/B", "D:/C", "C:/b"];
  const criteria = (): Criterion[] => [{ kind: "first" }, { kind: "oldest" }, { kind: "newest" }, { kind: "folder", folder: folders[Math.floor(rnd() * folders.length)] as string }, { kind: "keepAll" }];

  function randomGroups(): DocInfo[][] {
    let n = 0;
    return Array.from({ length: 1 + Math.floor(rnd() * 8) }, () =>
      Array.from({ length: 2 + Math.floor(rnd() * 5) }, () => doc(`${folders[Math.floor(rnd() * folders.length)]}/f${n++}.pdf`, Math.floor(rnd() * 4) * 100)),
    );
  }

  it("por grupo queda exactamente uno (salvo conservar todos), lo quitado y lo conservado no se cruzan, y no depende del orden de los grupos", () => {
    for (let i = 0; i < 200; i++) {
      const groups = randomGroups();
      for (const c of criteria()) {
        const sel = buildSelection(groups, c, new Map());
        const gone = new Set(toRemove(groups, sel));
        const kept = new Set(sel.values());
        for (const k of kept) expect(gone.has(k)).toBe(false);
        if (c.kind === "keepAll") expect(gone.size).toBe(0);
        else for (const grp of groups) expect(grp.filter((d) => !gone.has(d.path))).toHaveLength(1);
        const rev = [...groups].reverse();
        expect(new Set(toRemove(rev, buildSelection(rev, c, new Map())))).toEqual(gone);
        expect(buildSelection(groups, c, sel)).toEqual(sel); // idempotente: reaplicar la propia elección no cambia nada
      }
    }
  });
});
