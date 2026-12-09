import { FileText, FolderSearch } from "lucide-react";
import { pickFolder, pickPdfs } from "./api";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { cn } from "@/lib/utils";

type Add = (paths: string[]) => void;

async function addFiles(onAdd: Add) {
  const files = await pickPdfs();
  if (files.length > 0) onAdd(files);
}

async function addFolder(onAdd: Add) {
  const dir = await pickFolder();
  if (dir) onAdd([dir]);
}

/** Zona vacía: todo el recuadro abre el explorador, y también se puede arrastrar y soltar. */
export function DropZone({ over, onAdd }: { over: boolean; onAdd: Add }) {
  const stop = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  return (
    <Empty
      role="button"
      tabIndex={0}
      aria-label="Elegir PDFs o soltarlos aquí"
      onClick={() => addFiles(onAdd)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), addFiles(onAdd))}
      className={cn(
        "min-w-0 flex-none cursor-pointer rounded-2xl border-2 border-dashed bg-card outline-none transition-colors duration-200",
        "hover:border-primary/50 hover:bg-primary/[0.03] focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-ring/40",
        over && "border-solid border-primary bg-primary/5",
      )}
    >
      <EmptyHeader>
        <EmptyMedia
          variant="icon"
          className={cn(
            "size-16 rounded-2xl bg-primary/10 text-primary transition-transform duration-200 motion-reduce:transition-none",
            over && "-translate-y-1 scale-110",
          )}
        >
          <FileText className="size-8" />
        </EmptyMedia>
        <EmptyTitle className="text-lg">{over ? "Suelta para agregar" : "Arrastra tus PDFs o una carpeta"}</EmptyTitle>
        <EmptyDescription>Se unirán en lotes según el límite de páginas o de peso</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="lg" onClick={stop(() => addFiles(onAdd))}>
            <FileText /> Buscar PDFs
          </Button>
          <Button size="lg" variant="outline" onClick={stop(() => addFolder(onAdd))}>
            <FolderSearch /> Elegir carpeta
          </Button>
        </div>
      </EmptyContent>
    </Empty>
  );
}
