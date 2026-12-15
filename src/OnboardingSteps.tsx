import { ArrowRight, FileText, FolderOpen, FolderSearch, Layers, Merge, ShieldCheck, Gauge } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { stagger } from "./motion";
import { Button } from "@/components/ui/button";
import { TextTip } from "@/components/Hint";

export interface StepProps {
  destination: string;
  onPickDestination: () => void;
  onFinish: (tryExample: boolean) => void;
}

const RISE = "animate-rise motion-reduce:animate-none";

function Chip({ children, tone }: { children: React.ReactNode; tone?: "primary" }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-lg border bg-card px-2.5 py-1.5 font-mono text-xs shadow-xs ${tone === "primary" ? "text-primary" : ""}`}>{children}</span>
  );
}

/** Antes → después: PDFs sueltos que terminan en lotes. */
function Illustration() {
  const { t } = useLocale();
  return (
    <div className="flex items-center justify-center gap-4 rounded-xl border bg-surface-2 p-5 max-[560px]:flex-col" aria-hidden>
      <div className="flex flex-col gap-2">
        {(["onboarding.sample1", "onboarding.sample2", "onboarding.sample3"] as const).map((k, i) => (
          <span key={k} style={stagger(i)} className={RISE}>
            <Chip>
              <FileText className="size-3.5 text-muted-foreground" /> {t(k)}
            </Chip>
          </span>
        ))}
      </div>
      <ArrowRight className="size-5 shrink-0 text-primary max-[560px]:rotate-90" />
      <div className="flex flex-col gap-2">
        {["Lote_001_p48.pdf", "Lote_002_p35.pdf"].map((n, i) => (
          <span key={n} style={stagger(i + 3)} className={RISE}>
            <Chip tone="primary">
              <Layers className="size-3.5" /> {n}
            </Chip>
          </span>
        ))}
      </div>
    </div>
  );
}

const BENEFITS = [
  { icon: Gauge, title: "onboarding.benefit1Title", text: "onboarding.benefit1Text" },
  { icon: Layers, title: "onboarding.benefit2Title", text: "onboarding.benefit2Text" },
  { icon: ShieldCheck, title: "onboarding.benefit3Title", text: "onboarding.benefit3Text" },
] as const;

export function WelcomeStep() {
  const { t } = useLocale();
  return (
    <div className="flex flex-col gap-5">
      <Illustration />
      <ul className="grid grid-cols-3 gap-3 max-[640px]:grid-cols-1">
        {BENEFITS.map(({ icon: Icon, title, text }, i) => (
          <li key={title} style={stagger(i + 6)} className={`${RISE} rounded-xl border bg-card p-3`}>
            <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary">
              <Icon className="size-4" aria-hidden />
            </span>
            <div className="mt-2 font-medium">{t(title)}</div>
            <p className="text-xs text-pretty text-muted-foreground">{t(text)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FLOW = [
  { icon: FolderSearch, title: "onboarding.flow1Title", text: "onboarding.flow1Text" },
  { icon: FileText, title: "onboarding.flow2Title", text: "onboarding.flow2Text" },
  { icon: Merge, title: "onboarding.flow3Title", text: "onboarding.flow3Text" },
] as const;

export function FlowStep() {
  const { t } = useLocale();
  return (
    <ol className="flex flex-col gap-3">
      {FLOW.map(({ icon: Icon, title, text }, i) => (
        <li key={title} style={stagger(i)} className={`flex ${RISE} items-start gap-4 rounded-xl border bg-card p-4`}>
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Icon className="size-5" aria-hidden />
          </span>
          <div>
            <div className="font-medium">
              <span className="mr-2 text-primary tabular-nums">{i + 1}.</span>
              {t(title)}
            </div>
            <p className="text-sm text-pretty text-muted-foreground">{t(text)}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function SampleCard({ onFinish }: Pick<StepProps, "onFinish">) {
  const { t } = useLocale();
  return (
    <div className="rounded-xl border border-dashed bg-surface-2 p-4">
      <div className="text-sm font-medium">{t("onboarding.sampleTitle")}</div>
      <p className="text-xs text-pretty text-muted-foreground">
        {t("onboarding.sampleText")}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={() => onFinish(true)}>{t("onboarding.trySample")}</Button>
        <Button variant="outline" onClick={() => onFinish(false)}>
          {t("onboarding.startBlank")}
        </Button>
      </div>
    </div>
  );
}

export function StartStep({ destination, onPickDestination, onFinish }: StepProps) {
  const { t } = useLocale();
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border bg-card p-4">
        <div className="text-sm font-medium">{t("onboarding.whereTitle")}</div>
        <p className="text-xs text-muted-foreground">{t("onboarding.whereText")}</p>
        <div className="mt-3 flex items-center gap-3">
          <Button variant="outline" onClick={onPickDestination}>
            <FolderOpen /> {destination ? t("onboarding.changeFolder") : t("onboarding.pickFolder")}
          </Button>
          <TextTip className="min-w-0 flex-1 truncate text-sm text-muted-foreground" tip={destination || undefined}>
            {destination || t("onboarding.notChosen")}
          </TextTip>
        </div>
      </div>
      <SampleCard onFinish={onFinish} />
      <p className="text-xs text-muted-foreground">
        {t("onboarding.footer")}
      </p>
    </div>
  );
}
