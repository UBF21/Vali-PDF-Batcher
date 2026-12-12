import { FileText, FolderSearch } from "lucide-react";
import { useTranslation } from "react-i18next";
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
  const { t } = useTranslation();
  const stop = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  return (
    <Empty
      onClick={() => addFiles(onAdd)}
      className={cn(
        "min-w-0 flex-none cursor-pointer rounded-2xl border-2 border-dashed bg-card transition-colors duration-200",
        "hover:border-primary/50 hover:bg-primary/[0.03]",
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
        <EmptyTitle className="text-lg">{over ? t("drop.over") : t("drop.idle")}</EmptyTitle>
        <EmptyDescription>{t("drop.desc")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="lg" aria-label={t("drop.browseAria")} onClick={stop(() => addFiles(onAdd))}>
            <FileText /> {t("drop.browse")}
          </Button>
          <Button size="lg" variant="outline" aria-label={t("drop.folderAria")} onClick={stop(() => addFolder(onAdd))}>
            <FolderSearch /> {t("drop.folder")}
          </Button>
        </div>
      </EmptyContent>
    </Empty>
  );
}
