// Cinta de flujo entre la cola y los lotes (spec §7): línea punteada que avanza SOLO mientras se reproduce. Decorativa.
import { cn } from "@/lib/utils";
import "./lab-motion.css";

export function LabBelt({ playing }: { playing: boolean }) {
  return <div aria-hidden data-playing={playing} className={cn("lab-belt absolute inset-x-5 top-[100px] h-0.5 rounded-[1px] opacity-80", playing && "lab-belt-run")} />;
}
