import { describe, expect, it } from "vitest";
import es from "../locales/es.json";
import en from "../locales/en.json";
import { WATCH_RESULTS } from "./types";

describe("tipos de la carpeta vigilada", () => {
  it("cada desenlace del registro tiene su texto en los dos idiomas", () => {
    expect(WATCH_RESULTS).toEqual(["ok", "warnings", "failed", "cancelled", "empty", "aborted"]);
    for (const r of WATCH_RESULTS) {
      expect(es.watch.log.result[r], r).toBeTruthy();
      expect(en.watch.log.result[r], r).toBeTruthy();
    }
  });
});
