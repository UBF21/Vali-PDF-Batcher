/// <reference types="node" />
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const tauri = (ruta: string) => join(__dirname, "..", "src-tauri", ruta);
const conf = JSON.parse(readFileSync(tauri("tauri.conf.json"), "utf8")) as {
  bundle: { icon: string[]; windows: { nsis: { installerIcon?: string } } };
};

describe("iconos del paquete de Tauri", () => {
  it("el instalador NSIS usa el icono de la app, no el genérico", () => {
    const icon = conf.bundle.windows.nsis.installerIcon;
    expect(icon).toBe("icons/icon.ico");
    expect(existsSync(tauri(icon ?? ""))).toBe(true);
  });

  it("el ejecutable y el instalador comparten el mismo .ico", () => {
    expect(conf.bundle.icon).toContain(conf.bundle.windows.nsis.installerIcon);
  });
});
