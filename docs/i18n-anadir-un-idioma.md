# Añadir un idioma a Vali-PDF-Batcher

Comprobado con el idioma de juguete `xx` (`src/i18n/toyLocale.spec.tsx`): añadir un idioma solo pide catálogos y una entrada de registro. Ejemplo con `fr`.

1. **Catálogos** (copiar los de `en` y traducir; las guardias de paridad dicen qué falta):
   - `src/locales/fr.json`: interfaz y motor (`engine.*`, que también lee Rust).
   - `src/locales/fr.docs.json`: la ayuda (`docs.topic.*`). No va en el paquete principal: se descarga al abrir la ayuda.
   Ni `fr.json` ni `fr.docs.json` se importan a mano: `src/i18n/catalogs.ts` y `src/i18n/docs.ts` los descubren con `import.meta.glob` y los cargan bajo demanda (solo `es` va en el paquete de arranque).
2. **Registro**: una entrada en `LOCALES` de `src/i18n/resources.ts` (`{ code: "fr", endonym: "Français" }`). El selector de Ajustes, la paleta, la detección de «Automático» y la validación de `settings.language` salen de esa lista.
3. **Plurales**: comprobar `Intl.PluralRules("fr")` y añadir los sufijos que falten (`_many`). En Rust, la regla en `Locale::plural` de `src-tauri/src/i18n.rs`.
4. **Rust**: añadir `Locale::Fr` en `src-tauri/src/i18n.rs` (`include_str!` de `fr.json`, `parse`, `code`, `csv_separator`, `decimal`) y su caso en las pruebas.
5. **CSV**: dialecto en `csv_separator`/`decimal` (Rust) y en `src/i18n/format.ts` (TypeScript); añadir el caso a las pruebas de paridad de `report`.
6. **Hoja índice**: usa Helvetica WinAnsi (Windows-1252). Un idioma con caracteres fuera de esa codificación necesita una fuente incrustada o dejar la hoja en `en`.
7. Ejecutar `pnpm i18n:check` (paridad de claves y variables, plurales, claves usadas y sin usar, literales) y `pnpm i18n:report` (claves iguales al español: ¿sin traducir?).
8. Revisar capturas con textos largos (el alemán y el francés ensanchan botones) y pasar `e2e/idioma-completo.e2e.mjs` parametrizado.
9. Revisión de un hablante nativo: comillas tipográficas, tratamiento, longitud de botones.
