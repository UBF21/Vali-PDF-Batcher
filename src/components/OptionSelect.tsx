import type { ReactNode } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type SelectOption<V extends string> = { value: V; label: ReactNode };

interface OptionSelectProps<V extends string> {
  id?: string;
  value: V;
  options: readonly SelectOption<V>[];
  onChange: (value: V) => void;
  disabled?: boolean;
  ariaLabel?: string;
  /** Solo para ajustar el ancho del control. */
  className?: string;
}

/**
 * Select genérico de la aplicación: el único sitio donde se decide su aspecto (altura del control, lista desplegable pegada
 * debajo con el mismo ancho, ítems iguales). Reglas, Historial, Ajustes y Duplicados lo usan para verse siempre igual.
 */
export function OptionSelect<V extends string>({ id, value, options, onChange, disabled, ariaLabel, className }: OptionSelectProps<V>) {
  return (
    <Select value={value} disabled={disabled} onValueChange={(v) => onChange(v as V)}>
      <SelectTrigger id={id} aria-label={ariaLabel} className={className ?? "w-full"}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
