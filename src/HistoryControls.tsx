import { Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { LIMIT_CHOICES } from "./history";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface Props {
  limit: number;
  count: number;
  onClear: () => void;
  onSetLimit: (limit: number) => void;
}

/** Límite de ejecuciones guardadas (spec §5.17) y «Vaciar historial», ambos con confirmación si borran algo. */
export function HistoryControls({ limit, count, onClear, onSetLimit }: Props) {
  const [clearing, setClearing] = useState(false);
  const [trimTo, setTrimTo] = useState<number | null>(null);
  const choices = LIMIT_CHOICES.includes(limit as (typeof LIMIT_CHOICES)[number]) ? [...LIMIT_CHOICES] : [...LIMIT_CHOICES, limit].sort((a, b) => a - b);
  const change = (next: number) => (next < count ? setTrimTo(next) : onSetLimit(next));
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Label htmlFor="historial-limite" className="font-normal text-muted-foreground">
          Ejecuciones que se conservan
        </Label>
        <Select value={String(limit)} onValueChange={(v) => change(Number(v))}>
          <SelectTrigger id="historial-limite" className="h-10 w-24">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {count > 0 && (
        <Button type="button" variant="outline" size="lg" onClick={() => setClearing(true)}>
          <Trash2 aria-hidden />
          Vaciar historial
        </Button>
      )}
      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title="¿Vaciar todo el historial?"
        description="Solo se elimina el registro de ejecuciones. Los lotes, los reportes y tus originales no se tocan."
        keep="Conservar"
        confirm="Vaciar"
        onConfirm={onClear}
      />
      <ConfirmDialog
        open={trimTo !== null}
        onOpenChange={(o) => !o && setTrimTo(null)}
        title={`¿Conservar solo ${trimTo ?? ""} ejecuciones?`}
        description={`Se borrarán las ${count - (trimTo ?? count)} ejecuciones más antiguas del registro. Los archivos no se tocan.`}
        keep="Conservar todas"
        confirm="Recortar"
        onConfirm={() => trimTo !== null && onSetLimit(trimTo)}
      />
    </div>
  );
}
