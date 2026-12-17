// Comprobaciones del cierre del e2e `escena-referencia` (referencia 02, §11.2 punto 7): celebración y tiempos.
import assert from "node:assert/strict";
import { page } from "./harness.mjs";
import * as S from "./escena-referencia-comun.mjs";

const { TOL, near, note } = S;

/** Celebración: insignia 72 px con anillos, número de 48 px, ola de barras, porcentaje en verde y todas las fases hechas. */
export async function checkCelebration() {
  const burst = await S.rect("[data-testid=run-burst]");
  near(burst.w, 72, TOL, "insignia (ancho)");
  near(burst.h, 72, TOL, "insignia (alto)");
  assert.equal((await S.css("[data-testid=run-big-lots]", ["font-size"]))["font-size"], "48px", "número grande: 48 px");
  const burstAnims = (await S.cssAnims("[data-testid=run-burst]")).map((a) => `${a.name}${a.pseudo ?? ""}:${a.duration}+${a.delay}`).sort();
  assert.deepEqual(burstAnims, ["run-pop:450+0", "run-ringout::after:800+100", "run-ringout::before:800+300"], "insignia (450 ms) con anillos de 800 ms a los 100 y 300 ms");
  const wave = await page.evaluate(() => [...document.querySelectorAll("[data-testid=run-rail] [data-lot]")].map((b) => b.getAnimations().filter((a) => a.animationName === "run-wave").map((a) => `${a.effect.getTiming().duration}+${a.effect.getTiming().delay}`)[0]));
  assert.deepEqual(wave, ["550+0", "550+24", "550+48"], "ola de barras: 550 ms escalonada 24 ms");
  const [pctColor, success] = await page.evaluate(() => {
    const s = document.body.appendChild(document.createElement("span"));
    s.style.color = "var(--success)";
    const out = [getComputedStyle(document.querySelector("[data-testid=run-pct]")).color, getComputedStyle(s).color];
    s.remove();
    return out;
  });
  assert.equal(pctColor, success, "porcentaje en verde");
  const phases = await page.evaluate(() => [...document.querySelectorAll("ol[aria-label='Fases de la unión'] li")].map((l) => l.getAttribute("data-state")));
  assert.deepEqual(phases, ["done", "done", "done", "done"]);
}

/** Tiempos del cierre medidos desde «terminado»: verificaciones al instante, celebración a los 420 ms, resultado 1 300 ms después. */
export async function checkClosingTimes(t) {
  const marks = await S.marksSince(t);
  const at = (pred) => marks.find(pred)?.at;
  const saved = at((m) => m.what.startsWith("saved|"));
  const done = at((m) => m.what.startsWith("done|"));
  const result = at((m) => m.what.endsWith("|true"));
  note(`cierre medido: verificaciones ${saved?.toFixed(0)} ms, celebración ${done?.toFixed(0)} ms, resultado ${result?.toFixed(0)} ms tras «terminado»`);
  assert.ok(saved !== undefined && saved < 150, "el cierre empieza al terminar, sin pasar antes por el resultado");
  assert.equal(marks.find((m) => m.what.startsWith("saved|")).what.split("|")[3], "done,done,done", "al terminar, el reporte queda marcado");
  near(done - saved, 420, 120, "verificaciones hechas → celebración (ms)");
  near(result - done, 1300, 150, "celebración → resultado (ms)");
  const firstResult = marks.findIndex((m) => m.what.endsWith("|true"));
  assert.ok(!marks.slice(firstResult).some((m) => /^(saved|done)\|/.test(m.what)), "el resultado no se pinta antes de terminar el cierre");
}

