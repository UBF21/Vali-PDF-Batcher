import { PlayCircle, Search, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { DocTopicView } from "./DocTopicView";
import { DOCS, searchTopics, topicById } from "./docsContent";
import { useDocsReady } from "./i18n/docs";
import { useLocale } from "./i18n/useLocale";
import { PageHeader } from "./PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

interface Props {
  onShowWelcome: () => void;
  onTrySample: () => void;
  /** Botón del menú lateral, que App coloca en el encabezado. */
  leading?: React.ReactNode;
}

function TopicList({ topics, activeId, onSelect }: { topics: typeof DOCS; activeId: string; onSelect: (id: string) => void }) {
  const { t: tr } = useLocale();
  if (topics.length === 0) return <p className="p-4 text-sm text-muted-foreground">{tr("helpui.noMatch")}</p>;
  return (
    <ul className="flex flex-col gap-1 px-3 pb-3">
      {topics.map((t) => {
        const Icon = t.icon;
        const active = t.id === activeId;
        return (
          <li key={t.id}>
            <Button variant="ghost"
              aria-current={active}
              onClick={() => onSelect(t.id)}
              className={cn("h-auto justify-start whitespace-normal flex w-full items-center gap-3 rounded-xl border border-transparent px-3 py-2.5 text-left text-sm transition-all hover:bg-card hover:shadow-xs", active && "border-border bg-card font-medium shadow-xs")}
            >
              <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground transition-colors", active && "bg-primary/10 text-primary")}>
                <Icon className="size-4" />
              </span>
              <span className="truncate">{t.title}</span>
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

function DocsNav({ activeId, onSelect }: { activeId: string; onSelect: (id: string) => void }) {
  const { t, locale } = useLocale();
  const [query, setQuery] = useState("");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `locale`: el contenido de la ayuda cambia con el idioma
  const shown = useMemo(() => searchTopics(query), [query, locale]);
  return (
    <div className="flex min-h-0 flex-col border-r bg-surface-2 max-[900px]:max-h-56 max-[900px]:border-r-0 max-[900px]:border-b">
      <div className="relative p-3">
        <Search className="pointer-events-none absolute top-1/2 left-6 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input aria-label={t("helpui.search")} className="pl-9" placeholder={t("helpui.searchPlaceholder")} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <TopicList topics={shown} activeId={activeId} onSelect={onSelect} />
      </ScrollArea>
    </div>
  );
}

function DocsActions({ onShowWelcome, onTrySample }: Pick<Props, "onShowWelcome" | "onTrySample">) {
  const { t } = useLocale();
  return (
    <div className="flex gap-2">
      <Button variant="outline" onClick={onShowWelcome}>
        <Sparkles /> {t("helpui.showWelcome")}
      </Button>
      <Button onClick={onTrySample}>
        <PlayCircle /> {t("helpui.trySample")}
      </Button>
    </div>
  );
}

/** Documentación dentro de la app: lista de temas a la izquierda y el tema elegido a la derecha. */
export function DocsView(props: Props) {
  const { locale } = useLocale();
  // El texto de la ayuda se descarga la primera vez (por idioma): mientras llega solo se pinta el encabezado.
  return useDocsReady(locale) ? <DocsReady {...props} /> : <DocsPending {...props} />;
}

function DocsPending({ leading }: Props) {
  const { t } = useLocale();
  return (
    <div className="px-8 pt-6 pb-5 max-[900px]:px-5 max-[700px]:pt-4 max-[700px]:pb-3" aria-busy="true">
      <PageHeader title={t("helpui.title")} subtitle={t("helpui.subtitle")} leading={leading} />
    </div>
  );
}

function DocsReady({ leading, ...actions }: Props) {
  const { t } = useLocale();
  const [activeId, setActiveId] = useState(DOCS[0].id);
  const topic = topicById(activeId) ?? DOCS[0];
  const at = DOCS.findIndex((t) => t.id === topic.id);

  return (
    <>
      <div className="px-8 pt-6 pb-5 max-[900px]:px-5 max-[700px]:pt-4 max-[700px]:pb-3">
        <PageHeader title={t("helpui.title")} subtitle={t("helpui.subtitle")} leading={leading}>
          <DocsActions {...actions} />
        </PageHeader>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[280px_minmax(0,1fr)] border-t max-[900px]:grid-cols-1 max-[900px]:grid-rows-[auto_1fr]">
        <DocsNav activeId={topic.id} onSelect={setActiveId} />
        <ScrollArea className="min-h-0">
          <DocTopicView key={topic.id} topic={topic} prev={DOCS[at - 1] ?? null} next={DOCS[at + 1] ?? null} onGo={setActiveId} />
        </ScrollArea>
      </div>
    </>
  );
}
