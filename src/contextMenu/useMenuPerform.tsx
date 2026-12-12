import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ConfirmDialog } from "../ConfirmDialog";
import { describeError } from "../errors";
import { copyText } from "./copy";
import type { MenuAction } from "./menuModel";
import { MoveDialog } from "./MoveDialog";
import { performAction, type MenuHost } from "./performAction";
import { lotIndex } from "./targets";

export type { MenuHost } from "./performAction";

interface Moved {
  paths: string[];
  asked: number;
  name: string;
}
interface Confirm {
  paths: string[];
  lot: number;
}

const COPIED = { path: "ctx.toast.pathCopied", name: "ctx.toast.nameCopied", paths: "ctx.toast.pathsCopied", list: "ctx.toast.listCopied" } as const;

/** Tras mover, el plan se recalcula (es secuencial): cuando llega el nuevo, se dice en qué lote acabaron, que puede no ser el pedido. */
function useMovedReport(host: MenuHost) {
  const { t } = useTranslation();
  const moved = useRef<Moved | null>(null);
  const { plan, docs } = host;
  useEffect(() => {
    const m = moved.current;
    if (!m || !plan) return;
    moved.current = null;
    const where = lotIndex(docs, plan);
    const got = [...new Set(m.paths.map((p) => where.get(p) ?? 0))].sort((a, b) => a - b);
    if (got.length === 1 && got[0] === m.asked) return void toast.success(t("ctx.toast.movedExact", { n: m.asked }));
    if (m.paths.length === 1) return void toast.info(t("ctx.toast.movedElsewhere", { name: m.name, asked: m.asked, got: got.join(", ") }));
    toast.info(t("ctx.toast.movedManyElsewhere", { count: m.paths.length, asked: m.asked, got: got.join(", ") }));
  }, [plan, docs, t]);
  return moved;
}

/**
 * Ejecuta las acciones del menú contextual. Devuelve `perform` (para el menú) y `dialogs` (el selector de lote y la confirmación de
 * quitar un lote grande, que se pintan junto a la lista).
 */
export function useMenuPerform(host: MenuHost) {
  const { t } = useTranslation();
  const [pick, setPick] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const latest = useRef(host);
  latest.current = host;
  const moved = useMovedReport(host);

  const moveTo = useCallback(
    (paths: string[], lot: number) => {
      const h = latest.current;
      moved.current = { paths, asked: lot, name: h.docs.find((d) => d.path === paths[0])?.name ?? "" };
      if (!h.moveToLot(paths, lot)) moved.current = null;
    },
    [moved],
  );
  const copy = useCallback(
    async (text: string, what: keyof typeof COPIED) => {
      if (await copyText(text)) toast.success(t(COPIED[what]));
      else latest.current.onError(t("ctx.err.copy"));
    },
    [t],
  );
  const perform = useCallback(
    (a: MenuAction) =>
      performAction(a, {
        host: latest.current,
        copy: (text, what) => void copy(text, what),
        pickLot: setPick,
        confirmRemove: (paths, lot) => setConfirm({ paths, lot }),
        moveTo,
        errOpen: (e) => t("ctx.err.open", { reason: describeError(e) }),
        errPassword: t("ctx.err.password"),
      }),
    [copy, moveTo, t],
  );

  const dialogs = (
    <>
      <MoveDialog count={pick.length} max={host.plan?.lots.length ?? 1} onClose={() => setPick([])} onMove={(lot) => moveTo(pick, lot)} />
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={t("ctx.confirm.lot.title", { count: confirm?.paths.length ?? 0, n: confirm?.lot ?? 0 })}
        description={t("ctx.confirm.lot.desc")}
        keep={t("ctx.confirm.keep")}
        confirm={t("ctx.confirm.lot.confirm")}
        onConfirm={() => confirm && host.remove(confirm.paths)}
      />
    </>
  );
  return { perform, dialogs };
}
