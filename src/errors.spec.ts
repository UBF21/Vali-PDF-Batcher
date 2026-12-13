import { describe, expect, it } from "vitest";
import { describeError } from "./errors";

describe("describeError", () => {
  it("quita el prefijo «Error: » de las excepciones", () => {
    expect(describeError(new Error("No se pudo leer el archivo."))).toBe("No se pudo leer el archivo.");
    expect(describeError("Error: Error: algo falló")).toBe("algo falló");
  });
  it("conserva tal cual los mensajes en español del backend", () => {
    expect(describeError("Variable desconocida: {x}.")).toBe("Variable desconocida: {x}.");
    expect(describeError("El documento ya no está: C:\in\a.pdf")).toBe("El documento ya no está: C:\in\a.pdf");
  });
  it("traduce los errores de serde sin exponer el texto crudo", () => {
    const v = describeError("invalid value: integer `-1`, expected u32");
    expect(v).toMatch(/valor no válido/);
    expect(v).not.toMatch(/invalid value|expected u32/);
    expect(describeError("missing field `dest`")).toMatch(/Falta un dato obligatorio/);
    expect(describeError("missing field `dest`")).toContain("dest");
    expect(describeError("invalid type: string \"a\", expected a sequence")).toMatch(/formato no válido/);
  });
  it("traduce los errores de IPC de Tauri", () => {
    expect(describeError("Command start_merge not found")).toMatch(/aplicación de escritorio/);
    expect(describeError(new TypeError("Cannot read properties of undefined (reading 'invoke')"))).toMatch(/aplicación de escritorio/);
    expect(describeError("invalid args `request` for command `start_merge`: missing field `dest`")).toMatch(/datos no válidos/);
  });
  it("acepta objetos con message y valores raros", () => {
    expect(describeError({ message: "Error: boom" })).toBe("boom");
    expect(describeError(undefined)).toBe("Ocurrió un error inesperado.");
    expect(describeError("  ")).toBe("Ocurrió un error inesperado.");
  });

  it("traduce el diagnóstico propio del motor (anidado incluido) y deja intacto el texto de qpdf", async () => {
    const { changeLanguage } = await import("./i18n");
    const coded = (code: string, params: Record<string, string> = {}) => JSON.stringify({ code, params, text: "x" });
    expect(describeError(coded("engine.detail.noPages"))).toBe("PDF dañado: el documento no tiene páginas");
    expect(describeError(coded("engine.detail.saveResult", { detail: "disco lleno" }))).toBe("Error de lectura o escritura: no se pudo guardar el resultado: disco lleno");
    changeLanguage("en");
    expect(describeError(coded("engine.detail.noPages"))).toBe("Damaged PDF: the document has no pages");
    expect(describeError(coded("engine.detail.bookmarkBadPage", { title: "Ch 1", page: "9" }))).toBe("Damaged PDF: the bookmark “Ch 1” points to page 9, which does not exist");
    expect(describeError(coded("engine.err.corrupt", { detail: "qpdf: can't find startxref" }))).toBe("Damaged PDF: qpdf: can't find startxref");
    expect(describeError(coded("engine.cmd.pdfiumEnded"))).toBe("The PDF reading engine (PDFium) stopped before it started");
    changeLanguage("es");
  });
});
