import { useState } from "react";
import { FlowStep, StartStep, WelcomeStep, type StepProps } from "./OnboardingSteps";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLocale } from "./i18n/useLocale";
import { cn } from "@/lib/utils";

interface Props extends StepProps {
  open: boolean;
}

const STEPS = [
  { title: "onboarding.title1", description: "onboarding.desc1" },
  { title: "onboarding.title2", description: "onboarding.desc2" },
  { title: "onboarding.title3", description: "onboarding.desc3" },
] as const;

function Dots({ step }: { step: number }) {
  return (
    <div className="flex items-center gap-1.5" role="presentation">
      {STEPS.map((s, i) => (
        <span key={s.title} aria-hidden className={cn("h-1.5 rounded-full bg-muted transition-all duration-300 motion-reduce:transition-none", i === step ? "w-6 bg-primary" : "w-1.5", i < step && "bg-primary/40")} />
      ))}
    </div>
  );
}

function Body({ step, ...props }: StepProps & { step: number }) {
  if (step === 0) return <WelcomeStep />;
  if (step === 1) return <FlowStep />;
  return <StartStep {...props} />;
}

function Nav({ step, onStep, onFinish }: { step: number; onStep: (s: number) => void; onFinish: StepProps["onFinish"] }) {
  const { t } = useLocale();
  const last = step === STEPS.length - 1;
  return (
    <div className="flex items-center justify-between gap-3 border-t pt-4">
      <Dots step={step} />
      <div className="flex items-center gap-2">
        {!last && (
          <Button variant="ghost" onClick={() => onFinish(false)}>
            {t("onboarding.skip")}
          </Button>
        )}
        {step > 0 && (
          <Button variant="outline" onClick={() => onStep(step - 1)}>
            {t("onboarding.back")}
          </Button>
        )}
        {!last && <Button onClick={() => onStep(step + 1)}>{t("onboarding.next")}</Button>}
      </div>
    </div>
  );
}

/** Bienvenida de la primera vez: qué hace la app, cómo se usa y cómo practicar. Cerrarla (Esc) equivale a «sin ejemplo». */
export function Onboarding({ open, ...props }: Props) {
  const { t } = useLocale();
  const [step, setStep] = useState(0);
  const { title, description } = STEPS[step];
  return (
    <Dialog open={open} onOpenChange={(o) => !o && props.onFinish(false)}>
      <DialogContent showCloseButton={false} className="max-w-2xl gap-5 sm:max-w-2xl">
        <DialogHeader>
          <p className="text-xs font-medium text-primary tabular-nums">
            {t("onboarding.step", { n: step + 1, total: STEPS.length })}
          </p>
          <DialogTitle className="text-xl text-balance">{t(title)}</DialogTitle>
          <DialogDescription>{t(description)}</DialogDescription>
        </DialogHeader>
        <div key={step} className="animate-rise motion-reduce:animate-none">
          <Body step={step} {...props} />
        </div>
        <Nav step={step} onStep={setStep} onFinish={props.onFinish} />
      </DialogContent>
    </Dialog>
  );
}
