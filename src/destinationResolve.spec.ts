import { describe, expect, it } from "vitest";
import { commonAncestor, resolveDefaultDestination } from "./destination";

const usable = (...dirs: string[]) => (d: string) => dirs.includes(d);
const none = usable();

describe("commonAncestor", () => {
  it("la carpeta común más profunda, sin distinguir mayúsculas y con la ortografía del primero", () => {
    expect(commonAncestor(["C:\\datos\\a\\x.pdf", "C:\\datos\\b\\y.pdf"])).toBe("C:\\datos");
    expect(commonAncestor(["C:\\Datos\\a\\x.pdf", "c:\\datos\\b\\y.pdf"])).toBe("C:\\Datos");
  });
  it("con carpetas anidadas es la más externa", () => {
    expect(commonAncestor(["C:\\datos\\a\\b\\x.pdf", "C:\\datos\\y.pdf"])).toBe("C:\\datos");
    expect(commonAncestor(["C:\\datos\\y.pdf", "C:\\datos\\a\\b\\x.pdf"])).toBe("C:\\datos");
  });
  it("respeta la barra de las rutas", () => {
    expect(commonAncestor(["C:/datos/a/x.pdf", "C:/datos/b/y.pdf"])).toBe("C:/datos");
  });
  it("si solo comparten la unidad, es la raíz de la unidad", () => {
    expect(commonAncestor(["C:\\a\\x.pdf", "C:\\b\\y.pdf"])).toBe("C:\\");
  });
  it("con unidades distintas, sin carpeta, de red o vacío, no hay ancestro", () => {
    expect(commonAncestor(["C:\\a\\x.pdf", "D:\\a\\y.pdf"])).toBeNull();
    expect(commonAncestor(["a.pdf", "C:\\a\\y.pdf"])).toBeNull();
    expect(commonAncestor(["\\\\srv\\recurso\\a\\x.pdf", "\\\\srv\\recurso\\b\\y.pdf"])).toBeNull();
    expect(commonAncestor(["//srv/recurso/a/x.pdf", "//srv/recurso/b/y.pdf"])).toBeNull();
    expect(commonAncestor([])).toBeNull();
  });
});

describe("resolveDefaultDestination (spec I §3.2)", () => {
  const two = ["C:\\a\\x.pdf", "C:\\b\\y.pdf"];

  it("1) un solo origen: «Unidos» junto a los archivos, como siempre", () => {
    expect(resolveDefaultDestination(["C:\\in\\a.pdf", "C:\\in\\b.pdf"], "D:\\Salida", usable("D:\\Salida"))).toEqual({ dir: "C:\\in\\Unidos", reason: "near" });
  });
  it("(a) varios orígenes y una última carpeta que existe y se puede escribir: se propone ella, con su pista", () => {
    expect(resolveDefaultDestination(two, "D:\\Salida", usable("D:\\Salida"))).toEqual({ dir: "D:\\Salida", reason: "last" });
  });
  it("(b) sin última: el ancestro común más «Unidos»; si es la raíz de la unidad, vacío con «none»", () => {
    expect(resolveDefaultDestination(["C:\\datos\\a\\x.pdf", "C:\\datos\\b\\y.pdf"], "", none)).toEqual({ dir: "C:\\datos\\Unidos", reason: "common" });
    expect(resolveDefaultDestination(two, "", none)).toEqual({ dir: "", reason: "none" });
  });
  it("(c) con la última inexistente o sin permiso: el ancestro común", () => {
    const deep = ["C:\\datos\\a\\x.pdf", "C:\\datos\\b\\y.pdf"];
    expect(resolveDefaultDestination(deep, "E:\\Desconectada", none)).toEqual({ dir: "C:\\datos\\Unidos", reason: "common" });
  });
  it("el ancestro «C:\\Users\\FEM» es válido: no es raíz ni carpeta del sistema", () => {
    expect(resolveDefaultDestination(["C:\\Users\\FEM\\a\\x.pdf", "C:\\Users\\FEM\\b\\y.pdf"], "", none)).toEqual({ dir: "C:\\Users\\FEM\\Unidos", reason: "common" });
  });
  it("una carpeta del sistema como ancestro no se sugiere", () => {
    for (const root of ["C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)", "C:\\ProgramData", "C:\\Windows\\System32"]) {
      expect(resolveDefaultDestination([`${root}\\a\\x.pdf`, `${root}\\b\\y.pdf`], "", none)).toEqual({ dir: "", reason: "none" });
    }
  });
  it("orígenes en unidades distintas: la última o vacío", () => {
    const apart = ["C:\\a\\x.pdf", "D:\\b\\y.pdf"];
    expect(resolveDefaultDestination(apart, "E:\\X", usable("E:\\X"))).toEqual({ dir: "E:\\X", reason: "last" });
    expect(resolveDefaultDestination(apart, "", none)).toEqual({ dir: "", reason: "none" });
  });
  it("las rutas de red no se sugieren: ni como última ni como ancestro", () => {
    expect(resolveDefaultDestination(two, "\\\\srv\\salida", usable("\\\\srv\\salida"))).toEqual({ dir: "", reason: "none" });
    const unc = ["\\\\srv\\r\\a\\x.pdf", "\\\\srv\\r\\b\\y.pdf"];
    expect(resolveDefaultDestination(unc, "", none)).toEqual({ dir: "", reason: "none" });
  });
  it("sin documentos no propone nada", () => {
    expect(resolveDefaultDestination([], "D:\\Salida", usable("D:\\Salida"))).toEqual({ dir: "", reason: "none" });
  });
  it("el predicado solo se consulta por la última carpeta", () => {
    const asked: string[] = [];
    resolveDefaultDestination(two, "D:\\Salida", (d) => (asked.push(d), false));
    expect(asked).toEqual(["D:\\Salida"]);
    asked.length = 0;
    resolveDefaultDestination(["C:\\in\\a.pdf"], "D:\\Salida", (d) => (asked.push(d), false));
    expect(asked).toEqual([]);
  });
});
