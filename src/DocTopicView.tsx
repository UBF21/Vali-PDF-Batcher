import { lazy, Suspense } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Lightbulb } from "lucide-react";
import type { DocItem, DocTopic } from "./docsContent";
import { useLocale } from "./i18n/useLocale";
import { stagger } from "./motion";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";

const ExamplesLab = lazy(() => import("./examples/ExamplesLab").then((m) => ({ default: m.ExamplesLab })));

const RISE = "animate-rise motion-reduce:animate-none";

function Steps({ items }: { items: DocItem[] }) {
  return (
    <ol className="flex flex-col gap-2">
      {items.map((s, i) => (
        <li key={s.title} style={stagger(i)} className={`flex ${RISE} gap-3 rounded-xl border bg-card p-4`}>
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-sm font-medium text-primary-foreground tabular-nums">{i + 1}</span>
          <div className="min-w-0">
            <div className="font-medium">{s.title}</div>
            <p className="text-sm text-pretty text-muted-foreground">{s.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Points({ items }: { items: DocItem[] }) {
  return (
    <ul className="grid grid-cols-2 gap-2 max-[1100px]:grid-cols-1">
      {items.map((p, i) => (
        <li key={p.title} style={stagger(i)} className={`${RISE} rounded-xl border bg-card p-4`}>
          <div className="font-medium">{p.title}</div>
          <p className="mt-0.5 text-sm text-pretty text-muted-foreground">{p.text}</p>
        </li>
      ))}
    </ul>
  );
}

function Example({ example }: { example: NonNullable<DocTopic["example"]> }) {
  const { t } = useLocale();
  return (
    <div className={`${RISE} rounded-xl border border-dashed bg-surface-2 p-4`}>
      <div className="text-xs font-medium text-muted-foreground">{t("helpui.example")}</div>
      <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-sm">
        <span className="rounded-lg border bg-card px-3 py-1.5">{example.from}</span>
        <ArrowRight className="size-4 text-primary" aria-hidden />
        <span className="rounded-lg border bg-card px-3 py-1.5 text-primary">{example.to}</span>
      </div>
      <p className="mt-3 text-sm text-pretty text-muted-foreground">{example.note}</p>
    </div>
  );
}

function Tip({ text }: { text: string }) {
  return (
    <div className={`flex ${RISE} gap-3 rounded-xl bg-primary/8 p-4 text-sm text-pretty`}>
      <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <p>{text}</p>
    </div>
  );
}

function ShortcutTable({ rows }: { rows: [string, string][] }) {
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card">
      {rows.map(([keys, action]) => (
        <li key={keys} className="flex items-center justify-between gap-4 px-4 py-3">
          <span className="text-sm">{action}</span>
          <Kbd>{keys}</Kbd>
        </li>
      ))}
    </ul>
  );
}

interface Props {
  topic: DocTopic;
  prev: DocTopic | null;
  next: DocTopic | null;
  onGo: (id: string) => void;
}

function Footer({ prev, next, onGo }: Pick<Props, "prev" | "next" | "onGo">) {
  return (
    <footer className="flex items-center justify-between gap-3 border-t pt-4">
      {prev ? (
        <Button variant="ghost" onClick={() => onGo(prev.id)}>
          <ChevronLeft /> {prev.title}
        </Button>
      ) : (
        <span />
      )}
      {next && (
        <Button variant="ghost" onClick={() => onGo(next.id)}>
          {next.title} <ChevronRight />
        </Button>
      )}
    </footer>
  );
}

function Header({ topic }: { topic: DocTopic }) {
  const Icon = topic.icon;
  return (
    <header className="flex items-start gap-4">
      <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
        <Icon className="size-6" aria-hidden />
      </span>
      <div className="min-w-0">
        <h2 className="text-xl font-semibold text-balance">{topic.title}</h2>
        <p className="mt-1 text-pretty text-muted-foreground">{topic.lead}</p>
      </div>
    </header>
  );
}

/** Esqueleto sobrio mientras se carga el laboratorio (misma tarjeta, sin movimiento brusco). */
function LabSkeleton() {
  const { t } = useLocale();
  return (
    <div role="status" aria-label={t("examples.lab.loading")} className="flex flex-col gap-4 rounded-xl border bg-card p-4">
      <Skeleton className="h-10 w-2/3" />
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-[480px] w-full rounded-xl" />
      <Skeleton className="h-10 w-full" />
    </div>
  );
}

function Body({ topic }: { topic: DocTopic }) {
  if (topic.custom) {
    return (
      <Suspense fallback={<LabSkeleton />}>
        <ExamplesLab />
      </Suspense>
    );
  }
  return (
    <>
      {topic.steps && <Steps items={topic.steps} />}
      {topic.example && <Example example={topic.example} />}
      {topic.points && <Points items={topic.points} />}
      {topic.shortcuts && <ShortcutTable rows={topic.shortcuts} />}
      {topic.tip && <Tip text={topic.tip} />}
    </>
  );
}

/** Un tema de la ayuda: explicación, pasos, ejemplo y consejo (o, en un tema `custom`, su componente propio, más ancho). */
export function DocTopicView({ topic, prev, next, onGo }: Props) {
  useLocale();
  const width = topic.custom ? "max-w-5xl" : "max-w-3xl";
  return (
    <article className={`mx-auto flex w-full ${width} flex-col gap-5 p-6 max-[900px]:p-4`}>
      <Header topic={topic} />
      <Body topic={topic} />
      <Footer prev={prev} next={next} onGo={onGo} />
    </article>
  );
}
