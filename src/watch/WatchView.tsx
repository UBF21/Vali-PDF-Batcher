import type { ReactNode } from "react";
import { Eye, Square, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { PageHeader } from "../PageHeader";
import { useLocale } from "../i18n/useLocale";
import type { Watch } from "./useWatch";
import { WatchForm } from "./WatchForm";
import { WatchLog } from "./WatchLog";
import { WatchPending, WatchStatus } from "./WatchStatus";

interface Props {
  watch: Watch;
  profiles: { id: string; name: string }[];
  /** Carga en la pantalla de lote los PDFs pendientes de la vigilancia (para desbloquearlos). */
  onOpenPending: (paths: string[]) => void;
  onShowHistory: () => void;
  leading?: ReactNode;
}

function Toggle({ watch }: { watch: Watch }) {
  const { t } = useLocale();
  if (watch.active) {
    return (
      <Button type="button" variant="outline" size="lg" onClick={() => void watch.stop()}>
        <Square aria-hidden />
        {t("watch.stop")}
      </Button>
    );
  }
  return (
    <Button type="button" size="lg" disabled={!watch.ready} onClick={() => void watch.start()}>
      <Eye aria-hidden />
      {t("watch.start")}
    </Button>
  );
}

/** Pantalla «Vigilancia» (spec G §2.1): la configuración, el interruptor, el estado en vivo, los pendientes y el registro. */
export function WatchView({ watch, profiles, onOpenPending, onShowHistory, leading }: Props) {
  const { t } = useLocale();
  return (
    <>
      <div className="px-8 pt-6 pb-5 max-[900px]:px-5 max-[700px]:pt-4 max-[700px]:pb-3">
        <PageHeader title={t("watch.title")} subtitle={t("watch.subtitle")} leading={leading}>
          <Toggle watch={watch} />
        </PageHeader>
      </div>
      <ScrollArea className="min-h-0 flex-1 border-t">
        <div className="mx-auto flex max-w-3xl min-w-0 flex-col gap-4 px-8 py-6 max-[900px]:px-5">
          <p className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
            {t("watch.warning")}
          </p>
          <WatchStatus active={watch.active} state={watch.state} step={watch.step} error={watch.error} orderNotice={watch.orderNotice} />
          <WatchPending pending={watch.data.pending} onOpen={() => onOpenPending(watch.takePending())} onDismiss={() => void watch.takePending()} />
          <WatchLog log={watch.data.log} onShowHistory={onShowHistory} />
          <WatchForm config={watch.data.config} profiles={profiles} locked={watch.active} onChange={watch.setConfig} />
        </div>
      </ScrollArea>
    </>
  );
}
