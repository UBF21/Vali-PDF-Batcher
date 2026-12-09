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
  it("muestra la holgura y la opción de «excede» con sus valores", () => {
    const out = html({ ...DEFAULT_SETTINGS, maxBytes: 10 * 1048576, slackPercent: 8 });
    expect(out).toContain("Holgura del límite de peso (%)");
    expect(out).toContain('value="8"');
    expect(out).toMatch(/<input[^>]*type="checkbox"[^>]*checked/);
    expect(out).toContain("excede");
  });
  it("con la opción desactivada el casillero no está marcado", () => {
    const out = html({ ...DEFAULT_SETTINGS, exceedsIgnoresSlack: false });
    expect(out).not.toMatch(/<input[^>]*type="checkbox"[^>]*checked/);
  });
  it("sin ningún límite avisa para poder corregirlo", () => {
    expect(html({ ...DEFAULT_SETTINGS, maxPages: null, maxBytes: null })).toContain("Indica al menos un límite");
  });
});
