/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const leer = (ruta: string) => readFileSync(join(__dirname, "..", ruta), "utf8");
const version = (JSON.parse(leer("package.json")) as { version: string }).version;

describe("versión de la aplicación", () => {
  it("tiene forma de versión semántica", () => {
    expect(version).toMatch(/^\d+\.\d+\.\d+(-[\w.]+)?$/);
  });

  it("coincide en package.json, tauri.conf.json y Cargo.toml (las tres se suben a la vez)", () => {
    expect((JSON.parse(leer("src-tauri/tauri.conf.json")) as { version: string }).version).toBe(version);
    // Solo la sección [package]: una `version = ...` de otra sección (p. ej. una dependencia) no cuenta.
    const paquete = leer("src-tauri/Cargo.toml").match(/^\[package\]\r?\n((?:(?!\[).*\r?\n)+)/m)?.[1] ?? "";
    expect(paquete.match(/^version\s*=\s*"([^"]+)"/m)?.[1]).toBe(version);
  });

  it("el CHANGELOG tiene la sección de esta versión, porque el release la exige", () => {
    expect(leer("CHANGELOG.md")).toContain(`## [${version}]`);
  });
});
