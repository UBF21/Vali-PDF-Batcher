import { afterEach, describe, expect, it, vi } from "vitest";

const active = vi.hoisted(() => ({ value: false }));
vi.mock("./runnerDeps", () => ({ autoRunActive: () => active.value }));

import { manualStartError } from "./manualBlock";

const busy = '{"code":"engine.cmd.mergeRunning","params":{},"text":"Ya hay una unión en curso."}';
const describe_ = (e: unknown) => `descrito: ${String(e)}`;

afterEach(() => (active.value = false));

describe("manualStartError", () => {
  it("con la unión automática en curso, la manual dice «Hay una unión automática en curso»", () => {
    active.value = true;
    expect(manualStartError(busy, describe_)).toBe("Hay una unión automática en curso. Espera a que termine.");
  });
  it("sin unión automática, o con otro error, se describe como siempre", () => {
    expect(manualStartError(busy, describe_)).toBe(`descrito: ${busy}`);
    active.value = true;
    expect(manualStartError("otro", describe_)).toBe("descrito: otro");
  });
});
