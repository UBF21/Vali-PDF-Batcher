import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { pickFolder } from "./api";
import { CONFLICT_OPTIONS, LAYOUT_OPTIONS, ORIGINALS_OPTIONS } from "./labels";
import { FIELD, Field, SelectRule } from "./rulesUi";
import type { SectionProps } from "./RulesLimits";

const TEMPLATE_HELP = {
  topic: "variables del nombre",
  text: "Variables: {n} {total} {paginas} {peso} {fecha} {hora} {primero} {ultimo} {carpeta}",
};

/** Carpeta de originales (solo al copiar o mover) con la garantía de seguridad como ayuda breve. */
function OriginalsFolder({ s, onChange, disabled }: SectionProps) {
  const dir = s.originalsDir;
  const safe = `Solo se actúa sobre los documentos de lotes que se sellaron bien; si cancelas o un lote falla, sus originales no se tocan.${
    s.originals === "move" ? " Un original solo se retira de su carpeta cuando su copia está verificada. Nunca se pisa un archivo existente." : ""
  }`;
  return (
    <div className="grid gap-1">
      <Field label="Carpeta de originales" plain help={{ topic: "originales", text: safe }}>
        {() => (
          <Button type="button" variant="outline" disabled={disabled} aria-label={`Carpeta de originales: ${dir || "Procesados, dentro de la carpeta de destino"}`} title={dir || undefined} className={`${FIELD} w-full justify-start truncate text-left font-normal`}
            onClick={async () => {
              const f = await pickFolder();
              if (f) onChange({ ...s, originalsDir: f });
            }}
          >
            {dir || "Procesados (dentro de «Guardar en»)"}
          </Button>
        )}
      </Field>
      {dir && (
        <Button type="button" variant="link" size="xs" disabled={disabled} aria-label="Usar la carpeta predeterminada" className="h-auto justify-self-start p-0 text-xs"
          onClick={() => onChange({ ...s, originalsDir: "" })}
        >
          Usar la predeterminada
        </Button>
      )}
    </div>
  );
}

/** «Salida»: cómo se ordenan los lotes, nombre del lote (el destino vive en la barra superior), si el archivo existe y qué hacer con los originales. */
export function OutputSection(p: SectionProps) {
  const { s, onChange, disabled } = p;
  return (
    <>
      <SelectRule label="Salida" value={s.layout} options={LAYOUT_OPTIONS} disabled={disabled} onChange={(v) => onChange({ ...s, layout: v })} />
      <Field label="Nombre del lote" help={TEMPLATE_HELP}>
        {(id) => <Input id={id} className={FIELD} disabled={disabled} value={s.template} onChange={(e) => onChange({ ...s, template: e.target.value })} />}
      </Field>
      <SelectRule label="Si el archivo ya existe" value={s.conflict} options={CONFLICT_OPTIONS} disabled={disabled} onChange={(v) => onChange({ ...s, conflict: v })} />
      <SelectRule label="Qué hacer con los originales" value={s.originals} options={ORIGINALS_OPTIONS} disabled={disabled} onChange={(v) => onChange({ ...s, originals: v })} />
      {s.originals !== "keep" && <OriginalsFolder {...p} />}
    </>
  );
}
