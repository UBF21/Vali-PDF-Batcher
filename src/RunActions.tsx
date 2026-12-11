import { Ban, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { OriginalsMode } from "./types";

const ORIGINALS_NOTE: Record<OriginalsMode, string> = {
  keep: "Tus PDFs originales no se modifican.",
  copy: "Tus PDFs originales no se modifican: solo se copian al terminar.",
  move: "Tus PDFs originales no se tocan hasta el final; entonces se moverán.",
};

interface Props {
  originals: OriginalsMode;
  paused: boolean;
  cancelling: boolean;
  pausing: boolean;
  stalled: boolean;
  onPause: () => void;
  onCancel: () => void;
}

/** Pie de la unión: texto tranquilizador y las acciones «Pausar»/«Reanudar» y «Cancelar». */
export function RunActions({ originals, paused, cancelling, pausing, stalled, onPause, onCancel }: Props) {
  return (
    <footer className="flex flex-wrap items-center gap-x-6 gap-y-3 px-6 py-4 max-[900px]:px-4">
      <div className="min-w-[14rem] flex-1 text-sm text-muted-foreground">
        <p>
          <span className="font-medium text-foreground">Cancelar conserva los lotes ya sellados.</span> {ORIGINALS_NOTE[originals]}
        </p>
        {stalled && (
          <p role="alert" className="mt-1 font-medium text-foreground">
            La cancelación tarda más de lo normal. Puedes volver a intentarlo.
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="lg" disabled={cancelling || pausing} onClick={onPause}>
          {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
          {paused ? "Reanudar" : "Pausar"}
        </Button>
        <Button type="button" variant="outline" size="lg" disabled={cancelling} onClick={onCancel} className="text-destructive hover:text-destructive">
          <Ban aria-hidden />
          {cancelling ? "Cancelando…" : "Cancelar"}
        </Button>
      </div>
    </footer>
  );
}
