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
});
