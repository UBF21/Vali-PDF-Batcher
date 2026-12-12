import { useTranslation } from "react-i18next";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Botón del encabezado que pliega o expande el menú lateral (también con Ctrl B). */
export function MenuButton() {
  const { t } = useTranslation();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <SidebarTrigger className="-ml-2 shrink-0" aria-label={t("menu.toggleAria")} />
      </TooltipTrigger>
      <TooltipContent>{t("menu.toggleTip")}</TooltipContent>
    </Tooltip>
  );
}
