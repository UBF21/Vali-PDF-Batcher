// P10 (spec parciales-de-robustez §3.10): medición del objetivo táctil. Las partes puras (`effectiveSize`, `findViolations`,
// `formatReport`) se prueban sin app en `touch-measure.check.mjs`; `collectTargets` corre dentro de la página (page.evaluate)
// y no depende de nada externo, por eso va como función autocontenida.

export const MIN_TARGET = 40;

/**
 * Elementos interactivos que cuentan como objetivo táctil: los de la spec §3.10 más enlaces y controles ARIA que no son `<button>`
 * (link, slider, spinbutton, treeitem, gridcell enfocable), asas de arrastre y CUALQUIER elemento que se alcance con el tabulador
 * (`tabindex="0"`: filas de la lista, textos con explicación emergente).
 */
export const INTERACTIVE = [
  "button", "a[href]", "input", "select", "textarea", "summary",
  "[role=button]", "[role=link]", "[role=checkbox]", "[role=switch]", "[role=tab]", "[role=menuitem]", "[role=menuitemcheckbox]",
  "[role=menuitemradio]", "[role=option]", "[role=radio]", "[role=combobox]", "[role=slider]", "[role=spinbutton]", "[role=treeitem]",
  "[role=gridcell][tabindex]", "[data-drag-handle]", '[tabindex="0"]',
].join(", ");

/**
 * Excepciones cerradas: enlaces en línea (data-hit="inline"), barras de desplazamiento, asas de Resizable y textos que solo se
 * enfocan para leer su consejo con el teclado (data-hit="tip", `TextTip`: el Tooltip de Radix no se abre con el dedo y tocarlos no
 * hace nada, así que no son objetivos táctiles; esta última se añadió al medir también lo que tiene `tabindex="0"`).
 */
export const WHITELIST = '[data-hit="inline"], [data-slot="scroll-area-scrollbar"], [data-slot="resizable-handle"], [data-panel-resize-handle-id], [data-hit="tip"]';

/** Tamaño efectivo: lo mayor entre la caja visible y la caja del ::after (área de impacto), por dimensión. */
export function effectiveSize(box, after) {
  return { w: Math.max(box?.w ?? 0, after?.w ?? 0), h: Math.max(box?.h ?? 0, after?.h ?? 0) };
}

/** Registros medidos que incumplen el mínimo en alguna dimensión (los de la lista blanca no cuentan). Redondeo a 0,5 px por subpíxeles. */
export function findViolations(records, min = MIN_TARGET) {
  return records.filter((r) => {
    if (r.whitelisted) return false;
    const e = effectiveSize(r.box, r.after);
    return e.w < min - 0.5 || e.h < min - 0.5;
  });
}

/** Informe legible: nombre accesible y selector de cada incumplimiento. */
export function formatReport(label, violations) {
  if (violations.length === 0) return `${label}: 0 incumplimientos`;
  const lines = violations.map((v) => {
    const e = effectiveSize(v.box, v.after);
    return `  - «${v.name || "(sin nombre accesible)"}» ${v.selector}  visible ${Math.round(v.box.w)}×${Math.round(v.box.h)}, efectivo ${Math.round(e.w)}×${Math.round(e.h)}`;
  });
  return `${label}: ${violations.length} incumplimiento(s)\n${lines.join("\n")}`;
}

/**
 * Se ejecuta en la página: devuelve un registro por elemento interactivo visible.
 * @param {{ interactive: string, whitelist: string }} sel
 */
export function collectTargets(sel) {
  const px = (v) => (v && v !== "auto" ? parseFloat(v) || 0 : 0);
  const describe = (el) => {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 4; n = n.parentElement) {
      let s = n.tagName.toLowerCase();
      if (n.id) { parts.unshift(`${s}#${n.id}`); break; }
      const slot = n.getAttribute("data-slot");
      if (slot) s += `[data-slot=${slot}]`;
      else if (n.getAttribute("role")) s += `[role=${n.getAttribute("role")}]`;
      else if (typeof n.className === "string" && n.className.trim()) s += "." + n.className.trim().split(/\s+/).slice(0, 2).join(".");
      parts.unshift(s);
    }
    return parts.join(" > ");
  };
  const nameOf = (el) => {
    const labelled = el.getAttribute("aria-labelledby");
    const byId = labelled ? labelled.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") : "";
    return (el.getAttribute("aria-label") || byId || el.labels?.[0]?.textContent || el.getAttribute("title") || el.textContent || el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 60);
  };
  const out = [];
  for (const el of document.querySelectorAll(sel.interactive)) {
    if (el.matches("input[type=hidden]")) continue;
    if (el.closest("[aria-hidden=true], [inert]") && !el.closest("[role=dialog], [role=menu]")) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    // Bandera de accesibilidad oculta (sr-only) o de 1 px: no es un objetivo visible.
    if (r.width <= 1 && r.height <= 1) continue;
    const a = getComputedStyle(el, "::after");
    const hasAfter = a.content !== "none" && a.content !== "normal" && a.display !== "none" && (a.position === "absolute" || a.position === "fixed");
    out.push({
      name: nameOf(el),
      selector: describe(el),
      box: { w: r.width, h: r.height },
      after: hasAfter ? { w: px(a.width), h: px(a.height) } : { w: 0, h: 0 },
      whitelisted: !!el.closest(sel.whitelist),
    });
  }
  return out;
}
