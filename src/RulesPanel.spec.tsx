import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RulesPanel } from "./RulesPanel";
import { DEFAULT_SETTINGS } from "./types";

const html = (s: typeof DEFAULT_SETTINGS) => renderToStaticMarkup(<RulesPanel s={s} onChange={() => undefined} disabled={false} />);

describe("RulesPanel", () => {
  it("muestra el límite guardado y no avisa", () => {
    const out = html(DEFAULT_SETTINGS);
    expect(out).toContain('value="50"');
    expect(out).not.toContain("Indica al menos un límite");
  });
  it("sin ningún límite avisa para poder corregirlo", () => {
    expect(html({ ...DEFAULT_SETTINGS, maxPages: null, maxBytes: null })).toContain("Indica al menos un límite");
  });
});
