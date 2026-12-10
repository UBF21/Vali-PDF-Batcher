import { ArrowRight, FileText, FolderOpen, FolderSearch, Layers, Merge, ShieldCheck, Gauge } from "lucide-react";
import { stagger } from "./motion";
import { Button } from "@/components/ui/button";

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
  return (
    <div className="flex items-center justify-center gap-4 rounded-xl border bg-surface-2 p-5 max-[560px]:flex-col" aria-hidden>
      <div className="flex flex-col gap-2">
        {["contrato_01.pdf", "contrato_02.pdf", "informe_03.pdf"].map((n, i) => (
          <span key={n} style={stagger(i)} className={RISE}>
            <Chip>
              <FileText className="size-3.5 text-muted-foreground" /> {n}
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
  { icon: Gauge, title: "Lotes a tu medida", text: "Cada lote respeta un límite de páginas o de peso que tú eliges." },
  { icon: Layers, title: "Muchos a la vez", text: "Une decenas de PDFs de una carpeta, con avance y la opción de pausar o cancelar." },
  { icon: ShieldCheck, title: "Nada se pierde", text: "Tus PDFs originales no se tocan: los lotes se guardan como archivos nuevos." },
];

export function WelcomeStep() {
  return (
    <div className="flex flex-col gap-5">
      <Illustration />
      <ul className="grid grid-cols-3 gap-3 max-[640px]:grid-cols-1">
        {BENEFITS.map(({ icon: Icon, title, text }, i) => (
          <li key={title} style={stagger(i + 6)} className={`${RISE} rounded-xl border bg-card p-3`}>
            <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary">
              <Icon className="size-4" aria-hidden />
            </span>
            <div className="mt-2 font-medium">{title}</div>
            <p className="text-xs text-pretty text-muted-foreground">{text}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FLOW = [
  { icon: FolderSearch, title: "Elige", text: "Arrastra tus PDFs o una carpeta a la ventana, o haz clic para buscarlos." },
  { icon: FileText, title: "Revisa", text: "Antes de unir ves qué documentos van en cada lote y cuáles quedan pendientes por estar protegidos o dañados." },
  { icon: Merge, title: "Une", text: "Pulsa Unir. Verás el avance y, al final, un resumen con la carpeta lista para abrir." },
];

export function FlowStep() {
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
              {title}
            </div>
            <p className="text-sm text-pretty text-muted-foreground">{text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function SampleCard({ onFinish }: Pick<StepProps, "onFinish">) {
  return (
    <div className="rounded-xl border border-dashed bg-surface-2 p-4">
      <div className="text-sm font-medium">Aprende haciéndolo</div>
      <p className="text-xs text-pretty text-muted-foreground">
        Creamos unos PDFs de práctica, uno cifrado y otro dañado, y los cargamos por ti. No toca tus archivos reales.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={() => onFinish(true)}>Probar con un ejemplo</Button>
        <Button variant="outline" onClick={() => onFinish(false)}>
          Empezar sin ejemplo
        </Button>
      </div>
    </div>
  );
}

export function StartStep({ destination, onPickDestination, onFinish }: StepProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border bg-card p-4">
        <div className="text-sm font-medium">¿Dónde guardamos los lotes?</div>
        <p className="text-xs text-muted-foreground">Puedes cambiarlo cuando quieras en «Guardar en», dentro de las reglas del lote.</p>
        <div className="mt-3 flex items-center gap-3">
          <Button variant="outline" onClick={onPickDestination}>
            <FolderOpen /> {destination ? "Cambiar carpeta" : "Elegir carpeta"}
          </Button>
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground" title={destination}>
            {destination || "Aún sin elegir"}
          </span>
        </div>
      </div>
      <SampleCard onFinish={onFinish} />
      <p className="text-xs text-muted-foreground">
        Guarda tus reglas en «Perfiles» (Ctrl + 3) y reabre tus uniones en «Historial» (Ctrl + 4). La sección «Ayuda» del menú explica cada función cuando la necesites.
      </p>
    </div>
  );
}
