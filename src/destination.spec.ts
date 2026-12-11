import { describe, expect, it } from "vitest";
import { defaultDestination } from "./destination";

describe("defaultDestination (spec §5.4: carpeta «Unidos» junto al origen)", () => {
  it("con todos los PDFs en la misma carpeta propone «Unidos» dentro de ella", () => {
    expect(defaultDestination(["C:\\Facturas\\mayo\\a.pdf", "C:\\Facturas\\mayo\\b.pdf"])).toBe("C:\\Facturas\\mayo\\Unidos");
  });
  it("respeta la barra de las rutas (/ o \\)", () => {
    expect(defaultDestination(["C:/in/a.pdf"])).toBe("C:/in/Unidos");
  });
  it("sin la misma carpeta de origen no decide nada: se queda la última usada o se elige a mano", () => {
    expect(defaultDestination(["C:\\a\\x.pdf", "C:\\b\\y.pdf"])).toBeNull();
  });
  it("sin documentos o con un nombre suelto, sin carpeta, no propone nada", () => {
    expect(defaultDestination([])).toBeNull();
    expect(defaultDestination(["a.pdf"])).toBeNull();
  });
  it("la raíz de una unidad es una carpeta válida", () => {
    expect(defaultDestination(["D:\\a.pdf"])).toBe("D:\\Unidos");
  });
  it("las carpetas se comparan sin distinguir mayúsculas (Windows)", () => {
    expect(defaultDestination(["C:\\In\\a.pdf", "c:\\in\\b.pdf"])).toBe("C:\\In\\Unidos");
  });
});
