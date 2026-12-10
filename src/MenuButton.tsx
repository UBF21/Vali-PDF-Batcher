import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Botón del encabezado que pliega o expande el menú lateral (también con Ctrl B). */
export function MenuButton() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <SidebarTrigger className="-ml-2 shrink-0" aria-label="Plegar o expandir el menú" />
      </TooltipTrigger>
      <TooltipContent>Plegar menú · Ctrl B</TooltipContent>
    </Tooltip>
  );
}
