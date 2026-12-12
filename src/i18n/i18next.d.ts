import type { Catalog } from "./resources";

// Claves tipadas: una clave que no existe en `es.json` es un error de `tsc` (y de `pnpm build`).
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: Catalog };
    returnNull: false;
  }
}
