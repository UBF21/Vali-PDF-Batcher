import type { Conflict, Layout, OrderKey, Settings } from "./types";
import { pickFolder } from "./api";

const ORDERS: [OrderKey, string][] = [
  ["natural", "Natural (doc2 antes que doc10)"],
  ["name", "Alfabético"],
  ["modified", "Fecha de modificación"],
  ["size", "Tamaño"],
  ["pages", "Páginas"],
];

const LABEL = "grid gap-1 text-xs font-medium text-muted-foreground";

export function RulesPanel({ s, onChange, disabled }: { s: Settings; onChange: (n: Settings) => void; disabled: boolean }) {
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...s, [k]: v });
  const num = (v: string) => (v.trim() === "" ? null : Math.max(1, Math.floor(Number(v)) || 1));
  const field =
    "h-10 w-full rounded-lg border bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-50";
  return (
    <aside className="flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-xs" aria-label="Reglas">
      <h2 className="text-sm font-semibold">Reglas</h2>
      <label className={LABEL}>
        Máx. páginas por lote
        <input
          className={`${field} tabular-nums`}
          inputMode="numeric"
          disabled={disabled}
          value={s.maxPages ?? ""}
          placeholder="Sin límite"
          onChange={(e) => set("maxPages", num(e.target.value))}
        />
      </label>
      <label className={LABEL}>
        Máx. peso por lote (MB)
        <input
          className={`${field} tabular-nums`}
          inputMode="numeric"
          disabled={disabled}
          value={s.maxBytes ? Math.round(s.maxBytes / 1048576) : ""}
          placeholder="Sin límite"
          onChange={(e) => {
            const n = num(e.target.value);
            set("maxBytes", n === null ? null : n * 1048576);
          }}
        />
      </label>
      <label className={LABEL}>
        Orden
        <select className={field} disabled={disabled} value={s.order} onChange={(e) => set("order", e.target.value as OrderKey)}>
          {ORDERS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className={LABEL}>
        Salida
        <select className={field} disabled={disabled} value={s.layout} onChange={(e) => set("layout", e.target.value as Layout)}>
          <option value="flat">Todos en una carpeta</option>
          <option value="subfolder">Subcarpeta por lote</option>
        </select>
      </label>
      <label className={LABEL}>
        Nombre del lote
        <input className={field} disabled={disabled} value={s.template} onChange={(e) => set("template", e.target.value)} />
      </label>
      <label className={LABEL}>
        Si el archivo ya existe
        <select className={field} disabled={disabled} value={s.conflict} onChange={(e) => set("conflict", e.target.value as Conflict)}>
          <option value="rename">Renombrar con sufijo</option>
          <option value="skip">Omitir</option>
          <option value="overwrite">Sobrescribir</option>
        </select>
      </label>
      <div className={LABEL}>
        Guardar en
        <button
          type="button"
          disabled={disabled}
          className={`${field} truncate text-left`}
          onClick={async () => {
            const f = await pickFolder();
            if (f) set("destination", f);
          }}
        >
          {s.destination || "Elegir carpeta…"}
        </button>
      </div>
    </aside>
  );
}
