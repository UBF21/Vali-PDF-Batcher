import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")) as {
  bundle: { icon: string[]; windows: { nsis: { installerIcon?: string } } };
};

describe("iconos del paquete de Tauri", () => {
  it("el instalador NSIS usa el icono de la app, no el genérico", () => {
    const icon = conf.bundle.windows.nsis.installerIcon;
    expect(icon).toBe("icons/icon.ico");
    expect(existsSync(`src-tauri/${icon}`)).toBe(true);
  });

  it("el ejecutable y el instalador comparten el mismo .ico", () => {
    expect(conf.bundle.icon).toContain(conf.bundle.windows.nsis.installerIcon);
  });
});
