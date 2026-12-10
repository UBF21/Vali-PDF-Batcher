import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const conf = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
const csp: string = conf.app.security.csp;
const directive = (name: string) => (csp.split(";").map((d) => d.trim().split(/\s+/)).find(([n]) => n === name) ?? []).slice(1);

describe("CSP de la aplicación (miniaturas)", () => {
  it("las miniaturas llegan como blob: la política debe permitirlo en img-src, sin abrir nada más", () => {
    expect(directive("img-src")).toEqual(expect.arrayContaining(["'self'", "data:", "blob:"]));
    expect(directive("img-src")).not.toContain("*");
    expect(directive("img-src")).not.toContain("https:");
  });
  it("sigue sin permitir scripts ni conexiones externas", () => {
    expect(directive("default-src")).toEqual(["'self'"]);
    expect(directive("script-src")).toEqual([]);
    expect(directive("connect-src")).toEqual(["ipc:", "http://ipc.localhost"]);
  });
});
