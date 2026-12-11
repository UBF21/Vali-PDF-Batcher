// Comprobación de contraste WCAG del texto visible en la ventana real. Las funciones de abajo se serializan y corren DENTRO de
// la página (por eso son declaraciones sueltas que no usan nada del módulo). No es una prueba: no termina en .e2e.mjs.

function rgba(css) {
  const ctx = (globalThis.__ctx ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true }));
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = "#000";
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return { r, g, b, a: a / 255 };
}

function channel(v) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function lum(c) {
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

function over(top, under) {
  const mix = (a, b) => a * top.a + b * (1 - top.a);
  return { r: mix(top.r, under.r), g: mix(top.g, under.g), b: mix(top.b, under.b) };
}

/** Capas de fondo del elemento, de la más lejana a la más cercana, hasta la primera opaca. */
function layersOf(el) {
  const layers = [];
  for (let n = el; n; n = n.parentElement) {
    const bg = rgba(getComputedStyle(n).backgroundColor);
    if (bg.a > 0) layers.push(bg);
    if (bg.a === 1) break;
  }
  return layers.reverse();
}

function backdrop(el) {
  return layersOf(el).reduce((under, layer) => over(layer, under), { r: 255, g: 255, b: 255 });
}

function hasOwnText(el) {
  return Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
}

function visible(el) {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && Number(cs.opacity) >= 1;
}

function skipped(el) {
  return !hasOwnText(el) || !!el.closest("[disabled],[aria-disabled=true],[data-disabled],script,style") || !visible(el);
}

function verdict(el, min) {
  const bg = backdrop(el);
  const [hi, lo] = [lum(over(rgba(getComputedStyle(el).color), bg)), lum(bg)].sort((a, b) => b - a);
  const ratio = (hi + 0.05) / (lo + 0.05);
  return ratio < min ? `${ratio.toFixed(2)} «${el.textContent.trim().slice(0, 40)}»` : null;
}

function scan(min) {
  return Array.from(document.body.querySelectorAll("*"))
    .filter((el) => !skipped(el))
    .map((el) => verdict(el, min))
    .filter(Boolean);
}

const IN_PAGE = [rgba, channel, lum, over, layersOf, backdrop, hasOwnText, visible, skipped, verdict, scan].map((f) => f.toString()).join("\n");

/** Textos visibles de la página con contraste menor que `min`: «razón «texto»». */
export const lowContrast = (page, min = 4.5) => page.evaluate(`(() => { ${IN_PAGE}\nreturn scan(${min}); })()`);
