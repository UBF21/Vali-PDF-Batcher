import { describe, expect, it } from "vitest";
import type { DestinationHint } from "./destinationHint";
import es from "./locales/es.json";
import en from "./locales/en.json";

const HINTS: DestinationHint[] = ["last", "near", "common", "none"];

describe("destinationHint: cada pista tiene su texto en los dos idiomas", () => {
  it.each(HINTS)("dest.suggested.%s existe en es y en", (h) => {
    expect(es.dest.suggested[h]).toBeTruthy();
    expect(en.dest.suggested[h]).toBeTruthy();
  });
  it("la carpeta común no se explica como «junto a tus archivos»", () => {
    expect(es.dest.suggested.common).not.toBe(es.dest.suggested.near);
    expect(en.dest.suggested.common).not.toBe(en.dest.suggested.near);
  });
});
