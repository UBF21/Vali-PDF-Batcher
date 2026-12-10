import { useState } from "react";
import { limitsFromText, parseSlack } from "./settings";
import { Info } from "lucide-react";
import type { Conflict, Layout, OrderKey, OriginalsMode, Settings } from "./types";
import { pickFolder } from "./api";
import { CONFLICT_OPTIONS, LAYOUT_OPTIONS, ORDER_OPTIONS, ORIGINALS_OPTIONS } from "./labels";

const LABEL = "grid gap-1 text-xs font-medium text-muted-foreground";
const FIELD =
  "h-10 w-full rounded-lg border bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-50";

/** Selector rápido de perfil (spec §7.5): lo que ofrece, cuál está activo y si las reglas ya no coinciden con él. */
export interface PanelProfiles {
  options: { id: string; name: string }[];
  activeId: string;
  modified: boolean;
  onApply: (id: string) => void;
}

function ProfilePicker({ profiles, disabled }: { profiles: PanelProfiles; disabled: boolean }) {
  return (
    <label className={LABEL}>
      Perfil
      <select className={FIELD} disabled={disabled} value={profiles.activeId} onChange={(e) => profiles.onApply(e.target.value)}>
        {profiles.options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.id === profiles.activeId && profiles.modified ? `${o.name} (modificado)` : o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

interface RulesPanelProps {
  s: Settings;
  onChange: (n: Settings) => void;
  disabled: boolean;
  profiles?: PanelProfiles;
}

/**
 * Textos de los campos de límites y holgura. Parten de los ajustes y vuelven a ellos cuando estos cambian desde fuera
 * (p. ej. al aplicar un perfil); mientras el usuario escribe algo que aún no cambia los ajustes, no se pisa.
 */
function useLimitDrafts(s: Settings) {
  const [pagesText, setPagesText] = useState(s.maxPages?.toString() ?? "");
  const [mbText, setMbText] = useState(s.maxBytes ? String(Math.round(s.maxBytes / 1048576)) : "");
  const [slackText, setSlackText] = useState(String(s.slackPercent));
  const [seen, setSeen] = useState({ pages: s.maxPages, bytes: s.maxBytes, slack: s.slackPercent });
  if (seen.pages !== s.maxPages || seen.bytes !== s.maxBytes || seen.slack !== s.slackPercent) {
    setSeen({ pages: s.maxPages, bytes: s.maxBytes, slack: s.slackPercent });
    const typed = limitsFromText(pagesText, mbText);
    if (!typed || typed.maxPages !== s.maxPages || typed.maxBytes !== s.maxBytes) {
      setPagesText(s.maxPages?.toString() ?? "");
      setMbText(s.maxBytes ? String(Math.round(s.maxBytes / 1048576)) : "");
    }
    if (parseSlack(slackText) !== s.slackPercent) setSlackText(String(s.slackPercent));
  }
  return { pagesText, setPagesText, mbText, setMbText, slackText, setSlackText };
}

export function RulesPanel({ s, onChange, disabled, profiles }: RulesPanelProps) {
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...s, [k]: v });
  // Borradores de texto: permiten vaciar un campo para reescribirlo sin aplicar un estado sin límites.
  const { pagesText, setPagesText, mbText, setMbText, slackText, setSlackText } = useLimitDrafts(s);
  const noLimit = limitsFromText(pagesText, mbText) === null;
  const editLimits = (pages: string, mb: string) => {
    setPagesText(pages);
    setMbText(mb);
    const limits = limitsFromText(pages, mb);
    // Sin ningún límite no se cambia nada: App conserva los últimos límites válidos.
    if (limits) onChange({ ...s, ...limits });
  };
  const field = FIELD;
  return (
    <aside className="flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-xs" aria-label="Reglas">
      <h2 className="text-sm font-semibold">Reglas</h2>
      {profiles && <ProfilePicker profiles={profiles} disabled={disabled} />}
      <label className={LABEL}>
        Máx. páginas por lote
        <input
          className={`${field} tabular-nums`}
          inputMode="numeric"
          disabled={disabled}
          value={pagesText}
          placeholder="Sin límite"
          onChange={(e) => editLimits(e.target.value, mbText)}
        />
      </label>
      <label className={LABEL}>
        Máx. peso por lote (MB)
        <input
          className={`${field} tabular-nums`}
          inputMode="numeric"
          disabled={disabled}
          value={mbText}
          placeholder="Sin límite"
          onChange={(e) => editLimits(pagesText, e.target.value)}
        />
      </label>
      <label className={LABEL}>
        Holgura del límite de peso (%)
        <input
          className={`${field} tabular-nums`}
          inputMode="numeric"
          disabled={disabled || mbText.trim() === ""}
          value={slackText}
          aria-describedby="holgura-ayuda"
          onChange={(e) => {
            setSlackText(e.target.value);
            const v = parseSlack(e.target.value);
            if (v !== null) set("slackPercent", v);
          }}
          onBlur={() => setSlackText(String(s.slackPercent))}
        />
        <span id="holgura-ayuda" className="font-normal">
          Se reserva este margen al armar lotes por peso: el peso real puede variar al unir.
        </span>
      </label>
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-[var(--brand-text)]"
          disabled={disabled}
          checked={s.exceedsIgnoresSlack}
          onChange={(e) => set("exceedsIgnoresSlack", e.target.checked)}
        />
        <span>
          Un documento «excede» solo si pesa más que el límite completo. Si lo desmarcas, «excede» ya con la holgura
          descontada.
        </span>
      </label>
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-[var(--brand-text)]"
          disabled={disabled}
          checked={s.checkDuplicates}
          onChange={(e) => set("checkDuplicates", e.target.checked)}
        />
        <span>Verificar duplicados: marca los documentos con el mismo contenido que otro anterior. Por defecto se conservan todos.</span>
      </label>
      {noLimit && (
        <p role="status" className="flex items-start gap-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          Indica al menos un límite. Mientras tanto se usan los últimos valores válidos.
        </p>
      )}
      <label className={LABEL}>
        Orden
        <select className={field} disabled={disabled} value={s.order} onChange={(e) => set("order", e.target.value as OrderKey)}>
          {ORDER_OPTIONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className={LABEL}>
        Salida
        <select className={field} disabled={disabled} value={s.layout} onChange={(e) => set("layout", e.target.value as Layout)}>
          {LAYOUT_OPTIONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className={LABEL}>
        Nombre del lote
        <input
          className={field}
          disabled={disabled}
          value={s.template}
          aria-describedby="plantilla-ayuda"
          onChange={(e) => set("template", e.target.value)}
        />
        <span id="plantilla-ayuda" className="font-normal">
          Variables: {"{n}"} {"{total}"} {"{paginas}"} {"{peso}"} {"{fecha}"} {"{hora}"} {"{primero}"} {"{ultimo}"} {"{carpeta}"}
        </span>
      </label>
      <label className={LABEL}>
        Si el archivo ya existe
        <select className={field} disabled={disabled} value={s.conflict} onChange={(e) => set("conflict", e.target.value as Conflict)}>
          {CONFLICT_OPTIONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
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
      <label className={LABEL}>
        Qué hacer con los originales
        <select className={field} disabled={disabled} value={s.originals} onChange={(e) => set("originals", e.target.value as OriginalsMode)}>
          {ORIGINALS_OPTIONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      {s.originals !== "keep" && (
        <div className="grid gap-1 text-xs font-medium text-muted-foreground">
          Carpeta de originales
          <button
            type="button"
            disabled={disabled}
            aria-label={`Carpeta de originales: ${s.originalsDir || "Procesados, dentro de la carpeta de destino"}`}
            className={`${field} truncate text-left`}
            onClick={async () => {
              const f = await pickFolder();
              if (f) set("originalsDir", f);
            }}
          >
            {s.originalsDir || "Procesados (dentro de «Guardar en»)"}
          </button>
          {s.originalsDir && (
            <button
              type="button"
              disabled={disabled}
              aria-label="Usar la carpeta predeterminada"
              className="justify-self-start text-xs font-medium text-[var(--brand-text)] underline underline-offset-2 disabled:opacity-50"
              onClick={() => set("originalsDir", "")}
            >
              Usar la predeterminada
            </button>
          )}
          <span className="font-normal">
            Solo se actúa sobre los documentos de lotes que se sellaron bien; si cancelas o un lote falla, sus originales no se tocan.
            {s.originals === "move" && " Un original solo se retira de su carpeta cuando su copia está verificada. Nunca se pisa un archivo existente."}
          </span>
        </div>
      )}
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-[var(--brand-text)]"
          disabled={disabled}
          checked={s.bookmarks}
          onChange={(e) => set("bookmarks", e.target.checked)}
        />
        <span>Añadir marcadores por documento: un marcador por cada documento de origen, en su primera página del lote.</span>
      </label>
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-[var(--brand-text)]"
          disabled={disabled}
          checked={s.indexSheet}
          onChange={(e) => set("indexSheet", e.target.checked)}
        />
        <span>Añadir hoja índice al inicio de cada lote: una primera página con cada documento y su página de inicio. No cuenta para el límite de páginas.</span>
      </label>
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-[var(--brand-text)]"
          disabled={disabled}
          checked={s.lotMetadata}
          onChange={(e) => set("lotMetadata", e.target.checked)}
        />
        <span>Añadir nombre del lote y fecha como metadatos del PDF (claves ValiLote y ValiFecha).</span>
      </label>
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-[var(--brand-text)]"
          disabled={disabled}
          checked={s.summary}
          onChange={(e) => set("summary", e.target.checked)}
        />
        <span>Guardar también un resumen de la corrida: un CSV con los totales, el tiempo y las reglas aplicadas.</span>
      </label>
    </aside>
  );
}
