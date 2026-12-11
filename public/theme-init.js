// Aplica el tema guardado (next-themes, clave «theme») ANTES del primer pintado: sin esto la ventana se ve clara un instante
// y luego oscurece al montar React. Va como archivo propio porque la CSP no admite scripts en línea.
(function () {
  try {
    var saved = null;
    try {
      saved = window.localStorage.getItem("theme");
    } catch (e) {
      /* sin almacenamiento: se sigue al sistema */
    }
    var system = !!window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    var dark = saved === "dark" || (saved !== "light" && system);
    var root = document.documentElement;
    if (dark) root.classList.add("dark");
    root.style.colorScheme = dark ? "dark" : "light";
  } catch (e) {
    /* el tema se aplicará al montar la interfaz */
  }
})();
