import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Número de lote válido (entero entre 1 y `max`), o null. */
export function parseLot(value: string, max: number): number | null {
  const text = value.trim();
  const n = Number(text);
  return text !== "" && Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

function useLotForm(open: boolean, max: number, onDone: (lot: number) => void) {
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    if (!open) return;
    setValue("");
    setInvalid(false);
  }, [open]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = parseLot(value, max);
    if (n === null) return setInvalid(true);
    onDone(n);
  };
  const change = (v: string) => {
    setValue(v);
    setInvalid(false);
  };
  return { value, invalid, submit, change };
}

interface Props {
  /** Cuántos documentos se mueven (0 = cerrado). */
  count: number;
  max: number;
  onClose: () => void;
  onMove: (lot: number) => void;
}

/** «Elegir lote…»: pide el número del lote de destino (spec 2 §2.5). */
export function MoveDialog({ count, max, onClose, onMove }: Props) {
  const { t } = useTranslation();
  const form = useLotForm(count > 0, max, (n) => {
    onMove(n);
    onClose();
  });
  const items = count > 1 ? t("ctx.move.itemsMany", { count }) : t("ctx.move.itemsOne");
  return (
    <Dialog open={count > 0} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={form.submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("ctx.move.title")}</DialogTitle>
            <DialogDescription>{t("ctx.move.desc", { items })}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="move-lot">{t("ctx.move.label")}</Label>
            <Input
              id="move-lot"
              inputMode="numeric"
              autoComplete="off"
              placeholder={t("ctx.move.range", { max })}
              value={form.value}
              aria-invalid={form.invalid || undefined}
              aria-describedby={form.invalid ? "move-lot-err" : undefined}
              onChange={(e) => form.change(e.target.value)}
            />
            {form.invalid && (
              <p id="move-lot-err" role="alert" className="text-xs text-destructive">
                {t("ctx.move.invalid", { max })}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit">{t("ctx.move.confirm")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
