import type { ReactNode } from "react";

/** Encabezado de la vista: título, descripción y, a la derecha, los pasos o acciones. `leading` es el botón del menú. */
export function PageHeader({ title, subtitle, leading, children }: { title: string; subtitle: string; leading?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 items-center gap-3">
        {leading}
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-semibold text-balance max-[700px]:text-xl short:text-xl">{title}</h1>
          <p className="mt-1 text-sm text-muted-foreground short:hidden">{subtitle}</p>
        </div>
      </div>
      {children}
    </header>
  );
}
